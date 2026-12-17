import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type Request, type Response, Router } from "express";
import type http from "node:http";
import type { FrontDoorController } from "../controllers/frontdoor.controller.js";
import { createFrontDoorMcpServer } from "../mcp/server.js";
import { createWebhookAuthMiddleware } from "../middlewares/webhook-signature.js";
import type { HarnessDB } from "../repositories/harness.db.js";
import type { HarnessConfig } from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("http-routes");

export function createFrontDoorRouter(
  config: HarnessConfig,
  db: HarnessDB,
  controller: FrontDoorController
): Router {
  const router = Router();
  const webhookAuth = createWebhookAuthMiddleware(config.signingSecret);

  router.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, ...controller.describe() });
  });

  const handleMcp = async (req: Request, res: Response) => {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}));

    const webhookIdHeader = req.headers["webhook-id"];
    const webhookId = Array.isArray(webhookIdHeader) ? webhookIdHeader[0] : webhookIdHeader;
    if (webhookId) {
      const cached = db.getCachedResponse<{
        status: number;
        contentType: string;
        body: string;
      }>("http_webhook", webhookId);
      if (cached) {
        log.info("Duplicate HTTP webhook-id returned from cache", { webhook_id: webhookId });
        res.status(cached.status).type(cached.contentType).send(cached.body);
        return;
      }
    }

    let parsedBody: unknown;
    try {
      parsedBody = rawBody.length > 0 ? JSON.parse(rawBody.toString("utf8")) : undefined;
    } catch {
      res.status(400).json({ error: "invalid_json" });
      return;
    }

    const server = createFrontDoorMcpServer(controller);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return (origWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;
    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (chunk !== undefined && chunk !== null && typeof chunk !== "function") {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      if (webhookId && res.statusCode >= 200 && res.statusCode < 300) {
        const ct = String(res.getHeader("content-type") || "application/json");
        db.setCachedResponse("http_webhook", webhookId, {
          status: res.statusCode,
          contentType: ct,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      }
      return (origEnd as (...a: unknown[]) => Response)(chunk, ...rest);
    }) as typeof res.end;

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      log.error("MCP HTTP request error", {
        error: err instanceof Error ? err.message : String(err),
      });
      if (!res.headersSent) {
        res.status(500).json({ error: "internal_error" });
      }
    }
  };

  router.post(
    "/mcp",
    express.raw({ type: "*/*", limit: "2mb" }),
    webhookAuth,
    (req, res) => void handleMcp(req, res)
  );
  router.post(
    "/",
    express.raw({ type: "*/*", limit: "2mb" }),
    webhookAuth,
    (req, res) => void handleMcp(req, res)
  );

  router.post(
    "/webhook",
    express.raw({ type: "*/*", limit: "2mb" }),
    webhookAuth,
    async (req: Request, res: Response) => {
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
      const webhookIdHeader = req.headers["webhook-id"];
      const webhookId = Array.isArray(webhookIdHeader) ? webhookIdHeader[0] : webhookIdHeader;
      try {
        const parsed = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
        const ack = await controller.handleWebhook(parsed, webhookId);
        res.status(200).json(ack);
      } catch {
        res.status(400).json({ error: "invalid_webhook_payload" });
      }
    }
  );

  return router;
}

export async function startHttpServer(
  config: HarnessConfig,
  db: HarnessDB,
  controller: FrontDoorController
): Promise<http.Server> {
  const app = express();
  app.use(createFrontDoorRouter(config, db, controller));

  return await new Promise((resolve) => {
    const server = app.listen(config.port, () => {
      log.info(`HTTP front door listening on port ${config.port}`);
      resolve(server);
    });
  });
}
