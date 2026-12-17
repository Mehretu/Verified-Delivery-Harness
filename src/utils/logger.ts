import type { LogLevel } from "../types/harness.types.js";

const REDACT_KEYS = new Set([
  "factory_token",
  "app_token",
  "webhook_secret",
  "inbound_secret",
  "api_key",
  "authorization",
  "relay_key",
  "signing_secret",
]);

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((v) => redactValue(v, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACT_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

const LEVEL_ORDER: Record<LogLevel, number> = {
  DEBUG: 10,
  INFO: 20,
  WARN: 30,
  ERROR: 40,
};

function getConfiguredLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL || "INFO").toUpperCase();
  if (raw === "DEBUG" || raw === "INFO" || raw === "WARN" || raw === "ERROR") {
    return raw;
  }
  return "INFO";
}

function log(level: LogLevel, scope: string, message: string, meta?: unknown): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[getConfiguredLevel()]) return;
  const ts = new Date().toISOString();
  const prefix = `${ts} [${level}] [${scope}] ${message}`;
  if (meta !== undefined) {
    const safeMeta = redactValue(meta);
    const line = `${prefix} ${JSON.stringify(safeMeta)}`;
    if (level === "ERROR") console.error(line);
    else if (level === "WARN") console.warn(line);
    else console.log(line);
  } else {
    if (level === "ERROR") console.error(prefix);
    else if (level === "WARN") console.warn(prefix);
    else console.log(prefix);
  }
}

export function createLogger(scope: string) {
  return {
    debug: (message: string, meta?: unknown) => log("DEBUG", scope, message, meta),
    info: (message: string, meta?: unknown) => log("INFO", scope, message, meta),
    warn: (message: string, meta?: unknown) => log("WARN", scope, message, meta),
    error: (message: string, meta?: unknown) => log("ERROR", scope, message, meta),
  };
}
