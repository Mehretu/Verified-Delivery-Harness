import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { HarnessDB } from "../src/repositories/harness.db.js";
import { LlmService } from "../src/services/llm.service.js";
import type { HarnessConfig } from "../src/types/harness.types.js";

describe("LlmService Gemini model fallback", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it("falls back from overloaded gemini-3.5-flash-lite (503) to gemini-3.1-flash-lite (200)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "llm-fb-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

    const db = new HarnessDB(path.join(dir, "harness.db"));
    const config: HarnessConfig = {
      harnessName: "test",
      harnessVersion: "0.1.0",
      repoUrl: "",
      port: 0,
      workdir: dir,
      dbPath: path.join(dir, "harness.db"),
      relayUrl: "",
      relayKey: "",
      signingSecret: "",
      geminiApiKeys: ["k1", "k2"],
      geminiModel: "gemini-3.5-flash-lite",
      geminiFallbackModels: ["gemini-3.1-flash-lite"],
      examinerModel: "gemini-3-flash-preview",
      gitRemote: "",
      botName: "verified-delivery-bot",
      botEmail: "bot@verified-delivery-harness.local",
      sandboxOpenAIBaseUrl: "",
      sandboxAnthropicBaseUrl: "",
      sandboxModelApiKey: "",
      budgetUsd: null,
    };

    const calledUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes("gemini-3.5-flash-lite")) {
        return new Response(
          JSON.stringify({ error: { code: 503, message: "high demand" } }),
          { status: 503 }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ ok: true }) }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 },
        }),
        { status: 200 }
      );
    });

    const llm = new LlmService(config, db);
    const out = await llm.generateJson({
      runId: "run-fb",
      stage: "deliver_extract",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: z.object({ ok: z.boolean() }),
    });

    expect(out.model).toBe("gemini-3.1-flash-lite");
    expect(out.data.ok).toBe(true);
    expect(calledUrls.some((u) => u.includes("gemini-3.5-flash-lite"))).toBe(true);
    expect(calledUrls.some((u) => u.includes("gemini-3.1-flash-lite"))).toBe(true);

    db.close();
  });

  it("routes OpenRouter with max_tokens=4096, tracks exact usage.cost, and enforces budgetUsd", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "llm-or-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

    const db = new HarnessDB(path.join(dir, "harness.db"));
    const config: HarnessConfig = {
      harnessName: "test",
      harnessVersion: "0.1.0",
      repoUrl: "",
      port: 0,
      workdir: dir,
      dbPath: path.join(dir, "harness.db"),
      relayUrl: "",
      relayKey: "",
      signingSecret: "",
      geminiApiKeys: [],
      geminiModel: "gemini-3.5-flash-lite",
      geminiFallbackModels: [],
      examinerModel: "gemini-3-flash-preview",
      gitRemote: "",
      botName: "verified-delivery-bot",
      botEmail: "bot@verified-delivery-harness.local",
      sandboxOpenAIBaseUrl: "",
      sandboxAnthropicBaseUrl: "",
      sandboxModelApiKey: "",
      openrouterApiKey: "sk-or-test-key",
      openrouterModel: "google/gemini-2.5-flash-lite",
      openrouterFallbackModels: ["openai/gpt-4o-mini"],
      preferFreeGemini: false,
      budgetUsd: 0.01,
    };

    const seenModels: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        model?: string;
        max_tokens?: number;
        usage?: { include?: boolean };
      };
      expect(payload.max_tokens).toBe(4096);
      expect(payload.usage?.include).toBe(true);
      seenModels.push(String(payload.model));

      if (payload.model === "google/gemini-2.5-flash-lite") {
        return new Response("upstream unavailable", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
          usage: { prompt_tokens: 1200, completion_tokens: 200, cost: 0.015 },
        }),
        { status: 200 }
      );
    });

    const llm = new LlmService(config, db);
    const out = await llm.generateJson({
      runId: "run-or-1",
      stage: "implement",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: z.object({ ok: z.boolean() }),
    });

    expect(out.model).toBe("openai/gpt-4o-mini");
    expect(out.cost_usd).toBe(0.015);
    expect(seenModels).toContain("google/gemini-2.5-flash-lite");
    expect(db.getTotalSpendUsd()).toBeCloseTo(0.015, 6);

    await expect(
      llm.generateJson({
        runId: "run-or-1",
        stage: "deliver_extract",
        systemPrompt: "sys",
        userPrompt: "usr",
        schema: z.object({ ok: z.boolean() }),
      })
    ).rejects.toThrow("Sandbox LLM budget exceeded");

    db.close();
  });
});
