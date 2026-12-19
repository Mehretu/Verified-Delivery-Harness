import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../config/env.js";
import { HarnessDB } from "../repositories/harness.db.js";
import { BuilderService } from "../services/builder.service.js";
import { DeliveryService } from "../services/delivery.service.js";
import { DiscoveryService } from "../services/discovery.service.js";
import { ExaminerService } from "../services/examiner.service.js";
import { JobQueueService } from "../services/job-queue.service.js";
import { LlmService } from "../services/llm.service.js";
import { MoldService } from "../services/mold.service.js";
import { OrderService } from "../services/order.service.js";
import { RepoManagerService } from "../services/repo-manager.service.js";
import { WorkerManagerService } from "../services/worker-manager.service.js";
import {
  gradeLocalSimRun,
  LOCAL_SCENARIOS,
  startLocalWorldServer,
  type LocalScenarioId,
} from "../sim/local-world.js";

async function waitForOrderLive(orderService: OrderService, orderId: string, timeoutMs = 300_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = orderService.getOrderStatus(orderId);
    if (st.state === "live") return st;
    if (st.state === "failed") {
      throw new Error(`Order ${orderId} failed at stage=${st.stage}: ${st.note}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for order ${orderId} to reach live`);
}

async function main() {
  const arg = (process.argv[2] as LocalScenarioId | undefined) ?? "subscription-kitchen";
  if (!LOCAL_SCENARIOS[arg]) {
    console.error(`Unknown scenario "${arg}". Available: ${Object.keys(LOCAL_SCENARIOS).join(", ")}`);
    process.exit(1);
  }

  process.env.ALLOW_LOCAL_HTTP_WORLD = "true";
  const tmpWorkdir = fs.mkdtempSync(path.join(os.tmpdir(), `sim-local-${arg}-`));
  fs.cpSync(path.resolve(process.cwd(), "config"), path.join(tmpWorkdir, "config"), {
    recursive: true,
  });

  const baseConfig = loadConfig();
  const config = {
    ...baseConfig,
    workdir: tmpWorkdir,
    dbPath: path.join(tmpWorkdir, "data", "harness.db"),
    gitRemote: "",
    githubToken: "",
  };

  const simWorld = await startLocalWorldServer(arg);
  const runId = crypto.randomUUID();
  console.log(`\n[local-sim] Started local Sim Hours World "${arg}" at ${simWorld.mcpUrl}`);
  console.log(`[local-sim] Isolated temp workdir: ${tmpWorkdir}\n`);

  const db = new HarnessDB(config.dbPath);
  const llm = new LlmService(config, db);
  const discoveryService = new DiscoveryService(config, llm);
  const repoManager = new RepoManagerService(config);
  const moldService = new MoldService(config, llm, repoManager);
  const builderService = new BuilderService(config, llm, repoManager);
  const examinerService = new ExaminerService(config, db, llm);
  const workerManager = new WorkerManagerService(config);
  const jobQueue = new JobQueueService(db);
  const orderService = new OrderService(
    config,
    db,
    jobQueue,
    discoveryService,
    repoManager,
    moldService,
    builderService,
    examinerService,
    workerManager
  );
  const deliveryService = new DeliveryService(config, db);

  deliveryService.registerDeliveryHandler(async (input, version) => {
    const route = db.getProductRoute(input.product_id);
    const cfg = route?.config_json
      ? (JSON.parse(route.config_json) as { mcp_url?: string; app_token?: string; model_gateway?: null })
      : {};
    return await workerManager.forwardDeliver({
      productId: input.product_id,
      input,
      runId,
      mcpUrl: cfg.mcp_url ?? simWorld.mcpUrl,
      appToken: cfg.app_token ?? simWorld.appToken,
      modelGateway: cfg.model_gateway ?? null,
    });
  });

  let activeProductId = "";
  deliveryService.registerWebhookHandler(async (event) => {
    if (!activeProductId) return;
    await workerManager.forwardWebhook({
      productId: activeProductId,
      event,
      runId,
      mcpUrl: simWorld.mcpUrl,
      appToken: simWorld.appToken,
    });
  });

  jobQueue.registerProcessor(async (order) => {
    await orderService.processOrderJob(order);
  });
  jobQueue.start();

  try {
    const submitRes = orderService.submitOrder({
      order_id: simWorld.scenario.order_id,
      run_id: runId,
      kind: "new_product",
      client_name: simWorld.scenario.client_name,
      request_text: simWorld.scenario.request_text,
      virtual_now: simWorld.scenario.virtual_now_order,
      world: {
        mcp_url: simWorld.mcpUrl,
        factory_token: simWorld.factoryToken,
        app_token: simWorld.appToken,
      },
    });
    const productId = submitRes.product_id;
    activeProductId = productId;

    await waitForOrderLive(orderService, simWorld.scenario.order_id);
    console.log(`[local-sim] v1.0.0 live for product ${productId}`);

    const recordedDeliveries: Array<{
      request_id: string;
      kind: string;
      result: Awaited<ReturnType<DeliveryService["deliver"]>>;
      postChange?: boolean;
    }> = [];

    for (const d of simWorld.scenario.deliveriesPhase1) {
      if (d.repeatConcurrent) {
        const [r1, r2] = await Promise.all([
          deliveryService.deliver({
            product_id: productId,
            request_id: d.request_id,
            kind: d.kind,
            virtual_now: d.virtual_now,
            payload: d.payload,
          }),
          deliveryService.deliver({
            product_id: productId,
            request_id: d.request_id,
            kind: d.kind,
            virtual_now: d.virtual_now,
            payload: d.payload,
          }),
        ]);
        console.log(`[local-sim] ${d.label}: v${r1.served_by_version} status=${r1.status} (concurrent repeat matched=${r1.summary === r2.summary})`);
        recordedDeliveries.push({ request_id: d.request_id, kind: d.kind, result: r1 });
      } else {
        const res = await deliveryService.deliver({
          product_id: productId,
          request_id: d.request_id,
          kind: d.kind,
          virtual_now: d.virtual_now,
          payload: d.payload,
        });
        console.log(`[local-sim] ${d.label}: v${res.served_by_version} status=${res.status} — ${res.summary}`);
        recordedDeliveries.push({ request_id: d.request_id, kind: d.kind, result: res });
      }
    }

    // Trigger Blue-Green change order
    orderService.submitOrder({
      order_id: simWorld.scenario.change_order_id,
      run_id: runId,
      kind: "change",
      product_id: productId,
      client_name: simWorld.scenario.client_name,
      request_text: simWorld.scenario.change_request_text,
      virtual_now: simWorld.scenario.virtual_now_change,
      world: {
        mcp_url: simWorld.mcpUrl,
        factory_token: simWorld.factoryToken,
        app_token: simWorld.appToken,
      },
    });
    await waitForOrderLive(orderService, simWorld.scenario.change_order_id);
    console.log(`[local-sim] v1.1.0 Blue-Green cutover live!`);

    for (const d of simWorld.scenario.deliveriesPostChange) {
      const res = await deliveryService.deliver({
        product_id: productId,
        request_id: d.request_id,
        kind: d.kind,
        virtual_now: d.virtual_now,
        payload: d.payload,
      });
      console.log(`[local-sim] ${d.label}: v${res.served_by_version} status=${res.status} — ${res.summary}`);
      recordedDeliveries.push({ request_id: d.request_id, kind: d.kind, result: res, postChange: true });

      if (d.triggerApprovalWebhook) {
        const webhookPayload = {
          type: "approval.decided",
          timestamp: d.virtual_now,
          data: { ...d.triggerApprovalWebhook, by: "mateo" },
        };
        await workerManager.forwardWebhook({
          productId,
          event: webhookPayload,
          runId,
          mcpUrl: simWorld.mcpUrl,
          appToken: simWorld.appToken,
        });
        // Duplicate webhook delivery test
        await deliveryService.handleWebhookEvent(webhookPayload, `wh-${d.request_id}`);
        await deliveryService.handleWebhookEvent(webhookPayload, `wh-${d.request_id}`);
      }
    }

    const grade = gradeLocalSimRun(simWorld.scenario, simWorld.state, recordedDeliveries);
    console.log("\n=== LOCAL SIM DEBRIEF ===");
    console.log(JSON.stringify(grade, null, 2));
    console.log(`Artifacts saved at: ${tmpWorkdir}`);
    if (grade.composite < 80) {
      process.exitCode = 1;
    }
  } finally {
    jobQueue.stop();
    workerManager.stopAll();
    db.close();
    await simWorld.close();
  }
}

void main();
