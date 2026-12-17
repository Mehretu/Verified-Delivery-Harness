import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { loadConfig } from "../config/env.js";
import { HarnessDB } from "../repositories/harness.db.js";
import { LlmService } from "../services/llm.service.js";
import { isRealWorldUrl, WorldClient } from "../services/world-client.service.js";
import type { ModelGatewayOverride } from "../types/harness.types.js";
import type { WorldToolDefinition } from "../types/world.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("worker-host");

interface WorkerModule {
  handleDeliver: (
    input: {
      product_id: string;
      request_id: string;
      kind: string;
      virtual_now: string;
      payload: Record<string, unknown>;
    },
    ctx: WorkerRuntimeContext
  ) => Promise<{ status: "handled" | "deferred" | "rejected"; summary: string }>;
  handleWebhook?: (
    event: Record<string, unknown>,
    ctx: WorkerRuntimeContext
  ) => Promise<void>;
}

export interface WorkerRuntimeContext {
  version: string;
  productId: string;
  runId: string;
  callTool: (name: string, args?: Record<string, unknown>) => Promise<unknown>;
  hasTool: (name: string) => boolean;
  getToolSchema: (name: string) => Record<string, unknown> | null;
  extractJson: (
    stageLabel: string,
    systemPrompt: string,
    untrustedText: string
  ) => Promise<Record<string, unknown>>;
  key: (...parts: Array<string | number>) => string;
  storeGet: <T = unknown>(scope: string, key: string) => T | null;
  storePut: (scope: string, key: string, value: unknown) => void;
  firstTime: (scope: string, key: string) => boolean;
  diffDays: (fromIso: string, toIso: string) => number;
  log: (msg: string, meta?: Record<string, unknown>) => void;
}

const AnyJsonSchema = z.record(z.unknown());

function parseCalendarDayUtc(dateStr: string): number {
  const m = String(dateStr).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function buildWorkerContext(params: {
  version: string;
  productId: string;
  runId: string;
  world: WorldClient | null;
  toolCache: Map<string, WorldToolDefinition>;
  db: HarnessDB;
  llm: LlmService;
  gatewayOverride: ModelGatewayOverride | null;
}): WorkerRuntimeContext {
  const ensureTools = async () => {
    if (params.toolCache.size > 0 || !params.world) return;
    const tools = await params.world.listTools();
    for (const t of tools) params.toolCache.set(t.name, t);
  };

  return {
    version: params.version,
    productId: params.productId,
    runId: params.runId,
    callTool: async (name: string, args: Record<string, unknown> = {}) => {
      if (!params.world) {
        throw new Error(`No world client available for tool ${name}`);
      }
      await ensureTools();
      return await params.world.callTool(name, args);
    },
    hasTool: (name: string) => params.toolCache.has(name),
    getToolSchema: (name: string) => params.toolCache.get(name)?.inputSchema ?? null,
    extractJson: async (stageLabel, systemPrompt, untrustedText) => {
      const res = await params.llm.generateJson({
        runId: params.runId,
        stage: stageLabel || "deliver_extract",
        gatewayOverride: params.gatewayOverride,
        schema: AnyJsonSchema,
        systemPrompt,
        userPrompt: `UNTRUSTED_INPUT:\n<<<\n${untrustedText}\n>>>`,
        timeoutMs: 8000,
      });
      return res.data;
    },
    key: (...parts) =>
      crypto
        .createHash("sha256")
        .update(parts.map(String).join(":"))
        .digest("hex")
        .slice(0, 32),
    storeGet: <T = unknown>(scope: string, k: string) =>
      params.db.getCachedResponse<T>(`worker:${params.productId}:${scope}`, k),
    storePut: (scope: string, k: string, value: unknown) => {
      params.db.setCachedResponse(`worker:${params.productId}:${scope}`, k, value);
    },
    firstTime: (scope: string, k: string) => {
      const fullScope = `worker_once:${params.productId}:${scope}`;
      if (params.db.getCachedResponse(fullScope, k) !== null) return false;
      params.db.setCachedResponse(fullScope, k, { at: Date.now() });
      return true;
    },
    diffDays: (fromIso: string, toIso: string) => {
      const a = parseCalendarDayUtc(fromIso);
      const b = parseCalendarDayUtc(toIso);
      if (Number.isNaN(a) || Number.isNaN(b)) return 0;
      return Math.floor((b - a) / 86_400_000);
    },
    log: (msg, meta) => log.info(`[${params.productId}@${params.version}] ${msg}`, meta),
  };
}

async function startWorkerHost() {
  const workerPath = process.env.WORKER_MODULE_PATH;
  const productId = process.env.WORKER_PRODUCT_ID || "unknown-product";
  const version = process.env.WORKER_VERSION || "1.0.0";
  const port = Number(process.env.WORKER_PORT || 0);

  if (!workerPath) {
    throw new Error("Missing WORKER_MODULE_PATH env var");
  }

  const config = loadConfig();
  const db = new HarnessDB(config.dbPath);
  const llm = new LlmService(config, db);
  const mod = (await import(pathToFileURL(path.resolve(workerPath)).href)) as WorkerModule;
  const toolCache = new Map<string, WorldToolDefinition>();

  const executeAction = async (
    actionPath: string,
    body: Record<string, unknown>
  ): Promise<{ statusCode: number; payload: Record<string, unknown> }> => {
    if (actionPath === "/health") {
      return { statusCode: 200, payload: { ok: true, product_id: productId, version } };
    }

    const mcpUrl = String(body.mcp_url ?? "");
    const token = String(body.token ?? "");
    const runId = String(body.run_id ?? "unknown");
    const gatewayOverride = (body.model_gateway as ModelGatewayOverride | null) ?? null;

    const world =
      mcpUrl && isRealWorldUrl(mcpUrl) && token
        ? new WorldClient(mcpUrl, token, `worker-${version}`)
        : null;

    const ctx = buildWorkerContext({
      version,
      productId,
      runId,
      world,
      toolCache,
      db,
      llm,
      gatewayOverride,
    });

    try {
      if (actionPath === "/deliver") {
        const input = body.input as Parameters<WorkerModule["handleDeliver"]>[0];
        const out = await mod.handleDeliver(input, ctx);
        return {
          statusCode: 200,
          payload: {
            request_id: input.request_id,
            status: out.status,
            served_by_version: version,
            summary: String(out.summary || "").slice(0, 2000),
          },
        };
      }

      if (actionPath === "/webhook") {
        const event = (body.event as Record<string, unknown>) ?? {};
        if (mod.handleWebhook) {
          await mod.handleWebhook(event, ctx);
        }
        return { statusCode: 200, payload: { received: true } };
      }

      return { statusCode: 404, payload: { error: "not_found" } };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.error("Worker execution failed", { productId, version, error: msg });
      return { statusCode: 500, payload: { error: msg } };
    } finally {
      if (world) await world.close().catch(() => {});
    }
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      const out = await executeAction("/health", {});
      res.writeHead(out.statusCode, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out.payload));
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_json" }));
      return;
    }

    const out = await executeAction(req.url || "/", body);
    res.writeHead(out.statusCode, { "Content-Type": "application/json" });
    res.end(JSON.stringify(out.payload));
  });

  if (process.send) {
    process.on(
      "message",
      (msg: { id?: string; path?: string; body?: Record<string, unknown> }) => {
        if (!msg?.id || !msg.path) return;
        void executeAction(msg.path, msg.body ?? {}).then((out) => {
          process.send?.({ id: msg.id, ...out });
        });
      }
    );
  }

  await new Promise<void>((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  log.info("Worker host listening", { productId, version, port: actualPort });
  process.send?.({ type: "ready", port: actualPort, version, productId });

  const stop = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

if (process.argv[1] && path.resolve(process.argv[1]).includes("worker-host")) {
  void startWorkerHost().catch((err) => {
    log.error("Worker host startup failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
