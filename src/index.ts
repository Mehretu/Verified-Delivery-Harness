import { loadConfig } from "./config/env.js";
import { FrontDoorController } from "./controllers/frontdoor.controller.js";
import { HaldenTrailService } from "./products/halden-trail/service.js";
import { HarnessDB } from "./repositories/harness.db.js";
import { startHttpServer } from "./routes/frontdoor.routes.js";
import { BuilderService } from "./services/builder.service.js";
import { DeliveryService } from "./services/delivery.service.js";
import { DiscoveryService } from "./services/discovery.service.js";
import { ExaminerService } from "./services/examiner.service.js";
import { JobQueueService } from "./services/job-queue.service.js";
import { LlmService } from "./services/llm.service.js";
import { MoldService } from "./services/mold.service.js";
import { OrderService } from "./services/order.service.js";
import { RelayService } from "./services/relay.service.js";
import { RepoManagerService } from "./services/repo-manager.service.js";
import { WorkerManagerService } from "./services/worker-manager.service.js";
import type { ModelGatewayOverride } from "./types/harness.types.js";
import { createLogger } from "./utils/logger.js";

const log = createLogger("main");

async function main() {
  const config = loadConfig();
  const db = new HarnessDB(config.dbPath);

  // Services
  const jobQueue = new JobQueueService(db);
  const llmService = new LlmService(config, db);
  const discoveryService = new DiscoveryService(config, llmService);
  const repoManager = new RepoManagerService(config);
  const moldService = new MoldService(config, llmService, repoManager);
  const builderService = new BuilderService(config, llmService, repoManager);
  const examinerService = new ExaminerService(config, db, llmService);
  const workerManager = new WorkerManagerService(config);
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
  const haldenTrailService = new HaldenTrailService(db, llmService);

  deliveryService.registerDeliveryHandler(async (input, version) => {
    const route = db.getProductRoute(input.product_id);
    let parsedCfg: {
      run_id?: string;
      client_name?: string;
      mcp_url?: string;
      app_token?: string;
      model_gateway?: ModelGatewayOverride | null;
    } = {};
    if (route?.config_json) {
      try {
        parsedCfg = JSON.parse(route.config_json) as typeof parsedCfg;
      } catch {
        // ignore parse errors
      }
    }
    const clientName = String(parsedCfg.client_name ?? "");
    if (
      clientName.toLowerCase().includes("halden") ||
      input.product_id.toLowerCase().includes("halden")
    ) {
      return await haldenTrailService.handleDeliver(input, version);
    }

    if (workerManager.getActiveEndpoint(input.product_id) && parsedCfg.mcp_url && parsedCfg.app_token) {
      return await workerManager.forwardDeliver({
        productId: input.product_id,
        input,
        runId: parsedCfg.run_id || "unknown",
        mcpUrl: parsedCfg.mcp_url,
        appToken: parsedCfg.app_token,
        modelGateway: parsedCfg.model_gateway ?? null,
      });
    }

    return {
      request_id: input.request_id,
      status: "handled",
      served_by_version: version,
      summary: `Handled ${input.kind} for ${input.product_id}`,
    };
  });

  deliveryService.registerWebhookHandler(async (event) => {
    const activeIds = workerManager.getActiveProductIds();
    const hasActiveHalden = activeIds.some((id) => id.toLowerCase().includes("halden"));
    if (activeIds.length === 0 || hasActiveHalden) {
      await haldenTrailService.handleWebhook(event);
    }
    for (const productId of activeIds) {
      const route = db.getProductRoute(productId);
      if (!route?.config_json) continue;
      try {
        const cfg = JSON.parse(route.config_json) as {
          run_id?: string;
          mcp_url?: string;
          app_token?: string;
          model_gateway?: ModelGatewayOverride | null;
        };
        if (cfg.mcp_url && cfg.app_token) {
          await workerManager.forwardWebhook({
            productId,
            event,
            runId: cfg.run_id || "unknown",
            mcpUrl: cfg.mcp_url,
            appToken: cfg.app_token,
            modelGateway: cfg.model_gateway ?? null,
          });
        }
      } catch {
        // ignore malformed route config
      }
    }
  });

  jobQueue.registerProcessor(async (order) => {
    await orderService.processOrderJob(order);
  });
  jobQueue.start();

  // Controller
  const frontDoorController = new FrontDoorController(orderService, deliveryService);

  // Transports (HTTP for Sandbox/local + Relay for behind-NAT)
  const httpServer = await startHttpServer(config, db, frontDoorController);

  let relayService: RelayService | null = null;
  if (config.relayUrl && config.relayKey) {
    relayService = new RelayService(config, db, frontDoorController);
    void relayService.runForever();
  } else {
    log.info("RELAY_URL or RELAY_KEY not set; running HTTP transport only.");
  }

  const shutdown = () => {
    log.info("Shutting down harness...");
    jobQueue.stop();
    workerManager.stopAll();
    relayService?.stop();
    httpServer.close();
    db.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  log.error("Fatal startup error", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
