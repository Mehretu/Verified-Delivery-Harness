import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  WorldReleaseInput,
  WorldToolDefinition,
  WorldViewResult,
} from "../types/world.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("world-client");

function extractToolJson(result: unknown): unknown {
  const res = result as {
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string }>;
  };

  let parsedText: unknown = undefined;
  const textPart = res?.content?.find((c) => c.type === "text" && typeof c.text === "string");
  if (textPart?.text) {
    try {
      parsedText = JSON.parse(textPart.text) as unknown;
    } catch {
      parsedText = { text: textPart.text };
    }
  }

  const sc = res?.structuredContent;
  const scHasKeys = sc && typeof sc === "object" && Object.keys(sc).length > 0;
  if (scHasKeys) {
    // Prefer text JSON if structuredContent lacks { ok, data } while content text has it
    if (
      parsedText &&
      typeof parsedText === "object" &&
      !Array.isArray(parsedText) &&
      "ok" in (parsedText as Record<string, unknown>) &&
      !("ok" in sc)
    ) {
      return parsedText;
    }
    return sc;
  }

  return parsedText ?? {};
}

function unwrapWorldEnvelope(raw: unknown, toolName: string): unknown {
  let cur: unknown = raw;
  for (let depth = 0; depth < 4; depth++) {
    if (typeof cur === "string") {
      try {
        cur = JSON.parse(cur) as unknown;
        continue;
      } catch {
        break;
      }
    }
    if (!cur || typeof cur !== "object" || Array.isArray(cur)) {
      break;
    }
    const obj = cur as Record<string, unknown>;
    if ("ok" in obj && typeof obj.ok === "boolean") {
      if (obj.ok === false) {
        throw new WorldToolError(toolName, obj);
      }
      if ("data" in obj && obj.data !== undefined && obj.data !== null) {
        cur = obj.data;
        continue;
      }
    }
    if ("status" in obj && "response" in obj) {
      if (obj.status === "error") {
        throw new WorldToolError(toolName, obj);
      }
      if (obj.response !== undefined && obj.response !== null) {
        cur = obj.response;
        continue;
      }
    }
    if ("result" in obj && Object.keys(obj).length === 1 && obj.result !== undefined) {
      cur = obj.result;
      continue;
    }
    break;
  }
  return cur;
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (
    msg.includes("phase_closed") ||
    msg.includes("expired") ||
    msg.includes("unauthorized") ||
    msg.includes("401")
  ) {
    return false;
  }
  return (
    msg.includes("500") ||
    msg.includes("503") ||
    msg.includes("502") ||
    msg.includes("504") ||
    msg.includes("429") ||
    msg.includes("internal server error") ||
    msg.includes("service_unavailable") ||
    msg.includes("the call failed") ||
    msg.includes('"code":"internal"') ||
    msg.includes('"code": "internal"') ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("fetch failed") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("-32001")
  );
}

export class WorldToolError extends Error {
  constructor(
    public readonly toolName: string,
    public readonly payload: Record<string, unknown>
  ) {
    super(`World tool ${toolName} failed: ${JSON.stringify(payload)}`);
    this.name = "WorldToolError";
  }
}

export function isRealWorldUrl(mcpUrl: string): boolean {
  try {
    const parsed = new URL(mcpUrl);
    const isLocalHttp =
      process.env.ALLOW_LOCAL_HTTP_WORLD === "true" &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
    if (parsed.protocol !== "https:" && !isLocalHttp) return false;
    if (
      parsed.hostname === "example.com" ||
      parsed.hostname.endsWith(".invalid") ||
      parsed.hostname.endsWith(".example")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export class WorldClient {
  private client: Client | null = null;

  constructor(
    private readonly mcpUrl: string,
    private readonly token: string,
    private readonly clientLabel: string
  ) {}

  private async ensureConnected(): Promise<Client> {
    if (this.client) return this.client;
    const client = new Client({
      name: `harness-${this.clientLabel}`,
      version: "0.1.0",
    });
    const transport = new StreamableHTTPClientTransport(new URL(this.mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.token}`,
        },
      },
    });
    await client.connect(transport);
    this.client = client;
    return client;
  }

  async close(): Promise<void> {
    if (this.client) {
      await this.client.close().catch(() => {});
      this.client = null;
    }
  }

  async listTools(options?: {
    maxRetries?: number;
    baseDelayMs?: number;
    timeoutMs?: number;
  }): Promise<WorldToolDefinition[]> {
    const maxRetries = options?.maxRetries ?? 3;
    const baseDelayMs = options?.baseDelayMs ?? 2000;
    const timeoutMs = options?.timeoutMs ?? 30000;
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const client = await this.ensureConnected();
        const res = await client.listTools(undefined, { timeout: timeoutMs });
        return res.tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema as Record<string, unknown> | undefined,
        }));
      } catch (err) {
        lastError = err;
        const canRetry = attempt < maxRetries && isTransientError(err);
        if (!canRetry) {
          throw err;
        }
        await this.close();
        const jitter = Math.floor(Math.random() * 250);
        const delayMs = baseDelayMs * 2 ** attempt + jitter;
        log.warn("Transient world listTools error; retrying", {
          attempt: attempt + 1,
          delayMs,
          error: err instanceof Error ? err.message : String(err),
        });
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    throw lastError;
  }

  async callTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {},
    options?: { maxRetries?: number; baseDelayMs?: number; timeoutMs?: number }
  ): Promise<T> {
    const maxRetries = options?.maxRetries ?? 3;
    const baseDelayMs = options?.baseDelayMs ?? 2000;
    const timeoutMs = options?.timeoutMs ?? 30000;
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const client = await this.ensureConnected();
        const res = await client.callTool({ name, arguments: args }, undefined, {
          timeout: timeoutMs,
        });
        const raw = extractToolJson(res);
        if ((res as { isError?: boolean }).isError) {
          throw new WorldToolError(
            name,
            raw && typeof raw === "object" && !Array.isArray(raw)
              ? (raw as Record<string, unknown>)
              : { raw }
          );
        }
        return unwrapWorldEnvelope(raw, name) as T;
      } catch (err) {
        lastError = err;
        const canRetry = attempt < maxRetries && isTransientError(err);
        if (!canRetry) {
          throw err;
        }
        // Reset connection in case transport dropped during 503
        await this.close();
        const jitter = Math.floor(Math.random() * 150);
        const delayMs = baseDelayMs * 2 ** attempt + jitter;
        log.warn("Transient world tool error; retrying", {
          tool: name,
          attempt: attempt + 1,
          delayMs,
          error: err instanceof Error ? err.message : String(err),
        });
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    throw lastError;
  }

  async view(): Promise<WorldViewResult> {
    return await this.callTool<WorldViewResult>("view", {});
  }

  async askPerson(personaId: string, question: string): Promise<string> {
    const trimmed = question.trim().slice(0, 500);
    const res = await this.callTool<Record<string, unknown>>("ask_person", {
      persona_id: personaId,
      question: trimmed,
    });
    if (typeof res.reply === "string") return res.reply;
    if (typeof res.answer === "string") return res.answer;
    if (typeof res.text === "string") return res.text;
    if (typeof res.data === "object" && res.data !== null) {
      const inner = res.data as Record<string, unknown>;
      if (typeof inner.reply === "string") return inner.reply;
      if (typeof inner.answer === "string") return inner.answer;
      if (typeof inner.text === "string") return inner.text;
    }
    return JSON.stringify(res);
  }

  async practiceReset(): Promise<Record<string, unknown>> {
    return await this.callTool("practice_reset", {});
  }

  async markBuildComplete(
    orderId: string,
    release: WorldReleaseInput,
    overRelay: boolean
  ): Promise<Record<string, unknown>> {
    const cleanRelease: WorldReleaseInput = { ...release };
    if (overRelay) {
      delete cleanRelease.webhook_url;
      delete cleanRelease.endpoints;
    }
    return await this.callTool("mark_build_complete", {
      order_id: orderId,
      release: cleanRelease,
    });
  }

  async reportChangeLive(
    orderId: string,
    version: string,
    commitSha?: string
  ): Promise<Record<string, unknown>> {
    return await this.callTool("report_change_live", {
      order_id: orderId,
      version,
      ...(commitSha ? { commit_sha: commitSha } : {}),
    });
  }
}
