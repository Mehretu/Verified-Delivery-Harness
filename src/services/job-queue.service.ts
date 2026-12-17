import type { HarnessDB } from "../repositories/harness.db.js";
import type { OrderJobRecord, OrderRecord } from "../types/contract.types.js";
import type { JobProcessor } from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("job-queue");

/**
 * Durable SQLite-backed background job queue.
 * Zero external Redis dependency (required for single-container Sandbox runs),
 * while giving persistent status tracking, retry counts, and crash recovery.
 */
export class JobQueueService {
  private running = false;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private processor: JobProcessor | null = null;

  constructor(private readonly db: HarnessDB) {}

  registerProcessor(processor: JobProcessor): void {
    this.processor = processor;
  }

  start(): void {
    const recovered = this.db.resetStuckRunningJobs();
    if (recovered > 0) {
      log.warn("Recovered interrupted jobs back to pending", { recovered });
    }
    this.stopped = false;
    this.wake();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  enqueue(runId: string, orderId: string, productId: string): void {
    this.db.enqueueOrderJob(runId, orderId, productId);
    log.info("Enqueued order job", { run_id: runId, order_id: orderId, product_id: productId });
    this.wake();
  }

  wake(): void {
    if (this.stopped || this.running || !this.processor) return;
    queueMicrotask(() => {
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.stopped || this.running || !this.processor) return;
    this.running = true;

    try {
      while (!this.stopped) {
        const job = this.db.claimNextOrderJob();
        if (!job) break;

        const order = this.db.getOrder(job.run_id, job.order_id);
        if (!order) {
          this.db.failOrderJob(job.job_id, `Order not found: ${job.run_id}:${job.order_id}`);
          continue;
        }

        log.info("Processing order job", {
          job_id: job.job_id,
          run_id: job.run_id,
          order_id: job.order_id,
          kind: order.kind,
          attempt: job.attempts,
        });

        try {
          await this.processor(order, job);
          this.db.completeOrderJob(job.job_id);
          log.info("Completed order job", {
            job_id: job.job_id,
            run_id: job.run_id,
            order_id: job.order_id,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          log.error("Order job failed", {
            job_id: job.job_id,
            run_id: job.run_id,
            order_id: job.order_id,
            error: msg,
          });
          this.db.failOrderJob(job.job_id, msg);
          this.db.updateOrderStatus(
            job.run_id,
            job.order_id,
            "failed",
            "error",
            msg.slice(0, 500)
          );
        }
      }
    } finally {
      this.running = false;
      if (!this.stopped) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.wake();
        }, 2000);
        this.timer.unref();
      }
    }
  }
}
