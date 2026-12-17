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
    if (fenceMatch) return fenceMatch[1].trim();
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return trimmed.slice(firstBrace, lastBrace + 1);
    }
    return trimmed;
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
    }
  ): Promise<LlmJsonResult<T>> {
    const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: params.systemPrompt },
          { role: "user", content: params.userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(params.timeoutMs ?? 45000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`OpenAI gateway HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost_usd?: number };
    };

    const rawText = body.choices?.[0]?.message?.content ?? "";
    const validated = params.schema.parse(JSON.parse(this.extractJsonBlock(rawText)));

    const promptTokens = body.usage?.prompt_tokens ?? 0;
    const completionTokens = body.usage?.completion_tokens ?? 0;
    const costUsd = body.usage?.cost_usd ?? (promptTokens * 0.15 + completionTokens * 0.6) / 1_000_000;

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
