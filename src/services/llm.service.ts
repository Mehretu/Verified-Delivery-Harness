import type { z } from "zod";
import type { HarnessDB } from "../repositories/harness.db.js";
import type {
  HarnessConfig,
  LlmJsonResult,
  ModelGatewayOverride,
} from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("llm-service");

export class LlmService {
  private keyIndex = 0;
  private readonly keyCooldownUntil = new Map<number, number>();

  constructor(
    private readonly config: HarnessConfig,
    private readonly db: HarnessDB
  ) {}

  private checkBudget(): void {
    if (this.config.budgetUsd !== null) {
      const spent = this.db.getTotalSpendUsd();
      if (spent >= this.config.budgetUsd) {
        throw new Error(
          `Sandbox LLM budget exceeded ($${spent.toFixed(4)} >= $${this.config.budgetUsd.toFixed(4)})`
        );
      }
    }
  }

  private nextGeminiKey(skipIndices?: Set<number>): { key: string; idx: number } {
    const total = this.config.geminiApiKeys.length;
    if (total === 0) {
      throw new Error("No GEMINI_API_KEY configured");
    }
    const now = Date.now();
    // First pass: find a key not tried yet in this call AND not in cooldown
    for (let offset = 0; offset < total; offset++) {
      const candidate = (this.keyIndex + offset) % total;
      if (skipIndices?.has(candidate)) continue;
      const until = this.keyCooldownUntil.get(candidate) ?? 0;
      if (now >= until) {
        this.keyIndex = (candidate + 1) % total;
        return { key: this.config.geminiApiKeys[candidate], idx: candidate };
      }
    }
    // Fallback: pick any key not tried yet in this call
    for (let offset = 0; offset < total; offset++) {
      const candidate = (this.keyIndex + offset) % total;
      if (!skipIndices?.has(candidate)) {
        this.keyIndex = (candidate + 1) % total;
        return { key: this.config.geminiApiKeys[candidate], idx: candidate };
      }
    }
    const idx = this.keyIndex % total;
    this.keyIndex = (idx + 1) % total;
    return { key: this.config.geminiApiKeys[idx], idx };
  }

  private extractJsonBlock(rawText: string): string {
    const trimmed = rawText.trim();
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

    // Scan for the first balanced {...} JSON object ignoring braces inside strings
    const start = candidate.indexOf("{");
    if (start === -1) return candidate;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          return candidate.slice(start, i + 1);
        }
      }
    }

    const lastBrace = candidate.lastIndexOf("}");
    if (lastBrace > start) {
      return candidate.slice(start, lastBrace + 1);
    }
    return candidate;
  }

  async generateJson<T>(params: {
    runId: string;
    stage: string;
    systemPrompt: string;
    userPrompt: string;
    schema: z.ZodType<T, z.ZodTypeDef, unknown>;
    gatewayOverride?: ModelGatewayOverride | null;
    modelOverride?: string;
    timeoutMs?: number;
    maxAttempts?: number;
    temperature?: number;
    preferAlternateModel?: boolean;
  }): Promise<LlmJsonResult<T>> {
    this.checkBudget();

    const openaiBase =
      params.gatewayOverride?.openai_base_url ||
      params.gatewayOverride?.base_url ||
      this.config.sandboxOpenAIBaseUrl;
    const anthropicBase =
      params.gatewayOverride?.anthropic_base_url || this.config.sandboxAnthropicBaseUrl;
    const gatewayKey = params.gatewayOverride?.api_key || this.config.sandboxModelApiKey;

    if (openaiBase && gatewayKey) {
      return await this.callOpenAICompatible(
        openaiBase,
        gatewayKey,
        params.gatewayOverride?.model || "gpt-4o-mini",
        params
      );
    }

    if (anthropicBase && gatewayKey) {
      return await this.callAnthropicCompatible(
        anthropicBase,
        gatewayKey,
        params.gatewayOverride?.model || "claude-3-5-haiku-latest",
        params
      );
    }
    const openrouterUrl = (this.config.openrouterUrl || "https://openrouter.ai/api/v1").trim();
    const openrouterKey = (this.config.openrouterApiKey || "").trim();
    const isHeavyJsonStage =
      params.stage === "implement" ||
      params.stage === "implement_repair" ||
      params.stage === "examine_and_gate";
    const configuredPrimary = this.config.openrouterModel || "google/gemini-2.5-flash-lite";
    const configuredFallbacks = this.config.openrouterFallbackModels ?? ["openai/gpt-4o-mini"];
    const primaryChoice = isHeavyJsonStage
      ? configuredFallbacks.find((m) => m.includes("gpt-4o")) || "openai/gpt-4o-mini"
      : configuredPrimary;
    const altList = Array.from(
      new Set([configuredPrimary, ...configuredFallbacks].filter((m) => m !== primaryChoice))
    );
    const openrouterPrimary =
      params.preferAlternateModel && altList.length > 0 ? altList[0] : primaryChoice;
    const openrouterFallbacks = Array.from(
      new Set([primaryChoice, ...altList].filter((m) => m !== openrouterPrimary))
    );

    if (openrouterKey && this.config.preferFreeGemini && this.config.geminiApiKeys.length > 0) {
      try {
        return await this.callGeminiWithRotation(params);
      } catch (err) {
        log.warn("Free Gemini exhausted/failed; falling back to OpenRouter", {
          error: err instanceof Error ? err.message : String(err),
        });
        return await this.callOpenAICompatible(
          openrouterUrl,
          openrouterKey,
          openrouterPrimary,
          params,
          openrouterFallbacks
        );
      }
    }

    if (openrouterKey) {
      return await this.callOpenAICompatible(
        openrouterUrl,
        openrouterKey,
        openrouterPrimary,
        params,
        openrouterFallbacks
      );
    }

    return await this.callGeminiWithRotation(params);
  }

  private async callGeminiWithRotation<T>(params: {
    runId: string;
    stage: string;
    systemPrompt: string;
    userPrompt: string;
    schema: z.ZodType<T, z.ZodTypeDef, unknown>;
    modelOverride?: string;
    timeoutMs?: number;
    maxAttempts?: number;
    temperature?: number;
    preferAlternateModel?: boolean;
  }): Promise<LlmJsonResult<T>> {
    const totalKeys = Math.max(1, this.config.geminiApiKeys.length);
    const maxAttempts = params.maxAttempts
      ? Math.min(totalKeys, params.maxAttempts)
      : params.stage.startsWith("deliver")
        ? Math.min(totalKeys, 2)
        : totalKeys;
    const modelCandidates = Array.from(
      new Set(
        [
          ...(params.modelOverride ? [params.modelOverride] : []),
          this.config.geminiModel,
          ...(this.config.geminiFallbackModels ?? []),
        ].filter(Boolean)
      )
    );
    let lastError: unknown;

    const baseTimeoutMs = params.timeoutMs ?? (params.stage.startsWith("deliver") ? 6500 : 25000);

    for (let mIdx = 0; mIdx < modelCandidates.length; mIdx++) {
      const model = modelCandidates[mIdx];
      const triedIndices = new Set<number>();

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const { key, idx } = this.nextGeminiKey(triedIndices);
        triedIndices.add(idx);
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent`;

        try {
          const res = await fetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": key,
            },
            body: JSON.stringify({
              systemInstruction: {
                parts: [{ text: params.systemPrompt }],
              },
              contents: [
                {
                  role: "user",
                  parts: [{ text: params.userPrompt }],
                },
              ],
              generationConfig: {
                temperature: 0,
                responseMimeType: "application/json",
              },
            }),
            signal: AbortSignal.timeout(baseTimeoutMs),
          });

          if (res.status === 429 || res.status >= 500) {
            if (mIdx === 0) {
              this.keyCooldownUntil.set(idx, Date.now() + 15000);
            }
            const errText = await res.text().catch(() => "");
            log.warn("Gemini API error; rotating key", {
              model,
              keyIndex: idx,
              status: res.status,
              body: errText.slice(0, 200),
            });
            lastError = new Error(`Gemini (${model}) HTTP ${res.status}: ${errText.slice(0, 200)}`);
            continue;
          }

          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            throw new Error(`Gemini (${model}) HTTP ${res.status}: ${errText.slice(0, 300)}`);
          }

          const body = (await res.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
            };
          };

          const rawText = body.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
          const parsedJson = JSON.parse(this.extractJsonBlock(rawText));
          const validated = params.schema.parse(parsedJson);

          const promptTokens = body.usageMetadata?.promptTokenCount ?? 0;
          const completionTokens = body.usageMetadata?.candidatesTokenCount ?? 0;
          const costUsd = 0; // Free-tier keys locally

          this.db.recordLlmUsage({
            run_id: params.runId,
            stage: params.stage,
            model,
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            cost_usd: costUsd,
          });

          return {
            data: validated,
            model,
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            cost_usd: costUsd,
          };
        } catch (err) {
          lastError = err;
          log.warn("Gemini call attempt failed", {
            model,
            keyIndex: idx,
            error: err instanceof Error ? err.message : String(err),
          });
          // If the model responded with valid HTTP 200 but failed JSON/Zod validation,
          // switching keys on the same model rarely helps; move on to the fallback model faster.
          const errMsg = err instanceof Error ? err.message : String(err);
          const isTimeoutOrNet =
            errMsg.includes("timeout") ||
            errMsg.includes("AbortError") ||
            errMsg.includes("fetch failed");
          if (!isTimeoutOrNet && attempt >= 0) {
            break;
          }
        }
      }

      if (mIdx + 1 < modelCandidates.length) {
        log.warn("Gemini model exhausted attempts; trying fallback model", {
          failedModel: model,
          nextModel: modelCandidates[mIdx + 1],
        });
      }
    }

    throw lastError instanceof Error ? lastError : new Error("All Gemini models and keys failed");
  }

  private async callOpenAICompatible<T>(
    baseUrl: string,
    apiKey: string,
    model: string,
    params: {
      runId: string;
      stage: string;
      systemPrompt: string;
      userPrompt: string;
      schema: z.ZodType<T, z.ZodTypeDef, unknown>;
      timeoutMs?: number;
      temperature?: number;
    },
    fallbackModels: string[] = []
  ): Promise<LlmJsonResult<T>> {
    const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const isOpenRouter = baseUrl.includes("openrouter.ai");
    const normalizeModel = (m: string) =>
      isOpenRouter && !m.includes("/") ? `openai/${m}` : m;

    const candidates = Array.from(
      new Set([normalizeModel(model), ...fallbackModels.map(normalizeModel)].filter(Boolean))
    );
    let lastError: unknown;

    for (const candidateModel of candidates) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
              ...(isOpenRouter
                ? { "HTTP-Referer": "https://simhours.10academy.org", "X-Title": this.config.harnessName }
                : {}),
            },
            body: JSON.stringify({
              model: candidateModel,
              temperature: params.temperature ?? 0,
              max_tokens: 8192,
              response_format: { type: "json_object" },
              ...(isOpenRouter ? { usage: { include: true } } : {}),
              messages: [
                { role: "system", content: params.systemPrompt },
                { role: "user", content: params.userPrompt },
              ],
            }),
            signal: AbortSignal.timeout(params.timeoutMs ?? 60000),
          });

          if (res.status === 429 || res.status >= 500) {
            const errText = await res.text().catch(() => "");
            lastError = new Error(
              `OpenAI gateway (${candidateModel}) HTTP ${res.status}: ${errText.slice(0, 300)}`
            );
            log.warn("OpenAI-compatible gateway transient error; retrying", {
              model: candidateModel,
              attempt: attempt + 1,
              status: res.status,
            });
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
            continue;
          }

          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            throw new Error(
              `OpenAI gateway (${candidateModel}) HTTP ${res.status}: ${errText.slice(0, 300)}`
            );
          }

          const body = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              cost_usd?: number;
              cost?: number;
            };
          };

          const promptTokens = body.usage?.prompt_tokens ?? 0;
          const completionTokens = body.usage?.completion_tokens ?? 0;
          const costUsd =
            body.usage?.cost ??
            body.usage?.cost_usd ??
            (promptTokens * 0.15 + completionTokens * 0.6) / 1_000_000;

          // Record billed API usage before schema/JSON parsing so failed parse attempts still count toward budget
          if (promptTokens > 0 || completionTokens > 0 || costUsd > 0) {
            this.db.recordLlmUsage({
              run_id: params.runId,
              stage: params.stage,
              model: candidateModel,
              prompt_tokens: promptTokens,
              completion_tokens: completionTokens,
              cost_usd: costUsd,
            });
          }

          const rawText = body.choices?.[0]?.message?.content ?? "";
          const validated = params.schema.parse(JSON.parse(this.extractJsonBlock(rawText)));

          return {
            data: validated,
            model: candidateModel,
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            cost_usd: costUsd,
          };
        } catch (err) {
          lastError = err;
          log.warn("OpenAI-compatible gateway call failed", {
            model: candidateModel,
            attempt: attempt + 1,
            error: err instanceof Error ? err.message : String(err),
          });
          // Only retry same model on network/timeout; otherwise fall back to next model candidate
          const msg = err instanceof Error ? err.message.toLowerCase() : "";
          const isNetOrTimeout =
            msg.includes("timeout") ||
            msg.includes("timed out") ||
            msg.includes("fetch failed") ||
            msg.includes("econnreset");
          const retryable = isNetOrTimeout || msg.includes("http 429") || msg.includes("http 5");
          if (!retryable) break;
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, isNetOrTimeout ? 1500 : 500));
          }
        }
      }
      // Pause briefly before switching model on brief network drops so we don't fail both models inside a 0.4s Wi-Fi blip
      const lastMsg = lastError instanceof Error ? lastError.message.toLowerCase() : "";
      if (lastMsg.includes("fetch failed") || lastMsg.includes("econnreset")) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }

    throw lastError instanceof Error ? lastError : new Error("OpenAI-compatible gateway failed");
  }

  private async callAnthropicCompatible<T>(
    baseUrl: string,
    apiKey: string,
    model: string,
    params: {
      runId: string;
      stage: string;
      systemPrompt: string;
      userPrompt: string;
      schema: z.ZodType<T, z.ZodTypeDef, unknown>;
      timeoutMs?: number;
    }
  ): Promise<LlmJsonResult<T>> {
    const endpoint = `${baseUrl.replace(/\/+$/, "")}/v1/messages`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 8192,
        temperature: 0,
        system: params.systemPrompt,
        messages: [{ role: "user", content: params.userPrompt }],
      }),
      signal: AbortSignal.timeout(params.timeoutMs ?? 45000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Anthropic gateway HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const body = (await res.json()) as {
      content?: Array<{ text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number; cost_usd?: number };
    };

    const rawText = body.content?.[0]?.text ?? "";
    const validated = params.schema.parse(JSON.parse(this.extractJsonBlock(rawText)));

    const promptTokens = body.usage?.input_tokens ?? 0;
    const completionTokens = body.usage?.output_tokens ?? 0;
    const costUsd = body.usage?.cost_usd ?? (promptTokens * 0.8 + completionTokens * 4.0) / 1_000_000;

    this.db.recordLlmUsage({
      run_id: params.runId,
      stage: params.stage,
      model,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      cost_usd: costUsd,
    });

    return {
      data: validated,
      model,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      cost_usd: costUsd,
    };
  }
}
