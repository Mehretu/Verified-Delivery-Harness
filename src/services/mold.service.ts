import fs from "node:fs";
import path from "node:path";
import { appendLedgerEntry } from "../repositories/log.repository.js";
import { MoldSpecSchema } from "../schemas/factory.schema.js";
import type { MoldPromptsConfig, MoldSpec } from "../types/factory.types.js";
import type { OrderRecord } from "../types/contract.types.js";
import type { HarnessConfig, RoutingConfig } from "../types/harness.types.js";
import type { ConversationLog } from "../types/world.types.js";
import { createLogger } from "../utils/logger.js";
import { loadPromptJson, renderPromptTemplate } from "../utils/prompt-loader.js";
import type { LlmService } from "./llm.service.js";
import type { RepoManagerService } from "./repo-manager.service.js";

const log = createLogger("mold-service");

function renderMoldMarkdown(mold: MoldSpec, prevMold?: MoldSpec | null): string {
  const lines: string[] = [
    `# Spec Mold: ${mold.client_name} (\`${mold.product_id}\` v${mold.version})`,
    "",
    `- **Run ID:** \`${mold.run_id}\``,
    `- **Order ID:** \`${mold.order_id}\``,
    `- **Money Unit:** \`${mold.money_unit}\``,
    `- **Approval Channel:** \`${mold.approval_channel || "none"}\``,
    `- **Approval Threshold (minor units):** \`${mold.approval_threshold_minor ?? "none"}\``,
    `- **Reply Signature:** \`${mold.signature_required || "none"}\``,
    "",
  ];

  if (mold.change_summary) {
    lines.push("## Change Summary", "", mold.change_summary, "");
  }

  lines.push("## Business Rules (Spec-as-Source)", "");
  for (const rule of mold.rules) {
    const tag = rule.is_default ? " `[DEFAULT]`" : "";
    lines.push(`### ${rule.id}: ${rule.title}${tag}`);
    lines.push(`- **Rule:** ${rule.summary}`);
    lines.push(`- **Deterministic Logic:** ${rule.deterministic_logic}`);
    if (rule.thresholds.length > 0) {
      lines.push(`- **Thresholds/Values:** ${rule.thresholds.join(", ")}`);
    }
    lines.push(`- **Source Citation:** ${rule.source_citation}`);
    if (rule.is_default && rule.default_rationale) {
      lines.push(`- **Default Rationale:** ${rule.default_rationale}`);
    }
    lines.push("");
  }

  lines.push("## Delivery Kinds", "");
  for (const dk of mold.delivery_kinds) {
    lines.push(`- **\`${dk.kind}\`** (fields: ${dk.payload_fields.join(", ") || "any"}) — ${dk.workflow_steps.join(" -> ")} *(${dk.source_citation})*`);
  }
  lines.push("");

  lines.push("## Webhooks & Async Events", "");
  if (mold.webhook_events.length === 0) {
    lines.push("- None declared `[DEFAULT]`");
  } else {
    for (const wh of mold.webhook_events) {
      lines.push(`- **\`${wh.event_type}\`**: ${wh.action_when_received} | Guard: ${wh.duplicate_guard} *(${wh.source_citation})*`);
    }
  }
  lines.push("");

  lines.push("## Explicit `[DEFAULT]` Decisions", "");
  if (mold.defaults_summary.length === 0) {
    lines.push("- All core behaviors verified directly from discovery Q&A and policy pages.");
  } else {
    for (const def of mold.defaults_summary) {
      lines.push(`- [DEFAULT] ${def}`);
    }
  }
  lines.push("");

  if (prevMold) {
    const prevById = new Map(prevMold.rules.map((r) => [r.id, r]));
    lines.push("## Mold Diff vs. Previous Version", "");
    for (const r of mold.rules) {
      const old = prevById.get(r.id);
      if (!old) {
        lines.push(`- **ADDED ${r.id}**: ${r.summary}`);
      } else if (old.deterministic_logic !== r.deterministic_logic || old.summary !== r.summary) {
        lines.push(`- **MODIFIED ${r.id}**: ${old.summary} -> ${r.summary}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

function buildFallbackMold(
  order: OrderRecord,
  version: string,
  conversation: ConversationLog,
  prevMold?: MoldSpec | null
): MoldSpec {
  const qaBlob = conversation.qa.map((q) => `${q.persona_id}: ${q.answer}`).join("\n");
  const pages = Array.isArray(conversation.view?.policy_pages)
    ? conversation.view.policy_pages
    : [];
  const toolNames = new Set(conversation.tools.map((t) => t.name));

  const rules = [
    ...(prevMold?.rules ?? []),
    {
      id: "R1",
      title: "Client Request Baseline",
      summary: order.request_text.slice(0, 300),
      deterministic_logic: "Inspect incoming delivery payload, lookup authoritative world records, apply client rules deterministically with virtual_now and integer money units.",
      thresholds: [],
      source_citation: qaBlob ? "request_text + discovery Q&A" : "request_text",
      is_default: pages.length === 0 && conversation.qa.length === 0,
      default_rationale: "Fallback baseline synthesized when LLM mold planner was unavailable.",
    },
  ];

  const deliveryKinds = [
    {
      kind: "ticket.created",
      payload_fields: ["ticket_id", "order_id"],
      workflow_steps: ["Fetch ticket/order state", "Evaluate policy rules deterministically", "Execute idempotent tool calls"],
      approval_required: toolNames.has("teamchat_request_approval"),
      idempotency_notes: "Keyed by product_id + ticket_id + action.",
      source_citation: "world.tools",
    },
  ];

  for (const dk of prevMold?.delivery_kinds ?? []) {
    if (!deliveryKinds.some((x) => x.kind === dk.kind)) deliveryKinds.push(dk);
  }

  return {
    product_id: order.product_id,
    version,
    run_id: order.run_id,
    order_id: order.order_id,
    client_name: order.client_name,
    created_at: new Date().toISOString(),
    money_unit: "cents",
    approval_channel: prevMold?.approval_channel ?? "",
    approval_threshold_minor: prevMold?.approval_threshold_minor ?? null,
    signature_required: prevMold?.signature_required ?? "",
    rules: rules.slice(0, 20),
    delivery_kinds: deliveryKinds,
    webhook_events: prevMold?.webhook_events ?? [],
    defaults_summary: ["Fallback deterministic mold used [DEFAULT]"],
    change_summary: order.kind === "change" ? order.request_text : "",
  };
}

export class MoldService {
  constructor(
    private readonly config: HarnessConfig,
    private readonly llm: LlmService,
    private readonly repoManager: RepoManagerService
  ) {}

  loadExistingMold(productId: string): MoldSpec | null {
    const repoDir = this.repoManager.getProductRepoDir(productId);
    const moldJsonPath = path.join(repoDir, "mold.json");
    if (!fs.existsSync(moldJsonPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(moldJsonPath, "utf8")) as MoldSpec;
    } catch {
      return null;
    }
  }

  async generateAndSaveMold(params: {
    order: OrderRecord;
    version: string;
    issueId: string;
    conversation: ConversationLog;
    previousMold?: MoldSpec | null;
  }): Promise<MoldSpec> {
    const startedAt = Date.now();
    const { order, version, issueId, conversation, previousMold } = params;

    const prompts = loadPromptJson<MoldPromptsConfig>("mold.prompts.json", this.config.workdir);
    const routing = loadPromptJson<RoutingConfig>("routing.json", this.config.workdir);
    const stageRoute = routing.stages.mold ?? {
      harness: "ts-deterministic-harness",
      model: this.config.geminiModel,
      reason: "Default mold synthesis route",
    };

    const gateway = order.model_gateway_json ? JSON.parse(order.model_gateway_json) : null;

    let moldSpec: MoldSpec;
    let modelUsed = stageRoute.model;
    let promptTokens = 0;
    let completionTokens = 0;
    let costUsd = 0;

    try {
      const payload = {
        product_id: order.product_id,
        version,
        kind: order.kind,
        client_name: order.client_name,
        request_text: order.request_text,
        virtual_now: order.virtual_now,
        policy_pages: conversation.view?.policy_pages ?? [],
        qa: conversation.qa.map((q) => ({
          persona: `${q.persona_id} (${q.role})`,
          question: q.question,
          answer: q.answer,
        })),
        tools: conversation.tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
        ...(previousMold ? { previous_mold: previousMold } : {}),
      };

      const res = await this.llm.generateJson({
        runId: order.run_id,
        stage: "mold",
        gatewayOverride: gateway,
        modelOverride: stageRoute.model,
        schema: MoldSpecSchema,
        systemPrompt: prompts.systemPrompt,
        userPrompt: renderPromptTemplate(prompts.userPromptTemplate, {
          payloadJson: JSON.stringify(payload),
        }),
        timeoutMs: 45000,
      });

      moldSpec = {
        ...res.data,
        product_id: order.product_id,
        version,
        run_id: order.run_id,
        order_id: order.order_id,
        created_at: new Date().toISOString(),
      };
      modelUsed = res.model;
      promptTokens = res.prompt_tokens;
      completionTokens = res.completion_tokens;
      costUsd = res.cost_usd;
    } catch (err) {
      log.warn("LLM mold generation failed; synthesizing structured fallback mold", {
        product_id: order.product_id,
        error: err instanceof Error ? err.message : String(err),
      });
      moldSpec = buildFallbackMold(order, version, conversation, previousMold);
      modelUsed = "deterministic-fallback";
    }

    const repoDir = this.repoManager.ensureProductRepo(order.product_id);
    fs.writeFileSync(path.join(repoDir, "mold.json"), JSON.stringify(moldSpec, null, 2), "utf8");
    fs.writeFileSync(
      path.join(repoDir, "mold.md"),
      renderMoldMarkdown(moldSpec, previousMold),
      "utf8"
    );

    const commitSha = this.repoManager.commitProductChanges({
      productId: order.product_id,
      runId: order.run_id,
      issueId,
      stage: "mold",
      message: `mold: generate v${version} Spec-as-Source mold`,
    });

    appendLedgerEntry(this.config.workdir, {
      timestamp: new Date().toISOString(),
      run_id: order.run_id,
      product_id: order.product_id,
      order_id: order.order_id,
      stage: "mold",
      harness: stageRoute.harness,
      model: modelUsed,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      cost_usd: costUsd,
      duration_sec: Number(((Date.now() - startedAt) / 1000).toFixed(3)),
      outcome: `mold_v${version}_${moldSpec.rules.length}_rules`,
      issue_id: issueId,
      commit_sha: commitSha,
    });

    return moldSpec;
  }
}
