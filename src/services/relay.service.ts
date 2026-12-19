import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FrontDoorController } from "../controllers/frontdoor.controller.js";
import type { HarnessDB } from "../repositories/harness.db.js";
import type { HarnessConfig, RelayInboxItem } from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";
import { tr } from "zod/v4/locales";

const log = createLogger("relay-service");

function extractToolJson(result: unknown): Record<string, unknown> {
  const res = result as {
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string }>;
  };
  if (res?.structuredContent && typeof res.structuredContent === "object") {
    return res.structuredContent;
  }
  const textPart = res?.content?.find((c) => c.type === "text" && typeof c.text === "string");
  if (textPart?.text) {
    return JSON.parse(textPart.text) as Record<string, unknown>;
  }
  return {};
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

function extractCallToolAndArgs(item: RelayInboxItem): {
  toolName?: string;
  toolArgs: unknown;
} {
  let toolName =
    item.tool ??
    item.name ??
    item.tool_name ??
    (item.method === "tools/call" ? (item.params?.name as string | undefined) : undefined);

  let rawArgs =
    item.arguments ??
    item.args ??
    item.input ??
    item.payload ??
    item.data ??
    item.body ??
    (item.method === "tools/call" ? item.params?.arguments : item.params);

  rawArgs = parseMaybeJson(rawArgs);

  // If payload/body itself wraps { tool/name, arguments/args/input }
  if (
    rawArgs &&
    typeof rawArgs === "object" &&
    !Array.isArray(rawArgs) &&
    ("arguments" in rawArgs || "args" in rawArgs || "input" in rawArgs)
  ) {
    const wrapped = rawArgs as Record<string, unknown>;
    if (!toolName && typeof wrapped.name === "string") toolName = wrapped.name;
    if (!toolName && typeof wrapped.tool === "string") toolName = wrapped.tool;
    rawArgs = parseMaybeJson(wrapped.arguments ?? wrapped.args ?? wrapped.input ?? rawArgs);
  }

  return {
    toolName,
    toolArgs: rawArgs ?? {},
  };
}

function sanitizeOutput(obj: Record<string, unknown>): Record<string, unknown> {
  const cleanJson = JSON.stringify(obj).replace(/\u0000/g, "");
  if (Buffer.byteLength(cleanJson, "utf8") <= 65000) {
    return JSON.parse(cleanJson) as Record<string, unknown>;
  }
  if (typeof obj.summary === "string") {
    const truncated = { ...obj, summary: obj.summary.slice(0, 500) };
    return JSON.parse(JSON.stringify(truncated).replace(/\u0000/g, "")) as Record<string, unknown>;
  }
  return { truncated: true };
}

export class RelayService {
  private stopped = false;
  private client: Client | null = null;
  private replyClient: Client | null = null;
  private replyConnectPromise: Promise<Client> | null = null;

  constructor(
    private readonly config: HarnessConfig,
    private readonly db: HarnessDB,
    private readonly controller: FrontDoorController
  ) {}

  stop(): void {
    this.stopped = true;
    void this.client?.close().catch(() => {});
    void this.replyClient?.close().catch(() => {});
    this.client = null;
    this.replyClient = null;
  }

  private async openMcpClient(label: string): Promise<Client> {
      if (!this.config.relayUrl || !this.config.relayKey) {
      throw new Error("Missing RELAY_URL or RELAY_KEY");
    }

    // Create a new client for each connection to avoid sharing state between long-poll and reply sessions
    const client = new Client({
      name: `${this.config.harnessName}-${label}`,
      version: this.config.harnessVersion,
    });
    
    // Use a streamable HTTP transport for long-polling and replies
    const transport = new StreamableHTTPClientTransport(new URL(this.config.relayUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.config.relayKey}`,
        },
      },
    });

    await client.connect(transport);
    return client;
 
  }

  private async connect(): Promise<Client> {
    const client = await this.openMcpClient("poll");
    this.client = client;
    // Pre-warm the dedicated reply session so ack/reply never block behind long-polls
    void this.getReplyClient().catch(() => {});
    log.info("Connected to Sim Hours Relay", { relay_url: this.config.relayUrl });
    return client;
  }

  private async getReplyClient(): Promise<Client> {
    if (this.stopped) {
      throw new Error("Relay service stopped");
    }
    if (this.replyClient) 
      return this.replyClient;
    
    if (!this.replyConnectPromise) {
      this.replyConnectPromise = this.openMcpClient("reply")
        .then((c) => {
          this.replyClient = c;
          return c;
        })
        .finally(() => {
          this.replyConnectPromise = null;
        });
    }
    return await this.replyConnectPromise;
  }

  private async resetReplyClient(): Promise<void> {
    const prev = this.replyClient;
    this.replyClient = null;
    if (prev) {
      await prev.close().catch(() => {});
    }
  }

  private async callRelayTool(
    client: Client,
    name: string,
    args: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const res = await client.callTool({ name, arguments: args });
    if ((res as { isError?: boolean }).isError) {
      const msg = extractToolJson(res);
      throw new Error(`Relay tool ${name} error: ${JSON.stringify(msg)}`);
    }
    return extractToolJson(res);
  }

  private async callRelayToolResilient(
    name: string,
    args: Record<string, unknown>,
    maxRetries = 3
  ): Promise<Record<string, unknown>> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const client = await this.getReplyClient();
        return await this.callRelayTool(client, name, args);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
        const permanent =
          msg.includes("expired") || msg.includes("unauthorized") || msg.includes("401");
        const transient =
          !permanent &&
          (msg.includes("not connected") ||
            msg.includes("closed") ||
            msg.includes("fetch failed") ||
            msg.includes("timed out") ||
            msg.includes("timeout") ||
            msg.includes("-32001") ||
            msg.includes("500") ||
            msg.includes("502") ||
            msg.includes("503") ||
            msg.includes("504") ||
            msg.includes("internal server error") ||
            msg.includes("service_unavailable") ||
            msg.includes("the relay failed") ||
            msg.includes('"code":"internal"') ||
            msg.includes("econnreset"));
        if (!transient || attempt >= maxRetries || this.stopped) {
          throw err;
        }
        await this.resetReplyClient();
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  async sendInboundWebhook(params: {
    run_id: string;
    webhook_id: string;
    type: string;
    data: Record<string, unknown>;
    in_reply_to?: string;
  }): Promise<Record<string, unknown>> {
    return await this.callRelayToolResilient("run_webhook_send", params);
  }

  private async dispatchItem(item: RelayInboxItem): Promise<Record<string, unknown>> {
    const kind = item.kind ?? "call";

    if (kind === "health") {
      return this.controller.describe() as unknown as Record<string, unknown>;
    }

    if (kind === "probe") {
      return {
        status: 200,
        body: { ok: true, ...this.controller.describe() },
      };
    }

    if (kind === "webhook") {
      const bodyObj =
        (parseMaybeJson(item.body ?? item.payload ?? item.data) as Record<string, unknown>) ??
        {};
      const event = {
        type: item.type ?? bodyObj.type,
        webhook_id: item.webhook_id ?? item.message_id,
        ...bodyObj,
      };
      await this.controller.handleWebhook(
        event,
        item.webhook_id ?? item.message_id ?? item.id
      );
      return {};
    }

    const { toolName, toolArgs } = extractCallToolAndArgs(item);

    if (!toolName) {
      if (item.method === "tools/list") {
        return {
          tools: [
            { name: "describe" },
            { name: "submit_order" },
            { name: "order_status" },
            { name: "deliver" },
          ],
        };
      }
      throw new Error(`Unsupported relay item without tool name: kind=${kind}`);
    }

    switch (toolName) {
      case "describe":
        return this.controller.describe() as unknown as Record<string, unknown>;
      case "submit_order":
        return this.controller.submitOrder(toolArgs) as unknown as Record<string, unknown>;
      case "order_status":
        return this.controller.orderStatus(toolArgs) as unknown as Record<string, unknown>;
      case "deliver":
        return (await this.controller.deliver(toolArgs)) as unknown as Record<
          string,
          unknown
        >;
      default:
        throw new Error(`Unknown front door tool: ${toolName}`);
    }
  }

  private async processItem(item: RelayInboxItem): Promise<void> {
    const messageId = item.message_id ?? item.id;
    if (!messageId) {
      log.warn("Received relay item without message_id", { keys: Object.keys(item) });
      return;
    }

    log.debug("Received relay item", {
      message_id: messageId,
      kind: item.kind,
      keys: Object.keys(item),
      item,
    });
    log.info("Relay inbox item", {
      message_id: messageId,
      kind: item.kind ?? "?",
      tool: item.tool ?? item.name ?? item.tool_name ?? "",
      lag_ms: typeof item.sent_wall_ms === "number" ? Date.now() - item.sent_wall_ms : undefined,
      keys: Object.keys(item),
    });

    // Fire ack immediately in parallel rather than blocking fast health/describe replies
    const ackPromise = this.callRelayToolResilient("endpoint_inbox_ack", {
      message_id: messageId,
    }).catch((err) => {
      log.warn("endpoint_inbox_ack failed", {
        message_id: messageId,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    const isFastHealth = item.kind === "health" || item.kind === "probe";
    const dedupKey = item.webhook_id ? `wh:${item.webhook_id}` : `msg:${messageId}`;
    const cachedReply = isFastHealth
      ? null
      : this.db.getCachedResponse<{
          output?: Record<string, unknown>;
          error?: { code: string; message: string };
        }>("relay_reply", dedupKey);

    if (cachedReply) {
      await ackPromise;
      await this.callRelayToolResilient("endpoint_reply", {
        message_id: messageId,
        ...cachedReply,
      });
      log.info("Returned cached relay reply", { message_id: messageId, dedupKey });
      return;
    }

    try {
      const output = sanitizeOutput(await this.dispatchItem(item));
      if (!isFastHealth) {
        this.db.setCachedResponse("relay_reply", dedupKey, { output });
      }
      const replyPromise = this.callRelayToolResilient("endpoint_reply", {
        message_id: messageId,
        output,
      });
      const [, replyRes] = await Promise.all([ackPromise, replyPromise]);
      log.info("Replied via relay", {
        message_id: messageId,
        status: replyRes.status ?? "ok",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error("Failed handling relay item", {
        message_id: messageId,
        item,
        error: message,
      });
      await Promise.all([
        ackPromise,
        this.callRelayToolResilient("endpoint_reply", {
          message_id: messageId,
          error: {
            code: "handler_error",
            message: message.slice(0, 500),
          },
        }).catch((replyErr) => {
          log.error("Failed sending error reply via relay", {
            message_id: messageId,
            error: replyErr instanceof Error ? replyErr.message : String(replyErr),
          });
        }),
      ]);
    }
  }

  async runForever(): Promise<void> {
    let backoffMs = 1000;

    while (!this.stopped) {
      let client: Client;
      try {
        client = await this.connect();
        backoffMs = 1000;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log.error("Relay connection failed; retrying", { backoffMs, error: msg });
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 15000);
        continue;
      }

      try {
        while (!this.stopped) {
          const next = await this.callRelayTool(client, "endpoint_inbox_next", {
            wait_s: 15,
          });
          const item = next.item as RelayInboxItem | null | undefined;
          if (!item) {
            continue;
          }
          void this.processItem(item).catch((err) => {
            log.error("Unhandled processItem error", {
              error: err instanceof Error ? err.message : String(err),
            });
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log.warn("Relay poll loop interrupted; reconnecting", { error: msg });
        if (this.client === client) {
          this.client = null;
        }
        await client.close().catch(() => {});
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 15000);
      }
    }
  }
}
