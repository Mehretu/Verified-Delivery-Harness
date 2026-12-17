import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { HarnessConfig } from "../src/types/harness.types.js";
import { FrontDoorController } from "../src/controllers/frontdoor.controller.js";
import { verifyStandardWebhookSignature } from "../src/middlewares/webhook-signature.js";
import { HarnessDB } from "../src/repositories/harness.db.js";
import { DeliveryService } from "../src/services/delivery.service.js";
import { JobQueueService } from "../src/services/job-queue.service.js";
import { OrderService } from "../src/services/order.service.js";

function makeTempConfig(): { config: HarnessConfig; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-test-"));
  const config: HarnessConfig = {
    harnessName: "test-harness",
    harnessVersion: "0.1.0",
    repoUrl: "",
    port: 0,
    workdir: dir,
    dbPath: path.join(dir, "harness.db"),
    relayUrl: "",
    relayKey: "",
    signingSecret: "",
    geminiApiKeys: [],
    geminiModel: "gemini-3.5-flash-lite",
    geminiFallbackModels: ["gemini-3.1-flash-lite"],
    examinerModel: "gemini-3-flash-preview",
    gitRemote: "",
    botName: "verified-delivery-bot",
    botEmail: "bot@verified-delivery-harness.local",
    sandboxOpenAIBaseUrl: "",
    sandboxAnthropicBaseUrl: "",
    sandboxModelApiKey: "",
    budgetUsd: null,
  };
  return {
    config,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function signStandardWebhook(secret: string, webhookId: string, tsSec: number, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const sig = crypto
    .createHmac("sha256", key)
    .update(`${webhookId}.${tsSec}.${body}`, "utf8")
    .digest("base64");
  return `v1,${sig}`;
}

describe("FrontDoor clean architecture", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("verifies Standard Webhooks signatures including retries with new timestamps", () => {
    const rawSecret = crypto.randomBytes(32).toString("base64");
    const secret = `whsec_${rawSecret}`;
    const body = JSON.stringify({ hello: "world" });
    const nowMs = 1_700_000_000_000;
    const t1 = 1_700_000_000;
    const t2 = 1_700_000_030;

    const res1 = verifyStandardWebhookSignature({
      rawBody: body,
      headers: {
        "webhook-id": "msg_1",
        "webhook-timestamp": String(t1),
        "webhook-signature": signStandardWebhook(secret, "msg_1", t1, body),
      },
      secret,
      nowMs,
    });
    expect(res1).toEqual({ ok: true, webhookId: "msg_1" });

    const res2 = verifyStandardWebhookSignature({
      rawBody: body,
      headers: {
        "webhook-id": "msg_1",
        "webhook-timestamp": String(t2),
        "webhook-signature": signStandardWebhook(secret, "msg_1", t2, body),
      },
      secret,
      nowMs: nowMs + 30_000,
    });
    expect(res2).toEqual({ ok: true, webhookId: "msg_1" });
  });

  it("rejects stale timestamps > 5 minutes old", () => {
    const secret = `whsec_${crypto.randomBytes(32).toString("base64")}`;
    const body = "{}";
    const oldTs = 1_700_000_000;
    const res = verifyStandardWebhookSignature({
      rawBody: body,
      headers: {
        "webhook-id": "msg_old",
        "webhook-timestamp": String(oldTs),
        "webhook-signature": signStandardWebhook(secret, "msg_old", oldTs, body),
      },
      secret,
      nowMs: (oldTs + 400) * 1000,
    });
    expect(res.ok).toBe(false);
  });

  it("enforces idempotency on submit_order, durable job execution, and deliver", async () => {
    const { config, cleanup } = makeTempConfig();
    cleanups.push(cleanup);
    const db = new HarnessDB(config.dbPath);

    let jobCalls = 0;
    let deliverCalls = 0;

    const jobQueue = new JobQueueService(db);
    const orderService = new OrderService(config, db, jobQueue);
    const deliveryService = new DeliveryService(config, db);

    jobQueue.registerProcessor(async (order) => {
      jobCalls++;
      await orderService.processOrderJob(order);
    });
    jobQueue.start();

    deliveryService.registerDeliveryHandler(async (input, version) => {
      deliverCalls++;
      return {
        request_id: input.request_id,
        status: "handled",
        served_by_version: version,
        summary: `Processed ${deliverCalls}`,
      };
    });

    const controller = new FrontDoorController(orderService, deliveryService);
    expect(controller.describe().contract_version).toBe("1");

    const orderPayload = {
      order_id: "ord-1",
      run_id: "run-1",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Build refund desk",
      world: {
        mcp_url: "synthetic://world",
        factory_token: "ft",
        app_token: "at",
      },
      virtual_now: "2026-12-14T10:00:00Z",
    };

    const firstOrder = controller.submitOrder(orderPayload);
    const repeatOrder = controller.submitOrder(orderPayload);
    expect(repeatOrder).toEqual(firstOrder);

    await new Promise((r) => setTimeout(r, 40));
    expect(jobCalls).toBe(1);
    expect(controller.orderStatus({ order_id: "ord-1" })).toMatchObject({
      state: "live",
      release: "1.0.0",
    });

    const firstDeliver = await controller.deliver({
      product_id: firstOrder.product_id,
      request_id: "req-1",
      kind: "ticket.created",
      virtual_now: "2026-12-14T11:00:00Z",
      payload: { ticket_id: "t-1" },
    });
    const repeatDeliver = await controller.deliver({
      product_id: firstOrder.product_id,
      request_id: "req-1",
      kind: "ticket.created",
      virtual_now: "2026-12-14T11:00:00Z",
      payload: { ticket_id: "t-1" },
    });

    expect(repeatDeliver).toEqual(firstDeliver);
    expect(deliverCalls).toBe(1);

    jobQueue.stop();
    db.close();
  });

  it("dedupes submit_order on (run_id, order_id) and deliver on (product_id, request_id) across runs", async () => {
    const { config, cleanup } = makeTempConfig();
    cleanups.push(cleanup);
    const db = new HarnessDB(config.dbPath);

    let jobCalls = 0;
    let deliverCalls = 0;

    const jobQueue = new JobQueueService(db);
    const orderService = new OrderService(config, db, jobQueue);
    const deliveryService = new DeliveryService(config, db);

    jobQueue.registerProcessor(async (order) => {
      jobCalls++;
      await orderService.processOrderJob(order);
    });
    jobQueue.start();

    deliveryService.registerDeliveryHandler(async (input, version) => {
      deliverCalls++;
      return {
        request_id: input.request_id,
        status: "handled",
        served_by_version: version,
        summary: `Run deliver #${deliverCalls}`,
      };
    });

    const controller = new FrontDoorController(orderService, deliveryService);

    const run1Order = controller.submitOrder({
      order_id: "halden-order-1",
      run_id: "01a27df8-1111-1111-1111-000000000001",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Build refund desk",
      world: { mcp_url: "synthetic://world", factory_token: "ft1", app_token: "at1" },
      virtual_now: "2026-12-14T10:00:00Z",
    });

    // Different run_id with the SAME order_id ("halden-order-1") must start a fresh product/job!
    const run2Order = controller.submitOrder({
      order_id: "halden-order-1",
      run_id: "01a28abc-2222-2222-2222-000000000002",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Build refund desk",
      world: { mcp_url: "synthetic://world", factory_token: "ft2", app_token: "at2" },
      virtual_now: "2026-12-14T10:00:00Z",
    });

    // Repeat of run 2 with same (run_id, order_id) must dedupe
    const run2Repeat = controller.submitOrder({
      order_id: "halden-order-1",
      run_id: "01a28abc-2222-2222-2222-000000000002",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Build refund desk",
      world: { mcp_url: "synthetic://world", factory_token: "ft2", app_token: "at2" },
      virtual_now: "2026-12-14T10:00:00Z",
    });

    expect(run2Order.product_id).not.toBe(run1Order.product_id);
    expect(run2Repeat).toEqual(run2Order);

    await new Promise((r) => setTimeout(r, 50));
    expect(jobCalls).toBe(2);

    // Same request_id across different products should execute independently
    const d1 = await controller.deliver({
      product_id: run1Order.product_id,
      request_id: "TK-101",
      kind: "ticket.created",
      virtual_now: "2026-12-14T11:00:00Z",
      payload: { ticket_id: "TK-101" },
    });
    const d2 = await controller.deliver({
      product_id: run2Order.product_id,
      request_id: "TK-101",
      kind: "ticket.created",
      virtual_now: "2026-12-14T11:00:00Z",
      payload: { ticket_id: "TK-101" },
    });
    const d2Repeat = await controller.deliver({
      product_id: run2Order.product_id,
      request_id: "TK-101",
      kind: "ticket.created",
      virtual_now: "2026-12-14T11:00:00Z",
      payload: { ticket_id: "TK-101" },
    });

    expect(d1.summary).toBe("Run deliver #1");
    expect(d2.summary).toBe("Run deliver #2");
    expect(d2Repeat).toEqual(d2);
    expect(deliverCalls).toBe(2);

    jobQueue.stop();
    db.close();
  });

  it("migrates legacy single-PK orders/order_jobs tables and clears old non-composite submit_order cache", () => {
    const { config, cleanup } = makeTempConfig();
    cleanups.push(cleanup);

    fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
    const legacy = new DatabaseSync(config.dbPath);
    legacy.exec(`
      CREATE TABLE idempotency_cache (scope TEXT NOT NULL, key TEXT NOT NULL, response_json TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (scope, key));
      CREATE TABLE orders (order_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, product_id TEXT NOT NULL, kind TEXT NOT NULL, client_name TEXT NOT NULL, request_text TEXT NOT NULL, world_json TEXT NOT NULL, virtual_now TEXT NOT NULL, model_gateway_json TEXT, state TEXT NOT NULL, stage TEXT NOT NULL, note TEXT NOT NULL, release_version TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE order_jobs (job_id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL UNIQUE, product_id TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO idempotency_cache VALUES ('submit_order', 'halden-order-1', '{"accepted":true,"product_id":"old-prod","message":"old"}', '2026-12-16T08:00:00Z');
      INSERT INTO orders VALUES ('halden-order-1', 'old-run', 'old-prod', 'new_product', 'Halden Trail', 'req', '{}', '2026-12-13T23:00:00Z', NULL, 'live', 'live', 'ok', '1.0.0', '2026-12-16T08:00:00Z', '2026-12-16T08:00:00Z');
      INSERT INTO order_jobs VALUES (1, 'halden-order-1', 'old-prod', 'completed', 1, NULL, '2026-12-16T08:00:00Z', '2026-12-16T08:00:00Z');
    `);
    legacy.close();

    const db = new HarnessDB(config.dbPath);
    expect(db.getCachedResponse("submit_order", "halden-order-1")).toBeNull();
    db.upsertOrder({
      order_id: "halden-order-1",
      run_id: "new-run",
      product_id: "new-prod",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "req",
      world_json: "{}",
      virtual_now: "2026-12-13T23:00:00Z",
      model_gateway_json: null,
      state: "queued",
      stage: "queued",
      note: "new",
      release_version: null,
    });
    expect(db.getOrder("old-run", "halden-order-1")?.product_id).toBe("old-prod");
    expect(db.getOrder("new-run", "halden-order-1")?.product_id).toBe("new-prod");
    expect(db.getLatestOrderByOrderId("halden-order-1")?.run_id).toBe("new-run");
    db.close();
  });

  it("coalesces concurrent duplicate deliver calls into a single handler execution", async () => {
    const { config, cleanup } = makeTempConfig();
    cleanups.push(cleanup);
    const db = new HarnessDB(config.dbPath);

    let deliverCalls = 0;
    const jobQueue = new JobQueueService(db);
    const orderService = new OrderService(config, db, jobQueue);
    const deliveryService = new DeliveryService(config, db);

    deliveryService.registerDeliveryHandler(async (input, version) => {
      deliverCalls++;
      await new Promise((r) => setTimeout(r, 40));
      return {
        request_id: input.request_id,
        status: "handled",
        served_by_version: version,
        summary: `Executed once (#${deliverCalls})`,
      };
    });

    const controller = new FrontDoorController(orderService, deliveryService);
    const [r1, r2] = await Promise.all([
      controller.deliver({
        product_id: "prod-race",
        request_id: "CK-1",
        kind: "ticket.created",
        virtual_now: "2026-12-14T11:00:00Z",
        payload: { ticket_id: "CK-1" },
      }),
      controller.deliver({
        product_id: "prod-race",
        request_id: "CK-1",
        kind: "ticket.created",
        virtual_now: "2026-12-14T11:00:00Z",
        payload: { ticket_id: "CK-1" },
      }),
    ]);

    expect(deliverCalls).toBe(1);
    expect(r1).toEqual(r2);
    db.close();
  });
});
