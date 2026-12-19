import { appendLedgerEntry, saveConversationLog } from "../repositories/log.repository.js";
import { PlannedQuestionsSchema } from "../schemas/discovery.schema.js";
import type { OrderRecord } from "../types/contract.types.js";
import type {
  DiscoveryPromptsConfig,
  HarnessConfig,
  ModelGatewayOverride,
} from "../types/harness.types.js";
import type { ConversationLog, ConversationQA, WorldPersona } from "../types/world.types.js";
import { createLogger } from "../utils/logger.js";
import { loadPromptJson, renderPromptTemplate } from "../utils/prompt-loader.js";
import type { LlmService } from "./llm.service.js";
import type { WorldClient } from "./world-client.service.js";

const log = createLogger("discovery-service");

export class DiscoveryService {
  constructor(
    private readonly config: HarnessConfig,
    private readonly llm: LlmService
  ) {}

  private unwrapData(raw: unknown): unknown {
    let cur: unknown = raw;
    for (let depth = 0; depth < 4; depth++) {
      if (!cur || typeof cur !== "object" || Array.isArray(cur)) {
        break;
      }
      const obj = cur as Record<string, unknown>;
      if ("ok" in obj && "data" in obj && obj.data !== undefined && obj.data !== null) {
        cur = obj.data;
        continue;
      }
      if ("status" in obj && "response" in obj && obj.response !== undefined && obj.response !== null) {
        cur = obj.response;
        continue;
      }
      break;
    }
    return cur;
  }

  private async readPolicyPages(
    world: WorldClient,
    toolNames: Set<string>
  ): Promise<Array<Record<string, unknown>>> {
    if (!toolNames.has("policy_list")) return [];
    const pages: Array<Record<string, unknown>> = [];
    try {
      const rawListed = this.unwrapData(await world.callTool<unknown>("policy_list", {}));
      const listedObj =
        rawListed && typeof rawListed === "object" && !Array.isArray(rawListed)
          ? (rawListed as Record<string, unknown>)
          : null;
      const items = (
        Array.isArray(rawListed)
          ? rawListed
          : listedObj?.pages ??
            listedObj?.policies ??
            listedObj?.items ??
            (listedObj ? Object.values(listedObj).find(Array.isArray) : undefined) ??
            []
      ) as Array<string | { page_id?: string; id?: string; slug?: string; name?: string }>;

      if (items.length === 0) {
        log.warn("policy_list returned no pages", { rawListed });
      }

      for (const item of items) {
        const pageId =
          typeof item === "string"
            ? item
            : item.page_id ?? item.id ?? item.slug ?? item.name;
        if (!pageId || !toolNames.has("policy_read")) continue;
        try {
          const content = this.unwrapData(
            await world.callTool<Record<string, unknown>>("policy_read", {
              page_id: pageId,
            })
          ) as Record<string, unknown>;
          pages.push({ page_id: pageId, ...content });
        } catch (err) {
          log.warn("Failed reading policy page", {
            pageId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      log.warn("policy_list failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return pages;
  }

  async discover(
    order: OrderRecord,
    world: WorldClient,
    commitSha: string
  ): Promise<ConversationLog> {
    const startedAt = Date.now();
    const prompts = loadPromptJson<DiscoveryPromptsConfig>(
      "discovery.prompts.json",
      this.config.workdir
    );
    const view = await world.view();
    const tools = await world.listTools();
    const toolNames = new Set(tools.map((t) => t.name));

    const policyPages = await this.readPolicyPages(world, toolNames);

    const people: WorldPersona[] = (view.data?.personas ??
      view.data?.people ??
      view.personas ??
      view.people ??
      []) as WorldPersona[];
    const qa: ConversationQA[] = [];
    const askedPairs = new Set<string>();

    const askAndRecord = async (persona: WorldPersona, questionText: string) => {
      if (qa.length >= prompts.maxQuestionsPerOrder) return;
      const q = questionText.trim().slice(0, prompts.maxQuestionChars);
      if (!q) return;
      const dedupKey = `${persona.id}::${q.toLowerCase()}`;
      if (askedPairs.has(dedupKey)) return;
      askedPairs.add(dedupKey);

      try {
        const answer = await world.askPerson(persona.id, q);
        qa.push({
          persona_id: persona.id,
          persona_name: persona.display_name || persona.id,
          role: persona.role || "",
          question: q,
          answer,
          asked_at: new Date().toISOString(),
        });
        log.info("Discovery Q&A", {
          persona_id: persona.id,
          qCount: qa.length,
          q: q.slice(0, 80),
        });
      } catch (err) {
        log.warn("ask_person failed", {
          persona_id: persona.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };

    // 1. Ask every persona's suggested questions from view()
    for (const person of people) {
      for (const sq of person.suggested_questions ?? []) {
        await askAndRecord(person, sq);
      }
    }

    // 2. Ask iterative LLM-planned targeted follow-ups (parameterized from config/discovery.prompts.json)
    let promptTokens = 0;
    let completionTokens = 0;
    let costUsd = 0;
    let modelUsed = "none";
    let llmSucceeded = false;

    if (people.length > 0 && qa.length < prompts.maxQuestionsPerOrder) {
      const gateway = order.model_gateway_json
        ? (JSON.parse(order.model_gateway_json) as ModelGatewayOverride)
        : null;

      const systemPrompt = renderPromptTemplate(prompts.systemPrompt, {
        maxQuestionChars: String(Math.min(450, prompts.maxQuestionChars)),
        topics: prompts.discoveryTopics.join("; "),
      });

      const isDeflectionAnswer = (ans: string): boolean => {
        const trimmed = ans.trim();
        if (!trimmed) return true;
        if (
          /what would you like to know|ask me about|happy to help|what can i help|anything specific|how can i help/i.test(
            trimmed
          )
        ) {
          return true;
        }
        return /^(?:at\s+\d{1,2}:\d{2}:|most tickets are\b)/i.test(trimmed) || /bring the most tickets|look after our/i.test(trimmed);
      };

      const personaById = new Map(people.map((p) => [p.id, p]));
      const maxRounds = Math.max(1, prompts.maxPlanningRounds ?? 4);
      const minQuestionsTarget = Math.min(
        prompts.maxQuestionsPerOrder,
        Math.max(24, people.length * 6)
      );
      let transientRetries = 0;

      const getUnprobedPersonas = () =>
        people.filter(
          (p) => !qa.some((entry) => entry.persona_id === p.id && !isDeflectionAnswer(entry.answer))
        );

      for (let round = 0; round < maxRounds && qa.length < prompts.maxQuestionsPerOrder; round++) {
        try {
          const remaining = prompts.maxQuestionsPerOrder - qa.length;
          const unprobedBefore = getUnprobedPersonas();
          const planned = await this.llm.generateJson({
            runId: order.run_id,
            stage: "discover",
            gatewayOverride: gateway,
            schema: PlannedQuestionsSchema,
            systemPrompt,
            userPrompt: JSON.stringify({
              round: round + 1,
              max_rounds: maxRounds,
              client_name: order.client_name,
              request_text: order.request_text,
              scenario:
                (view as { scenario?: unknown; data?: { scenario?: unknown } }).scenario ??
                (view as { data?: { scenario?: unknown } }).data?.scenario ??
                null,
              components:
                (view as { components?: unknown; data?: { components?: unknown } }).components ??
                (view as { data?: { components?: unknown } }).data?.components ??
                [],
              people: people.map((p) => ({
                id: p.id,
                display_name: p.display_name,
                role: p.role,
              })),
              personas_needing_followups: unprobedBefore.map((p) => ({
                id: p.id,
                display_name: p.display_name,
                role: p.role,
              })),
              questions_asked_per_persona: Object.fromEntries(
                people.map((p) => [p.id, qa.filter((q) => q.persona_id === p.id).length])
              ),
              available_tools: tools
                .filter(
                  (t) =>
                    ![
                      "view",
                      "ask_person",
                      "mark_build_complete",
                      "report_change_live",
                      "practice_reset",
                      "policy_list",
                      "policy_read",
                    ].includes(t.name)
                )
                .map((t) => ({
                  name: t.name,
                  description: t.description,
                })),
              policy_pages: policyPages,
              already_asked: qa.map((item) => ({
                persona_id: item.persona_id,
                question: item.question,
                answer: item.answer,
              })),
              remaining_question_budget: Math.min(prompts.plannedQuestionBatchLimit, remaining),
            }),
          });

          llmSucceeded = true;
          transientRetries = 0;
          promptTokens += planned.prompt_tokens;
          completionTokens += planned.completion_tokens;
          costUsd += planned.cost_usd;
          modelUsed = planned.model;

          const beforeCount = qa.length;
          for (const item of planned.data.questions) {
            if (qa.length >= prompts.maxQuestionsPerOrder) break;
            const person = personaById.get(item.persona_id);
            if (!person) continue;
            // Prevent one persona from monopolizing the 60-question budget while peers are under-probed
            const askedForThis = qa.filter((q) => q.persona_id === person.id).length;
            const minPeerAsked = Math.min(
              ...people.map((p) => qa.filter((q) => q.persona_id === p.id).length)
            );
            if (people.length > 1 && askedForThis >= Math.max(12, minPeerAsked + 6)) {
              continue;
            }
            await askAndRecord(person, item.question);
          }

          let unprobedAfter = getUnprobedPersonas();
          // If LLM stopped proposing questions before all personas answered substantively, send short role-targeted probes
          if ((planned.data.questions.length === 0 || qa.length === beforeCount) && unprobedAfter.length > 0) {
            const focusWords = tools
              .map((t) => t.name.split("_")[0])
              .filter((w, i, arr) => w && arr.indexOf(w) === i && !["view", "ask", "mark", "report", "practice", "policy"].includes(w))
              .slice(0, 6)
              .join(", ");
            for (const person of unprobedAfter) {
              if (qa.length >= prompts.maxQuestionsPerOrder) break;
              const roleTopic = person.role ? person.role.replace(/[-_]+/g, " ") : person.id;
              await askAndRecord(
                person,
                `What exact numbers, thresholds, channels, caps, or tool rules apply to ${roleTopic} (${focusWords})?`
              );
            }
            unprobedAfter = getUnprobedPersonas();
          }

          const allProbed = unprobedAfter.length === 0;
          if (
            (planned.data.done || qa.length === beforeCount) &&
            round >= 1 &&
            allProbed &&
            qa.length >= minQuestionsTarget
          ) {
            break;
          }
          if (qa.length === beforeCount && round >= 2 && unprobedAfter.length === 0) {
            break;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if ((msg.includes("503") || msg.includes("429") || msg.includes("timeout")) && transientRetries < 2) {
            transientRetries++;
            log.warn("Transient LLM error during discovery round; retrying", {
              round: round + 1,
              transientRetries,
              error: msg,
            });
            await new Promise((r) => setTimeout(r, 1500));
            round--;
            continue;
          }
          log.warn("LLM discovery planning failed; using parameterized fallback templates", {
            round: round + 1,
            error: msg,
          });
          break;
        }
      }

      if (!llmSucceeded) {
        const toolSummary = tools
          .map((t) => t.name)
          .filter(
            (n) =>
              ![
                "view",
                "ask_person",
                "mark_build_complete",
                "report_change_live",
                "practice_reset",
              ].includes(n)
          )
          .slice(0, 8)
          .join(", ");

        for (const person of people) {
          for (const tpl of prompts.fallbackTemplates) {
            const rendered = renderPromptTemplate(tpl, {
              display_name: person.display_name || person.id,
              role: person.role || person.id,
              tools: toolSummary || "the client tools",
            });
            await askAndRecord(person, rendered);
          }
        }
      }

      // Domain-agnostic follow-up sweep: cover unconfirmed policy rule IDs & invited topics
      // without repeating deflected/useless topics
      const ruleIds = new Set<string>();
      const ruleTitles = new Map<string, string>();
      const policyBlob = JSON.stringify(policyPages);
      for (const match of policyBlob.matchAll(/\b(R\d{1,2})\b(?:\s+([A-Za-z][A-Za-z\s-]{2,28})[.:])?/g)) {
        ruleIds.add(match[1]);
        if (match[2] && !ruleTitles.has(match[1])) {
          ruleTitles.set(match[1], match[2].trim());
        }
      }
      for (const entry of qa) {
        for (const match of entry.answer.matchAll(/\b(R\d{1,2})\b/g)) {
          ruleIds.add(match[1]);
        }
      }

      // Track which rule IDs have already been substantively explained in any answer
      const explainedRuleIds = new Set<string>();
      for (const entry of qa) {
        if (/^ask me about/i.test(entry.answer.trim())) continue;
        for (const ruleId of ruleIds) {
          if (new RegExp(`\\b${ruleId}\\b`).test(entry.answer)) {
            explainedRuleIds.add(ruleId);
          }
        }
      }

      // Identify persona(s) that handle policy rules (e.g. invited specific rule questions or previously answered a rule ID, preferring support/policy roles)
      const rulePolicyPersonas = people.filter((p) =>
        qa.some(
          (q) =>
            q.persona_id === p.id &&
            (/ask me about a specific/i.test(q.answer) || /\bR\d{1,2}\b/.test(q.answer))
        )
      );
      const preferredPolicyPersona =
        rulePolicyPersonas.find((p) => /support|policy|service/i.test(p.role || p.id)) ??
        rulePolicyPersonas.find((p) =>
          qa.some((q) => q.persona_id === p.id && /ask me about a specific/i.test(q.answer))
        ) ??
        rulePolicyPersonas[0];

      if (preferredPolicyPersona && ruleIds.size > 0) {
        for (const ruleId of Array.from(ruleIds).sort(
          (a, b) => Number(a.slice(1)) - Number(b.slice(1))
        )) {
          if (qa.length >= prompts.maxQuestionsPerOrder) break;
          if (explainedRuleIds.has(ruleId)) continue;
          const askedLower = qa
            .filter((q) => q.persona_id === preferredPolicyPersona.id)
            .map((q) => q.question.toLowerCase())
            .join("\n");
          if (new RegExp(`\\b${ruleId}\\b`, "i").test(askedLower)) continue;
          const heading = ruleTitles.get(ruleId);
          const qText = heading
            ? `How does ${ruleId} (${heading}) work, including exact thresholds and exceptions?`
            : `What is the exact rule, numbers, boundaries, and exceptions for ${ruleId}?`;
          await askAndRecord(preferredPolicyPersona, qText);
        }
      }

      for (const entry of [...qa]) {
        if (qa.length >= prompts.maxQuestionsPerOrder) break;
        const person = personaById.get(entry.persona_id);
        if (!person) continue;

        const askedLower = qa
          .filter((q) => q.persona_id === person.id)
          .map((q) => q.question.toLowerCase())
          .join("\n");

        const askMatch = entry.answer.match(/ask me about ([^.!?]+)/i);
        if (askMatch) {
          const cleanClause = askMatch[1].replace(/\band I(?:'ll| will| can)\b.*$/i, "");
          const topics = cleanClause
            .split(/,| and | or /i)
            .map((s) => s.trim())
            .filter(
              (s) =>
                s.length > 2 &&
                s.split(/\s+/).length <= 3 &&
                !/\b(specific|one|exact rule|give you|anything|else)\b/i.test(s)
            );
          for (const topic of topics) {
            if (qa.length >= prompts.maxQuestionsPerOrder) break;
            if (askedLower.includes(topic.toLowerCase())) continue;
            await askAndRecord(
              person,
              `What are the exact rules, values, edge cases, and requirements for ${topic}?`
            );
          }
        }
      }

      // Cross-persona keyword diversity sweep: ensure under-probed personas receive short keyword probes
      // for key tool verbs / schedule / safety concepts not yet asked to them (e.g. swap, allergen, schedule/report)
      if (qa.length < prompts.maxQuestionsPerOrder && qa.length >= 6 && people.length > 1) {
        const keywordProbes: Array<{ match: RegExp; roleHint?: RegExp; question: string; kw: string }> = [];
        const toolNamesLower = tools.map((t) => t.name.toLowerCase()).join(" ");
        const reqAndPages = `${order.request_text}\n${policyBlob}`.toLowerCase();
        if (/\bswap\b|allergen/i.test(`${toolNamesLower} ${reqAndPages}`)) {
          keywordProbes.push({
            match: /\bswap\b|allergen/i,
            roleHint: /kitchen|ops|operation|culinary|support/i,
            question: "What are the meal swap and allergen rules?",
            kw: "allergen",
          });
        }
        if (/packing_report|schedule\.|report\b/i.test(`${toolNamesLower} ${reqAndPages}`)) {
          keywordProbes.push({
            match: /report|schedule|monday/i,
            roleHint: /kitchen|ops|operation|lead|support/i,
            question: "What summary goes into the Monday schedule report?",
            kw: "monday",
          });
        }
        if (/\bmerge\b|duplicate/i.test(`${toolNamesLower} ${reqAndPages}`)) {
          keywordProbes.push({
            match: /\bmerge\b|duplicate/i,
            roleHint: /support|care|lead/i,
            question: "Duplicate tickets and merge rules?",
            kw: "duplicate",
          });
        }
        if (/refund|accounts|threshold/i.test(`${toolNamesLower} ${reqAndPages}`)) {
          keywordProbes.push({
            match: /accounts|threshold/i,
            roleHint: /account|finance|billing/i,
            question: "Exact amount threshold for #accounts approval?",
            kw: "#accounts",
          });
        }
        for (const probe of keywordProbes) {
          if (qa.length >= prompts.maxQuestionsPerOrder) break;
          const sortedPeople = [...people].sort(
            (a, b) =>
              qa.filter((q) => q.persona_id === a.id).length -
              qa.filter((q) => q.persona_id === b.id).length
          );
          const target =
            sortedPeople.find(
              (p) =>
                (!probe.roleHint || probe.roleHint.test(`${p.role ?? ""} ${p.id}`)) &&
                !qa.some((q) => q.persona_id === p.id && q.question.toLowerCase().includes(probe.kw))
            ) ?? sortedPeople[0];
          const alreadyAsked = qa.some(
            (q) => q.persona_id === target.id && q.question.toLowerCase().includes(probe.kw)
          );
          if (!alreadyAsked) {
            await askAndRecord(target, probe.question);
          }
        }
      }
    }

    const conversation: ConversationLog = {
      product_id: order.product_id,
      run_id: order.run_id,
      order_id: order.order_id,
      client_name: order.client_name,
      request_text: order.request_text,
      virtual_now: order.virtual_now,
      view: { ...view, policy_pages: policyPages },
      tools,
      qa,
    };

    const filePath = saveConversationLog(
      this.config.workdir,
      order.product_id,
      order.run_id,
      conversation
    );
    log.info("Saved discovery conversation log", {
      filePath,
      questions_asked: qa.length,
      policy_pages: policyPages.length,
    });

    appendLedgerEntry(this.config.workdir, {
      timestamp: new Date().toISOString(),
      run_id: order.run_id,
      product_id: order.product_id,
      order_id: order.order_id,
      stage: "discover",
      harness: "ts-deterministic-harness",
      model: modelUsed,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      cost_usd: costUsd,
      duration_sec: Number(((Date.now() - startedAt) / 1000).toFixed(3)),
      outcome: `asked_${qa.length}_questions`,
      issue_id: "discover",
      commit_sha: commitSha,
    });

    return conversation;
  }
}
