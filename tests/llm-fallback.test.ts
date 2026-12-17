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
});
