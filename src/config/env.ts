import dotenv from "dotenv";
import path from "node:path";
import type { HarnessConfig } from "../types/harness.types.js";

// Allow local .env (e.g. comma-separated GEMINI_API_KEY rotation list) to override stale shell exports
dotenv.config({ override: true });

function parseGeminiKeys(): string[] {
  const keys = new Set<string>();
  const raw = process.env.GEMINI_API_KEY ?? "";
  for (const part of raw.split(/[\s,]+/)) {
    const trimmed = part.trim();
    if (trimmed) keys.add(trimmed);
  }
  for (let i = 1; i <= 10; i++) {
    const k = process.env[`GEMINI_API_KEY_${i}`]?.trim();
    if (k) keys.add(k);
  }
  return Array.from(keys);
}

function parseCsvEnv(raw: string | undefined, defaults: string[]): string[] {
  const list = (raw ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? Array.from(new Set(list)) : defaults;
}

export function loadConfig(): HarnessConfig {
  const workdir = path.resolve(process.env.SIMHOURS_WORKDIR || process.cwd());
  const budgetRaw = process.env.SIMHOURS_BUDGET_USD;
  const budgetUsd =
    budgetRaw !== undefined && budgetRaw !== "" && !Number.isNaN(Number(budgetRaw))
      ? Number(budgetRaw)
      : null;

  return {
    harnessName: process.env.HARNESS_NAME || "trp2-verified-delivery-harness",
    harnessVersion: process.env.HARNESS_VERSION || "0.1.0",
    repoUrl: process.env.HARNESS_REPO_URL || "",
    port: Number(process.env.PORT || 8787),
    workdir,
    dbPath: path.join(workdir, "data", "harness.db"),
    relayUrl: (process.env.SIMHOURS_RELAY_URL || process.env.RELAY_URL || "").trim(),
    relayKey: (process.env.SIMHOURS_RELAY_KEY || process.env.RELAY_KEY || "").trim(),
    signingSecret: (process.env.SIMHOURS_SIGNING_SECRET || "").trim(),
    geminiApiKeys: parseGeminiKeys(),
    geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    geminiFallbackModels: parseCsvEnv(process.env.GEMINI_FALLBACK_MODELS, [
      "gemini-3.1-flash-lite",
      "gemini-3-flash-preview",
    ]),
    examinerModel: process.env.EXAMINER_MODEL || "gemini-3-flash-preview",
    gitRemote: (process.env.SIMHOURS_GIT_REMOTE || "").trim(),
    botName: process.env.HARNESS_BOT_NAME || "verified-delivery-bot",
    botEmail: process.env.HARNESS_BOT_EMAIL || "bot@verified-delivery-harness.local",
    githubToken: (process.env.HARNESS_GITHUB_TOKEN || "").trim(),
    githubOwner: (process.env.HARNESS_GITHUB_OWNER || "").trim(),
    githubApiBase: (process.env.HARNESS_GITHUB_API_URL || "https://api.github.com").trim(),
    githubRepoPrivate: process.env.HARNESS_GITHUB_PRIVATE === "true",
    sandboxOpenAIBaseUrl: (process.env.SIMHOURS_MODEL_OPENAI_BASE_URL || "").trim(),
    sandboxAnthropicBaseUrl: (process.env.SIMHOURS_MODEL_ANTHROPIC_BASE_URL || "").trim(),
    sandboxModelApiKey: (process.env.SIMHOURS_MODEL_API_KEY || "").trim(),
    openrouterApiKey: (process.env.OPENROUTER_API_KEY || "").trim(),
    openrouterModel: process.env.OPENROUTER_MODEL || "google/gemini-2.5-flash-lite",
    openrouterFallbackModels: parseCsvEnv(process.env.OPENROUTER_FALLBACK_MODELS, [
      "openai/gpt-4o-mini",
    ]),
    preferFreeGemini: process.env.LLM_PREFER_FREE_GEMINI === "true",
    budgetUsd,
    openrouterUrl: (process.env.OPENROUTER_URL || "https://openrouter.ai/api/v1").trim(),
  };
}
