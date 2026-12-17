import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiscoveryService } from "../src/services/discovery.service.js";
import type { LlmService } from "../src/services/llm.service.js";
import type { WorldClient } from "../src/services/world-client.service.js";
import type { OrderRecord } from "../src/types/contract.types.js";
import type { HarnessConfig } from "../src/types/harness.types.js";

describe("DiscoveryService", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("extracts personas from view.data.personas and asks targeted questions", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "disc-test-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.cpSync(
      path.resolve(process.cwd(), "config"),
      path.join(dir, "config"),
      { recursive: true }
    );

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

    const fakeLlm = {
      generateJson: vi.fn().mockResolvedValue({
        data: {
          questions: [
            {
              persona_id: "rosa",
              question: "What KPIs and escalation triggers require handoff to a person?",
            },
          ],
        },
        model: "gemini-2.5-flash",
        prompt_tokens: 100,
        completion_tokens: 20,
        cost_usd: 0,
      }),
    } as unknown as LlmService;

    const askPerson = vi.fn().mockResolvedValue("Escalate injuries and legal threats (R11).");
    const fakeWorld = {
      view: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          personas: [
            {
              id: "rosa",
              display_name: "Rosa Mendes",
              role: "Head of Customer Operations",
              suggested_questions: [],
            },
          ],
        },
      }),
      listTools: vi.fn().mockResolvedValue([{ name: "helpdesk_get_ticket" }]),
      askPerson,
    } as unknown as WorldClient;

    const order: OrderRecord = {
      order_id: "ord-1",
      run_id: "run-1",
      product_id: "halden-trail-run-1",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Build refund desk",
      world_json: "{}",
      virtual_now: "2026-12-14T10:00:00Z",
      model_gateway_json: null,
      state: "discovering",
      stage: "discover",
      note: "",
      release_version: null,
      created_at: "",
      updated_at: "",
    };

    const discovery = new DiscoveryService(config, fakeLlm);
    const result = await discovery.discover(order, fakeWorld, "abcdef1");

    expect(askPerson).toHaveBeenCalledTimes(1);
    expect(result.qa).toHaveLength(1);
    expect(result.qa[0].persona_id).toBe("rosa");
  });

  it("unwraps { ok, data } policy_list/policy_read with page_id and runs multi-round follow-ups", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "disc-test-multi-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.cpSync(
      path.resolve(process.cwd(), "config"),
      path.join(dir, "config"),
      { recursive: true }
    );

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

    const generateJson = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          done: false,
          questions: [{ persona_id: "ivy", question: "What is rule R3?" }],
        },
        model: "gemini-2.5-flash",
        prompt_tokens: 50,
        completion_tokens: 15,
        cost_usd: 0,
      })
      .mockResolvedValueOnce({
        data: {
          done: false,
          questions: [{ persona_id: "tomas", question: "What is the R5 label fee?" }],
        },
        model: "gemini-2.5-flash",
        prompt_tokens: 60,
        completion_tokens: 15,
        cost_usd: 0,
      })
      .mockResolvedValueOnce({
        data: { done: true, questions: [] },
        model: "gemini-2.5-flash",
        prompt_tokens: 70,
        completion_tokens: 5,
        cost_usd: 0,
      });

    const callTool = vi.fn().mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === "policy_list") {
        return {
          ok: true,
          data: {
            status: "ok",
            replayed: false,
            response: { pages: [{ id: "returns", title: "Returns Policy" }] },
          },
        };
      }
      if (name === "policy_read") {
        expect(args).toEqual({ page_id: "returns" });
        return {
          ok: true,
          data: {
            status: "ok",
            replayed: false,
            response: { page: { title: "Returns Policy", text: "R1-R12 policy text" } },
          },
        };
      }
      return {};
    });

    const askPerson = vi.fn().mockResolvedValue("Rule answer");
    const fakeWorld = {
      view: vi.fn().mockResolvedValue({
        personas: [
          { id: "ivy", display_name: "Ivy", role: "support", suggested_questions: [] },
          { id: "tomas", display_name: "Tomas", role: "finance", suggested_questions: [] },
        ],
      }),
      listTools: vi
        .fn()
        .mockResolvedValue([{ name: "policy_list" }, { name: "policy_read" }]),
      callTool,
      askPerson,
    } as unknown as WorldClient;

    const order: OrderRecord = {
      order_id: "ord-2",
      run_id: "run-2",
      product_id: "halden-trail-run-2",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Build refund desk",
      world_json: "{}",
      virtual_now: "2026-12-14T10:00:00Z",
      model_gateway_json: null,
      state: "discovering",
      stage: "discover",
      note: "",
      release_version: null,
      created_at: "",
      updated_at: "",
    };

    const discovery = new DiscoveryService(config, { generateJson } as unknown as LlmService);
    const result = await discovery.discover(order, fakeWorld, "abcdef1");

    expect(callTool).toHaveBeenCalledWith("policy_list", {});
    expect(callTool).toHaveBeenCalledWith("policy_read", { page_id: "returns" });
    expect(result.view.policy_pages).toHaveLength(1);
    expect(result.qa).toHaveLength(2);
    expect(generateJson).toHaveBeenCalledTimes(3);
  });

  it("sweeps unconfirmed policy rules R1-R12 to policy persona and ignores non-topic tail of 'ask me about'", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "disc-test-sweep-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.cpSync(path.resolve(process.cwd(), "config"), path.join(dir, "config"), {
      recursive: true,
    });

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
      budgetUsd: null,
    };

    const generateJson = vi.fn().mockResolvedValue({
      data: { done: true, questions: [] },
      model: "gemini-3.5-flash-lite",
      prompt_tokens: 10,
      completion_tokens: 5,
      cost_usd: 0,
    });
    const callTool = vi.fn().mockImplementation(async (name: string) => {
      if (name === "policy_list") {
        return { ok: true, data: { pages: [{ id: "returns" }] } };
      }
      if (name === "policy_read") {
        return {
          ok: true,
          data: {
            page: {
              title: "Returns",
              text: "R1 Return window. R2 Late returns. R3 Defects. R4 Final sale. R7 Incomplete returns. R8 Gifts.",
            },
          },
        };
      }
      return {};
    });
    const askPerson = vi.fn().mockImplementation(async (pid: string, q: string) => {
      if (pid === "ivy" && /late returns/i.test(q)) return "R2 Late returns.";
      if (pid === "tomas") return "Ask me about approvals, limits or fees and I'll give you the exact rule.";
      return `Answer for ${pid}: ${q}`;
    });

    const fakeWorld = {
      view: vi.fn().mockResolvedValue({
        personas: [
          { id: "ivy", display_name: "Ivy", role: "support-team-lead", suggested_questions: ["How do we handle late returns?"] },
          { id: "tomas", display_name: "Tomas", role: "finance-lead", suggested_questions: ["Which refunds need approval?"] },
        ],
      }),
      listTools: vi.fn().mockResolvedValue([{ name: "policy_list" }, { name: "policy_read" }]),
      callTool,
      askPerson,
    } as unknown as WorldClient;

    const order: OrderRecord = {
      order_id: "ord-3",
      run_id: "run-3",
      product_id: "halden-trail-run-3",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Build refund desk",
      world_json: "{}",
      virtual_now: "2026-12-14T10:00:00Z",
      model_gateway_json: null,
      state: "discovering",
      stage: "discover",
      note: "",
      release_version: null,
      created_at: "",
      updated_at: "",
    };

    const discovery = new DiscoveryService(config, { generateJson } as unknown as LlmService);
    const result = await discovery.discover(order, fakeWorld, "abcdef1");

    const ivyQuestions = result.qa.filter((q) => q.persona_id === "ivy").map((q) => q.question);
    expect(ivyQuestions.some((q) => q.includes("R1 (Return window)"))).toBe(true);
    expect(ivyQuestions.some((q) => q.includes("R3 (Defects)"))).toBe(true);
    expect(ivyQuestions.some((q) => q.includes("R7 (Incomplete returns)"))).toBe(true);
    expect(ivyQuestions.some((q) => q.includes("R8 (Gifts)"))).toBe(true);

    const allQuestions = result.qa.map((q) => q.question);
    expect(allQuestions.some((q) => /I'll give you the exact rule/i.test(q))).toBe(false);
    expect(result.qa.some((q) => q.persona_id === "tomas" && /approvals/i.test(q.question))).toBe(true);
  });
});
