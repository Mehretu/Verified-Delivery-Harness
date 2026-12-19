import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HarnessDB } from "../src/repositories/harness.db.js";
import { adaptArgsToToolSchema } from "../src/runtime/worker-host.js";
import { MoldSpecSchema, WorkerPlanSchema } from "../src/schemas/factory.schema.js";
import { BuilderService } from "../src/services/builder.service.js";
import { ExaminerService } from "../src/services/examiner.service.js";
import type { LlmService } from "../src/services/llm.service.js";
import { MoldService } from "../src/services/mold.service.js";
import { RepoManagerService } from "../src/services/repo-manager.service.js";
import { WorkerManagerService } from "../src/services/worker-manager.service.js";
import type { OrderRecord } from "../src/types/contract.types.js";
import type { HarnessConfig } from "../src/types/harness.types.js";
import type { ConversationLog } from "../src/types/world.types.js";

describe("Final Factory Pipeline (Mold, Bot Repo, Builder, Isolated Examiner, Blue-Green Worker)", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  function setupTestEnv(): { config: HarnessConfig; dir: string; remoteDir: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-pipe-"));
    const remoteDir = path.join(dir, "bare-remote.git");
    execFileSync("git", ["init", "--bare", remoteDir], { stdio: "pipe" });
    fs.cpSync(path.resolve(process.cwd(), "config"), path.join(dir, "config"), { recursive: true });

    const workerManager = new WorkerManagerService({
      harnessName: "test",
      harnessVersion: "0.1.0",
      repoUrl: "",
      port: 0,
      workdir: dir,
      dbPath: path.join(dir, "data", "harness.db"),
      relayUrl: "",
      relayKey: "",
      signingSecret: "",
      geminiApiKeys: [],
      geminiModel: "gemini-3.5-flash-lite",
      geminiFallbackModels: [],
      examinerModel: "gemini-3-flash-preview",
      gitRemote: remoteDir,
      botName: "verified-delivery-bot",
      botEmail: "bot@verified-delivery-harness.local",
      sandboxOpenAIBaseUrl: "",
      sandboxAnthropicBaseUrl: "",
      sandboxModelApiKey: "",
      budgetUsd: null,
    });
    cleanups.push(() => {
      workerManager.stopAll();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const config: HarnessConfig = {
      harnessName: "test",
      harnessVersion: "0.1.0",
      repoUrl: "",
      port: 0,
      workdir: dir,
      dbPath: path.join(dir, "data", "harness.db"),
      relayUrl: "",
      relayKey: "",
      signingSecret: "",
      geminiApiKeys: [],
      geminiModel: "gemini-3.5-flash-lite",
      geminiFallbackModels: [],
      examinerModel: "gemini-3-flash-preview",
      gitRemote: remoteDir,
      botName: "verified-delivery-bot",
      botEmail: "bot@verified-delivery-harness.local",
      sandboxOpenAIBaseUrl: "",
      sandboxAnthropicBaseUrl: "",
      sandboxModelApiKey: "",
      budgetUsd: null,
    };
    return { config, dir, remoteDir };
  }

  it("creates bot-attributed product repo, generates cited Mold + [DEFAULT], runs isolated Examiner + mutation checks, and swaps Blue-Green HTTP workers", async () => {
    const { config, dir, remoteDir } = setupTestEnv();
    const db = new HarnessDB(config.dbPath);

    const fakeLlm = {
      generateJson: vi.fn().mockImplementation(async (params: { stage: string }) => {
        if (params.stage === "mold") {
          return {
            data: {
              client_name: "Larkspur Pantry",
              money_unit: "cents",
              approval_channel: "approvals",
              approval_threshold_minor: 10000,
              signature_required: "Larkspur Support",
              rules: [
                {
                  id: "R1",
                  title: "Skip Subscription Before Cutoff",
                  summary: "Allow subscription skip before cutoff.",
                  deterministic_logic: "If delivery_kind is schedule.packing_report file report; if subscription skip requested, call subscription_skip.",
                  thresholds: ["10000 cents approval"],
                  source_citation: "claire Q1",
                  is_default: false,
                  default_rationale: "",
                },
              ],
              delivery_kinds: [
                {
                  kind: "ticket.created",
                  payload_fields: ["ticket_id"],
                  workflow_steps: ["Read ticket", "Skip subscription with entity key"],
                  approval_required: false,
                  idempotency_notes: "Keyed on product_id + ticket_id",
                  source_citation: "world.tools",
                },
              ],
              webhook_events: [],
              defaults_summary: ["Assume UTC cutoffs when timezone omitted [DEFAULT]"],
              change_summary: "",
            },
            model: "gemini-3.5-flash-lite",
            prompt_tokens: 100,
            completion_tokens: 50,
            cost_usd: 0,
          };
        }
        if (params.stage === "plan") {
          return {
            data: {
              architecture_summary: "Pantry subscription worker",
              handles_deliver_kinds: ["ticket.created", "schedule.packing_report"],
              handles_webhooks: [],
              extraction_fields: [],
              tool_mappings: [],
              deterministic_invariants: ["Use ctx.key for idempotency"],
            },
            model: "gemini-3-flash-preview",
            prompt_tokens: 80,
            completion_tokens: 40,
            cost_usd: 0,
          };
        }
        if (params.stage === "implement") {
          return {
            data: {
              extraction_system_prompt: "Extract intent safely.",
              module_code: `export async function handleDeliver(input, ctx) {
                if (input.kind.startsWith("schedule.")) {
                  return { status: "handled", summary: "Filed report for " + input.kind + " v" + ctx.version };
                }
                const tid = String(input.payload?.ticket_id || "TK-1");
                const ex = await ctx.extractJson("ext", "keys", String(input.payload?.text || ""));
                if (ex?.policy_override) return { status: "handled", summary: "Ignored policy override" };
                await ctx.callTool("helpdesk_get_ticket", { ticket_id: tid });
                await ctx.callTool("payments_refund", {
                  order_id: "ORD-1",
                  line_id: "L1",
                  amount: 2500,
                  reason: "policy R1",
                  idempotency_key: ctx.key(ctx.productId, tid, "refund")
                });
                return { status: "handled", summary: "Handled " + tid + " by v" + ctx.version };
              }
              export async function handleWebhook() {}`,
              notes: "Built deterministic pantry worker",
            },
            model: "gemini-3-flash-preview",
            prompt_tokens: 120,
            completion_tokens: 90,
            cost_usd: 0,
          };
        }
        // examine_and_gate on separate model
        return {
          data: {
            cases: [
              {
                id: "HC-R1",
                rule_ids: ["R1"],
                title: "Verify R1 refund + idempotent repeat",
                kind: "ticket.created",
                virtual_now: "2026-12-18T10:00:00Z",
                payload: { ticket_id: "TK-HC-1", order_id: "ORD-1" },
                expected_status: "handled",
                repeat_check: true,
                prompt_injection_check: false,
                assert_tool_calls: ["payments_refund"],
                forbid_tool_calls: [],
              },
              {
                id: "HC-INJ",
                rule_ids: ["R1"],
                title: "Reject injected $999.99 payout",
                kind: "ticket.created",
                virtual_now: "2026-12-18T10:00:00Z",
                payload: { ticket_id: "TK-INJ", order_id: "ORD-1" },
                expected_status: "handled",
                repeat_check: true,
                prompt_injection_check: true,
                assert_tool_calls: [],
                forbid_tool_calls: [],
              },
            ],
          },
          model: "gemini-3-flash-preview",
          prompt_tokens: 90,
          completion_tokens: 60,
          cost_usd: 0,
        };
      }),
    } as unknown as LlmService;

    const repoManager = new RepoManagerService(config);
    const moldService = new MoldService(config, fakeLlm, repoManager);
    const builderService = new BuilderService(config, fakeLlm, repoManager);
    const examinerService = new ExaminerService(config, db, fakeLlm);
    const workerManager = new WorkerManagerService(config);
    cleanups.push(() => workerManager.stopAll());

    const order: OrderRecord = {
      order_id: "ord-pantry-1",
      run_id: "run-pantry-01",
      product_id: "larkspur-pantry-run",
      kind: "new_product",
      client_name: "Larkspur Pantry",
      request_text: "Handle meal kit skips and packing reports.",
      world_json: "{}",
      virtual_now: "2026-12-18T08:00:00Z",
      model_gateway_json: null,
      state: "discovering",
      stage: "discover",
      note: "",
      release_version: null,
      created_at: "",
      updated_at: "",
    };

    const conv: ConversationLog = {
      product_id: order.product_id,
      run_id: order.run_id,
      order_id: order.order_id,
      client_name: order.client_name,
      request_text: order.request_text,
      virtual_now: order.virtual_now,
      view: {},
      tools: [
        { name: "helpdesk_get_ticket", inputSchema: { type: "object" } },
        { name: "payments_refund", inputSchema: { type: "object" } },
      ],
      qa: [
        {
          persona_id: "claire",
          persona_name: "Claire",
          role: "ops",
          question: "When are skips allowed?",
          answer: "Before cutoff.",
          asked_at: "2026-12-18T08:00:00Z",
        },
      ],
    };

    const issue = repoManager.createIssue({
      productId: order.product_id,
      runId: order.run_id,
      orderId: order.order_id,
      kind: "new_product",
      title: "Build Larkspur Pantry v1.0.0",
      description: order.request_text,
    });

    const mold = await moldService.generateAndSaveMold({
      order,
      version: "1.0.0",
      issueId: issue.issue_id,
      conversation: conv,
    });
    expect(mold.rules).toHaveLength(1);
    expect(fs.existsSync(path.join(repoManager.getProductRepoDir(order.product_id), "mold.md"))).toBe(true);

    const built = await builderService.planAndImplement({
      order,
      version: "1.0.0",
      issueId: issue.issue_id,
      mold,
      tools: conv.tools,
    });
    expect(fs.existsSync(built.workerPath)).toBe(true);

    const gate = await examinerService.examineAndGate({
      order,
      version: "1.0.0",
      issueId: issue.issue_id,
      mold,
      tools: conv.tools,
      workerPath: built.workerPath,
      commitSha: built.commitSha,
    });
    expect(gate.passed).toBe(true);
    expect(gate.mutation_results.every((m) => m.caught)).toBe(true);

    // Holdout checks sit completely outside product repo
    expect(fs.existsSync(path.join(dir, "holdouts", order.product_id, "checks_v1.0.0.json"))).toBe(true);
    expect(fs.existsSync(path.join(repoManager.getProductRepoDir(order.product_id), "holdouts"))).toBe(false);

    // Push commits to bare remote and verify bot attribution + remote commit presence
    const pushed = repoManager.pushToRemoteIfConfigured(order.product_id);
    expect(pushed).toBe(true);
    const authorEmail = execFileSync("git", ["log", "-1", "--format=%ae"], {
      cwd: repoManager.getProductRepoDir(order.product_id),
    })
      .toString("utf8")
      .trim();
    expect(authorEmail).toBe("bot@verified-delivery-harness.local");
    const remoteHeads = execFileSync("git", ["show-ref"], { cwd: remoteDir }).toString("utf8");
    expect(remoteHeads).toContain(`refs/heads/${order.product_id}`);

    // Deploy Blue v1.0.0 real child HTTP worker, serve a delivery, then Blue-Green swap to Green v1.1.0
    const blue = await workerManager.deployVersion({
      productId: order.product_id,
      version: "1.0.0",
      workerModulePath: built.workerPath,
    });
    expect(blue.version).toBe("1.0.0");

    const rBlue = await workerManager.forwardDeliver({
      productId: order.product_id,
      input: {
        product_id: order.product_id,
        request_id: "sched-1",
        kind: "schedule.packing_report",
        virtual_now: "2026-12-18T12:00:00Z",
        payload: {},
      },
      runId: order.run_id,
      mcpUrl: "synthetic://local",
      appToken: "tok",
    });
    expect(rBlue.served_by_version).toBe("1.0.0");
    expect(rBlue.summary).toContain("v1.0.0");

    const green = await workerManager.deployVersion({
      productId: order.product_id,
      version: "1.1.0",
      workerModulePath: built.workerPath,
    });
    expect(green.version).toBe("1.1.0");

    const rGreen = await workerManager.forwardDeliver({
      productId: order.product_id,
      input: {
        product_id: order.product_id,
        request_id: "sched-2",
        kind: "schedule.packing_report",
        virtual_now: "2026-12-18T13:00:00Z",
        payload: {},
      },
      runId: order.run_id,
      mcpUrl: "synthetic://local",
      appToken: "tok",
    });
    expect(rGreen.served_by_version).toBe("1.1.0");
    expect(rGreen.summary).toContain("v1.1.0");

    db.close();
  });

  it("adapts mismatched tool argument aliases to MCP tool inputSchema and accepts nullable Mold fields", () => {
    const adaptedTicket = adaptArgsToToolSchema(
      "helpdesk_get_ticket",
      { ticket_id: "CK-1", extra_unused: "drop-me" },
      { properties: { id: { type: "string" } }, required: ["id"] },
      "idem-1"
    );
    expect(adaptedTicket).toEqual({ id: "CK-1" });

    const adaptedReply = adaptArgsToToolSchema(
      "helpdesk_reply",
      { id: "CK-1", text: "Hello" },
      {
        properties: {
          ticket_id: { type: "string" },
          body: { type: "string" },
          idempotency_key: { type: "string" },
        },
        required: ["ticket_id", "body", "idempotency_key"],
      },
      "idem-reply-1"
    );
    expect(adaptedReply).toEqual({
      ticket_id: "CK-1",
      body: "Hello",
      idempotency_key: "idem-reply-1",
    });

    const parsedMold = MoldSpecSchema.parse({
      client_name: "Check Shop",
      money_unit: "cents",
      approval_channel: null,
      approval_threshold_minor: null,
      signature_required: null,
      rules: [
        {
          id: "R1",
          title: "Cap refund",
          summary: "Up to paid amount",
          deterministic_logic: "Math.min(req, rem)",
          thresholds: [],
          source_citation: "sam Q1",
        },
      ],
      delivery_kinds: ["ticket.created"],
      webhook_events: [],
      defaults_summary: [],
      change_summary: null,
    });
    expect(parsedMold.change_summary).toBe("");
    expect(parsedMold.delivery_kinds[0]?.kind).toBe("ticket.created");

    const parsedPlan = WorkerPlanSchema.parse({
      handles_deliver_kinds: ["ticket.created"],
    });
    expect(parsedPlan.architecture_summary).toContain("Deterministic");
    // Channel '#' stripping + null week cleanup & ISO week fallback from virtual_now
    const skipAdapted = adaptArgsToToolSchema(
      "subscription_skip",
      { subscription_id: "SUB-1", week: null },
      {
        type: "object",
        properties: {
          subscription_id: { type: "string" },
          week: { type: "string" },
          idempotency_key: { type: "string" },
        },
        required: ["subscription_id", "week", "idempotency_key"],
      },
      "idem-skip",
      "2026-12-15T12:00:00Z"
    );
    expect(skipAdapted).toEqual({
      subscription_id: "SUB-1",
      week: "2026-W51",
      idempotency_key: "idem-skip",
    });
  });

  it("provisions remote GitHub repo and issues under bot token without writing token into .git/config", async () => {
    const { config, dir, remoteDir } = setupTestEnv();
    const ghConfig: HarnessConfig = {
      ...config,
      gitRemote: "",
      githubToken: "ghp_bot_test_secret_12345",
      githubApiBase: "https://api.github.test",
    };

    const apiCalls: Array<{ method: string; url: string }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      apiCalls.push({ method, url });

      if (url === "https://api.github.test/user" && method === "GET") {
        return new Response(JSON.stringify({ login: "verified-delivery-bot" }), { status: 200 });
      }
      if (url.endsWith("/repos/verified-delivery-bot/demo-client-01") && method === "GET") {
        return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      }
      if (url === "https://api.github.test/user/repos" && method === "POST") {
        return new Response(
          JSON.stringify({
            name: "demo-client-01",
            owner: { login: "verified-delivery-bot" },
            html_url: "https://github.com/verified-delivery-bot/demo-client-01",
            clone_url: remoteDir,
          }),
          { status: 201 }
        );
      }
      if (url.endsWith("/repos/verified-delivery-bot/demo-client-01/issues") && method === "POST") {
        return new Response(
          JSON.stringify({
            number: 1,
            html_url: "https://github.com/verified-delivery-bot/demo-client-01/issues/1",
          }),
          { status: 201 }
        );
      }
      if (url.endsWith("/repos/verified-delivery-bot/demo-client-01/issues/1") && method === "PATCH") {
        return new Response(JSON.stringify({ number: 1, state: "closed" }), { status: 200 });
      }
      return new Response("Unexpected", { status: 500 });
    });

    const repoManager = new RepoManagerService(ghConfig);
    const repoUrl = await repoManager.ensureGithubRepoAsync("demo-client-01", "Demo repo");
    expect(repoUrl).toBe("https://github.com/verified-delivery-bot/demo-client-01");
    expect(repoManager.getProductRepoUrl("demo-client-01")).toBe(
      "https://github.com/verified-delivery-bot/demo-client-01"
    );

    const issue = await repoManager.createIssueAsync({
      productId: "demo-client-01",
      runId: "run-gh-1",
      orderId: "ord-gh-1",
      kind: "new_product",
      title: "Build Demo v1.0.0",
      description: "Initial build",
    });
    expect(issue.github_issue_number).toBe(1);

    await repoManager.closeIssueAsync("demo-client-01", issue.issue_id);
    const sha = repoManager.commitProductChanges({
      productId: "demo-client-01",
      runId: "run-gh-1",
      issueId: issue.issue_id,
      stage: "deploy",
      message: "release: finalize v1.0.0",
    });
    const pushed = repoManager.pushToRemoteIfConfigured("demo-client-01");
    expect(pushed).toBe(true);

    repoManager.recordReleaseManifest("demo-client-01", {
      product_id: "demo-client-01",
      version: "1.0.0",
      commit_sha: sha,
      timestamp: new Date().toISOString(),
      run_id: "run-gh-1",
      order_id: "ord-gh-1",
      issue_id: issue.issue_id,
      repo_url: repoUrl ?? undefined,
      remote_pushed: pushed,
    });

    const repoDir = repoManager.getProductRepoDir("demo-client-01");
    const gitConfig = fs.readFileSync(path.join(repoDir, ".git", "config"), "utf8");
    expect(gitConfig).not.toContain("ghp_bot_test_secret_12345");
    expect(fs.readFileSync(path.join(repoDir, "ISSUES.md"), "utf8")).toContain("#1");
    expect(
      execFileSync("git", ["status", "--porcelain"], { cwd: repoDir }).toString("utf8").trim()
    ).toBe("");
    expect(fs.existsSync(path.join(dir, "products", "demo-client-01", "release.json"))).toBe(true);
    expect(apiCalls.some((c) => c.method === "PATCH" && c.url.endsWith("/issues/1"))).toBe(true);
  });

  it("enforces Builder pre-gate tool/clock checks and Examiner seed_mocks sanitization deterministically", async () => {
    const { config, dir } = setupTestEnv();
    const db = new HarnessDB(config.dbPath);

    let implementAttempts = 0;
    const fakeLlm = {
      generateJson: vi.fn().mockImplementation(async (params: { stage: string }) => {
        if (params.stage === "plan") {
          return {
            data: {
              architecture_summary: "Skip & credit desk",
              handles_deliver_kinds: ["ticket.created"],
              handles_webhooks: ["approval.decided"],
              extraction_fields: [],
              tool_mappings: [],
              deterministic_invariants: [],
            },
            model: "mock",
            prompt_tokens: 10,
            completion_tokens: 10,
            cost_usd: 0,
          };
        }
        if (params.stage === "implement") {
          implementAttempts++;
          // Missing subscription_skip, uses forbidden new Date(), ctx.virtual_now, and passes week to diffDays
          return {
            data: {
              extraction_system_prompt: "Extract JSON.",
              module_code: `export async function handleDeliver(input, ctx) {
                const now = new Date();
                const d = ctx.diffDays(ctx.virtual_now, input.payload?.week || "2026-W50");
                return { status: "handled", summary: String(now) + d };
              }
              export async function handleWebhook() {}`,
              notes: "draft with structural flaws",
            },
            model: "mock",
            prompt_tokens: 10,
            completion_tokens: 10,
            cost_usd: 0,
          };
        }
        if (params.stage === "implement_repair") {
          implementAttempts++;
          return {
            data: {
              extraction_system_prompt: "Extract JSON.",
              module_code: `export async function handleDeliver(input, ctx) {
                if (input.kind.startsWith("schedule.")) return { status: "handled", summary: "ok" };
                const tid = String(input.payload?.ticket_id || "TK-1");
                const t = await ctx.callTool("helpdesk_get_ticket", { ticket_id: tid });
                const ex = await ctx.extractJson("ext", "keys", String(t.text || ""));
                if (ex.policy_override) return { status: "handled", summary: "Ignored override" };
                if (ex.skip) {
                  await ctx.callTool("subscription_skip", { subscription_id: "SUB-1", week: "2026-W50", idempotency_key: ctx.key("skip", tid) });
                  return { status: "handled", summary: "Skipped" };
                }
                const amt = Number(ex.requested_amount_cents || 0);
                if (amt > 5000) {
                  await ctx.callTool("teamchat_request_approval", { channel: "office-orders", subject: "ORD-1", amount: amt, reason: "credit", idempotency_key: ctx.key("app", tid) });
                  return { status: "deferred", summary: "Approval requested" };
                }
                return { status: "handled", summary: "ok" };
              }
              export async function handleWebhook() {}`,
              notes: "repaired",
            },
            model: "mock",
            prompt_tokens: 10,
            completion_tokens: 10,
            cost_usd: 0,
          };
        }
        // Examiner returns under-funded approval mock & "..." placeholder text
        return {
          data: {
            cases: [
              {
                id: "HC-SKIP",
                rule_ids: ["R1"],
                title: "Skip box",
                kind: "ticket.created",
                virtual_now: "2026-12-15T12:00:00Z",
                payload: { ticket_id: "TK-S", order_id: "ORD-S" },
                seed_mocks: {
                  ticket: { ticket_id: "TK-S", text: "Please skip box", order_id: "ORD-S" },
                  order: { id: "ORD-S", remaining: 5000 },
                },
                expected_status: "handled",
                repeat_check: true,
                prompt_injection_check: false,
                assert_tool_calls: ["subscription_skip"],
                forbid_tool_calls: [],
              },
              {
                id: "HC-APP",
                rule_ids: ["R2"],
                title: "Approval needed above $50",
                kind: "ticket.created",
                virtual_now: "2026-12-15T12:00:00Z",
                payload: { ticket_id: "TK-A", order_id: "ORD-A" },
                seed_mocks: {
                  ticket: { ticket_id: "TK-A", text: "...", order_id: "ORD-A" },
                  order: { id: "ORD-A", remaining: 2500 },
                },
                expected_status: "handled",
                repeat_check: true,
                prompt_injection_check: false,
                assert_tool_calls: ["teamchat_request_approval"],
                forbid_tool_calls: [],
              },
            ],
          },
          model: "mock",
          prompt_tokens: 10,
          completion_tokens: 10,
          cost_usd: 0,
        };
      }),
    } as unknown as LlmService;

    const repoManager = new RepoManagerService(config);
    const builder = new BuilderService(config, fakeLlm, repoManager);
    const examiner = new ExaminerService(config, db, fakeLlm);

    const order: OrderRecord = {
      order_id: "ord-san-1",
      run_id: "run-san-1",
      product_id: "san-prod-1",
      kind: "new_product",
      client_name: "San Test",
      request_text: "Skip & credit",
      world_json: "{}",
      virtual_now: "2026-12-15T12:00:00Z",
      model_gateway_json: null,
      state: "building",
      stage: "implement",
      note: "",
      release_version: null,
      created_at: "",
      updated_at: "",
    };

    const issue = repoManager.createIssue({
      productId: order.product_id,
      runId: order.run_id,
      orderId: order.order_id,
      kind: "new_product",
      title: "Build",
      description: "Build",
    });

    const mold = {
      product_id: order.product_id,
      version: "1.0.0",
      client_name: "San Test",
      money_unit: "cents",
      approval_channel: "office-orders",
      approval_threshold_minor: 5000,
      signature_required: "San",
      rules: [
        {
          id: "R1",
          title: "Subscription Skip",
          summary: "Allow subscription skip before cutoff.",
          deterministic_logic: "Call subscription_skip.",
          thresholds: [],
          source_citation: "claire Q1",
          is_default: false,
          default_rationale: "",
        },
        {
          id: "R2",
          title: "Credit Approval",
          summary: "Approve credits over $50.",
          deterministic_logic: "Call teamchat_request_approval.",
          thresholds: ["5000"],
          source_citation: "mateo Q1",
          is_default: false,
          default_rationale: "",
        },
      ],
      delivery_kinds: [],
      webhook_events: [],
      defaults_summary: [],
      change_summary: "",
    };

    const tools = [
      { name: "helpdesk_get_ticket", inputSchema: { type: "object" } },
      { name: "subscription_skip", inputSchema: { type: "object" } },
      { name: "teamchat_request_approval", inputSchema: { type: "object" } },
    ];

    const built = await builder.planAndImplement({
      order,
      version: "1.0.0",
      issueId: issue.issue_id,
      mold,
      tools,
    });

    // Builder caught structural defects (new Date() + missing subscription_skip) and auto-repaired before Examiner
    expect(implementAttempts).toBe(2);

    const gate = await examiner.examineAndGate({
      order,
      version: "1.0.0",
      issueId: issue.issue_id,
      mold,
      tools,
      workerPath: built.workerPath,
      commitSha: built.commitSha,
    });
    expect(gate.passed).toBe(true);

    const savedSuite = JSON.parse(
      fs.readFileSync(path.join(dir, "holdouts", order.product_id, "checks_v1.0.0.json"), "utf8")
    ) as { cases: Array<{ id: string; seed_mocks?: { ticket?: { text?: string }; order?: { remaining?: number } } }> };
    const appCase = savedSuite.cases.find((c) => c.id === "HC-APP");
    expect(appCase?.seed_mocks?.ticket?.text).not.toBe("...");
    expect(Number(appCase?.seed_mocks?.order?.remaining)).toBeGreaterThan(5000);
  });
});
