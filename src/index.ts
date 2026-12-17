import { loadConfig } from "./config/env.js";
import { FrontDoorController } from "./controllers/frontdoor.controller.js";
import { HaldenTrailService } from "./products/halden-trail/service.js";
import { HarnessDB } from "./repositories/harness.db.js";
import { startHttpServer } from "./routes/frontdoor.routes.js";
import { DeliveryService } from "./services/delivery.service.js";
import { DiscoveryService } from "./services/discovery.service.js";
import { JobQueueService } from "./services/job-queue.service.js";
import { LlmService } from "./services/llm.service.js";
import { OrderService } from "./services/order.service.js";
import { RelayService } from "./services/relay.service.js";
import { createLogger } from "./utils/logger.js";

const log = createLogger("main");

async function main() {
  const config = loadConfig();
  const db = new HarnessDB(config.dbPath);

  // Services
  const jobQueue = new JobQueueService(db);
  const llmService = new LlmService(config, db);
  const discoveryService = new DiscoveryService(config, llmService);
  const orderService = new OrderService(config, db, jobQueue, discoveryService);
  const deliveryService = new DeliveryService(config, db);
  const haldenTrailService = new HaldenTrailService(db, llmService);

  deliveryService.registerDeliveryHandler(async (input, version) => {
    const route = db.getProductRoute(input.product_id);
    let clientName = "";
    if (route?.config_json) {
      try {
        clientName = String(
          (JSON.parse(route.config_json) as { client_name?: string }).client_name ?? ""
        );
      } catch {
        // ignore parse errors
      }
    }
    if (
      clientName.toLowerCase().includes("halden") ||
      input.product_id.toLowerCase().includes("halden")
    ) {
      return await haldenTrailService.handleDeliver(input, version);
    }

    return {
      request_id: input.request_id,
      status: "handled",
      served_by_version: version,
      summary: `Handled ${input.kind} for ${input.product_id}`,
    };
  });

  deliveryService.registerWebhookHandler(async (event) => {
    await haldenTrailService.handleWebhook(event);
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
