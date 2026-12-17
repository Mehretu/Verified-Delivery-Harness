import type { HarnessDB } from "../repositories/harness.db.js";
import { appendDeliveryLog } from "../repositories/log.repository.js";
import type { DeliverInput, DeliverResult } from "../types/contract.types.js";
import type {
  HarnessConfig,
  OutboundWebhookHandler,
  ProductDeliveryHandler,
} from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("delivery-service");

export class DeliveryService {
  private deliveryHandler: ProductDeliveryHandler | null = null;
  private webhookHandler: OutboundWebhookHandler | null = null;
  private readonly inFlightDeliveries = new Map<string, Promise<DeliverResult>>();
  private readonly inFlightWebhooks = new Map<string, Promise<{ received: boolean }>>();

  constructor(
    private readonly config: HarnessConfig,
    private readonly db: HarnessDB
  ) {}

  registerDeliveryHandler(handler: ProductDeliveryHandler): void {
    this.deliveryHandler = handler;
  }

  registerWebhookHandler(handler: OutboundWebhookHandler): void {
    this.webhookHandler = handler;
  }

  async deliver(input: DeliverInput): Promise<DeliverResult> {
    const deliverDedupeKey = `${input.product_id}:${input.request_id}`;
    const cached = this.db.getCachedResponse<DeliverResult>("deliver", deliverDedupeKey);
    if (cached) {
      log.info("Duplicate deliver ignored; returning cached result", {
        product_id: input.product_id,
        request_id: input.request_id,
        kind: input.kind,
      });
      return cached;
    }

    const existingFlight = this.inFlightDeliveries.get(deliverDedupeKey);
    if (existingFlight) {
      log.info("Concurrent duplicate deliver awaiting in-flight result", {
        product_id: input.product_id,
        request_id: input.request_id,
        kind: input.kind,
      });
      return await existingFlight;
    }

    const promise = this.executeDeliverOnce(input, deliverDedupeKey).finally(() => {
      this.inFlightDeliveries.delete(deliverDedupeKey);
    });
    this.inFlightDeliveries.set(deliverDedupeKey, promise);
    return await promise;
  }

  private async executeDeliverOnce(
    input: DeliverInput,
    deliverDedupeKey: string
  ): Promise<DeliverResult> {
    const startedAt = Date.now();
    const receivedAt = new Date(startedAt).toISOString();

    const route = this.db.getProductRoute(input.product_id);
    const activeVersion = route?.active_version ?? "1.0.0";

    let rawResult: DeliverResult;
    if (this.deliveryHandler) {
      rawResult = await this.deliveryHandler(input, activeVersion);
    } else {
      rawResult = {
        request_id: input.request_id,
        status: "handled",
        served_by_version: activeVersion,
        summary: `Handled ${input.kind} for ${input.product_id}`,
      };
    }

    const result: DeliverResult = {
      request_id: input.request_id,
      status: rawResult.status,
      served_by_version: rawResult.served_by_version,
      summary: (rawResult.summary || "").slice(0, 2000),
    };

    this.db.setCachedResponse("deliver", deliverDedupeKey, result);

    let runId = "unknown";
    if (route?.config_json) {
      try {
        const cfg = JSON.parse(route.config_json) as { run_id?: string };
        if (cfg.run_id) runId = cfg.run_id;
      } catch {
        // ignore parse errors
      }
    }

    const completedAt = Date.now();
    appendDeliveryLog(this.config.workdir, runId, {
      request_id: result.request_id,
      product_id: input.product_id,
      kind: input.kind,
      served_by_version: result.served_by_version,
      status: result.status,
      received_at: receivedAt,
      completed_at: new Date(completedAt).toISOString(),
      duration_ms: completedAt - startedAt,
    });

    log.info("Delivered request", {
      request_id: result.request_id,
      product_id: input.product_id,
      kind: input.kind,
      status: result.status,
      version: result.served_by_version,
      duration_ms: completedAt - startedAt,
    });

    return result;
  }

  async handleWebhookEvent(
    event: Record<string, unknown>,
    webhookId?: string
  ): Promise<{ received: boolean }> {
    if (webhookId) {
      const cached = this.db.getCachedResponse<{ received: boolean }>("webhook", webhookId);
      if (cached) {
        log.info("Duplicate webhook ignored", { webhook_id: webhookId });
        return cached;
      }
      const inFlight = this.inFlightWebhooks.get(webhookId);
      if (inFlight) {
        log.info("Concurrent duplicate webhook awaiting in-flight completion", { webhook_id: webhookId });
        return await inFlight;
      }
    }

    const execPromise = (async () => {
      if (this.webhookHandler) {
        await this.webhookHandler(event);
      }
      const ack = { received: true };
      if (webhookId) {
        this.db.setCachedResponse("webhook", webhookId, ack);
      }
      return ack;
    })().finally(() => {
      if (webhookId) this.inFlightWebhooks.delete(webhookId);
    });

    if (webhookId) {
      this.inFlightWebhooks.set(webhookId, execPromise);
    }
    return await execPromise;
  }
}
