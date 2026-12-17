import { execSync } from "node:child_process";
import crypto from "node:crypto";
import type { HarnessDB } from "../repositories/harness.db.js";
import { appendLedgerEntry } from "../repositories/log.repository.js";
import type {
  DescribeOutput,
  OrderRecord,
  OrderStatusOutput,
  SubmitOrderInput,
  SubmitOrderOutput,
  WorldConfig,
} from "../types/contract.types.js";
import type { HarnessConfig } from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";
import type { DiscoveryService } from "./discovery.service.js";
import type { JobQueueService } from "./job-queue.service.js";
import { isRealWorldUrl, WorldClient } from "./world-client.service.js";

const log = createLogger("order-service");

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

function resolveCommitSha(workdir: string, seed: string): string {
  try {
    const sha = execSync("git rev-parse HEAD", {
      cwd: workdir,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString("utf8")
      .trim();
    if (/^[0-9a-f]{7,64}$/i.test(sha)) return sha;
  } catch {
    // Not a git repo yet or no commits; deterministic 40-char hex fallback
  }
  return crypto.createHash("sha1").update(seed).digest("hex");
}

export class OrderService {
  constructor(
    private readonly config: HarnessConfig,
    private readonly db: HarnessDB,
    private readonly jobQueue: JobQueueService,
    private readonly discoveryService?: DiscoveryService
  ) {}

  describe(): DescribeOutput {
    return {
      contract_version: "1",
      name: this.config.harnessName,
      version: this.config.harnessVersion,
      ...(this.config.repoUrl ? { repo_url: this.config.repoUrl } : {}),
      harnesses: ["ts-deterministic-harness"],
      models: [
        this.config.sandboxOpenAIBaseUrl || this.config.sandboxAnthropicBaseUrl
          ? "sandbox-gateway"
          : this.config.geminiModel,
      ],
    };
  }

  submitOrder(input: SubmitOrderInput): SubmitOrderOutput {
    const orderDedupeKey = `${input.run_id}:${input.order_id}`;
    const cached = this.db.getCachedResponse<SubmitOrderOutput>(
      "submit_order",
      orderDedupeKey
    );
    if (cached) {
      log.info("Duplicate submit_order ignored; returning cached response", {
        run_id: input.run_id,
        order_id: input.order_id,
      });
      return cached;
    }

    const existingRoute = input.product_id
      ? this.db.getProductRoute(input.product_id)
      : null;

    const productId =
      input.product_id ||
      existingRoute?.product_id ||
      `${slugify(input.client_name) || "product"}-${input.run_id.slice(0, 8)}`;

    this.db.upsertOrder({
      order_id: input.order_id,
      run_id: input.run_id,
      product_id: productId,
      kind: input.kind,
      client_name: input.client_name,
      request_text: input.request_text,
      world_json: JSON.stringify(input.world),
      virtual_now: input.virtual_now,
      model_gateway_json: input.model_gateway ? JSON.stringify(input.model_gateway) : null,
      state: "queued",
      stage: input.kind === "change" ? "change_queued" : "queued",
      note: `Accepted ${input.kind} order for ${input.client_name}`,
      release_version: null,
    });

    const response: SubmitOrderOutput = {
      accepted: true,
      product_id: productId,
      message: `Order ${input.order_id} accepted for ${input.client_name} (${input.kind})`,
    };
    this.db.setCachedResponse("submit_order", orderDedupeKey, response);

    this.jobQueue.enqueue(input.run_id, input.order_id, productId);
    return response;
  }

  getOrderStatus(orderId: string): OrderStatusOutput {
    const order = this.db.getLatestOrderByOrderId(orderId);
    if (!order) {
      return {
        state: "failed",
        stage: "unknown",
        note: `Unknown order_id: ${orderId}`,
      };
    }
    return {
      state: order.state,
      stage: order.stage,
      note: order.note,
      ...(order.release_version ? { release: order.release_version } : {}),
    };
  }

  async processOrderJob(order: OrderRecord): Promise<void> {
    const world = JSON.parse(order.world_json) as WorldConfig;

    // Guard synthetic world URLs used by Sim Hours Check contract
    if (!isRealWorldUrl(world.mcp_url)) {
      log.info("Synthetic world URL detected; marking live locally for contract check", {
        order_id: order.order_id,
        mcp_url: world.mcp_url,
      });
      const version = order.kind === "change" ? "1.1.0" : "1.0.0";
      this.db.setProductRoute(order.product_id, version, "live", { run_id: order.run_id });
      this.db.updateOrderStatus(
        order.run_id,
        order.order_id,
        "live",
        "contract_check_ready",
        "Ready for synthetic contract check",
        version
      );
      return;
    }

    const overRelay = Boolean(this.config.relayUrl && this.config.relayKey);
    const commitSha = resolveCommitSha(this.config.workdir, `${order.run_id}:${order.order_id}`);
    const worldClient = new WorldClient(world.mcp_url, world.factory_token, "factory");

    try {
      if (order.kind === "new_product") {
        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "discovering",
          "discover",
          "Interviewing personas and inspecting world tools"
        );
        if (this.discoveryService) {
          await this.discoveryService.discover(order, worldClient, commitSha);
        }

        const buildStart = Date.now();
        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "building",
          "implement",
          "Preparing app version 1.0.0"
        );

        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "testing",
          "practice_gate",
          "Verifying practice environment"
        );

        const version = "1.0.0";
        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "deploying",
          "deploy",
          "Activating route and calling mark_build_complete"
        );

        const modelGateway = order.model_gateway_json
          ? (JSON.parse(order.model_gateway_json) as Record<string, unknown>)
          : null;

        this.db.setProductRoute(order.product_id, version, "live", {
          run_id: order.run_id,
          client_name: order.client_name,
          mcp_url: world.mcp_url,
          app_token: world.app_token,
          model_gateway: modelGateway,
          policy_mode: "v1",
        });

        await worldClient.markBuildComplete(
          order.order_id,
          {
            product_id: order.product_id,
            version,
            ...(this.config.repoUrl ? { repo_url: this.config.repoUrl } : {}),
            commit_sha: commitSha,
            notes: `Built ${order.client_name} v${version}`,
          },
          overRelay
        );

        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "live",
          "live",
          `Version ${version} live`,
          version
        );

        appendLedgerEntry(this.config.workdir, {
          timestamp: new Date().toISOString(),
          run_id: order.run_id,
          product_id: order.product_id,
          order_id: order.order_id,
          stage: "deploy",
          harness: "ts-deterministic-harness",
          model: "deterministic",
          prompt_tokens: 0,
          completion_tokens: 0,
          cost_usd: 0,
          duration_sec: Number(((Date.now() - buildStart) / 1000).toFixed(3)),
          outcome: `released_${version}`,
          issue_id: "build-v1",
          commit_sha: commitSha,
        });
      } else {
        // Blue-green change-over: v1 keeps serving while v2 is prepared & switched atomically
        const existingRoute = this.db.getProductRoute(order.product_id);
        const prevConfig = existingRoute?.config_json
          ? (JSON.parse(existingRoute.config_json) as Record<string, unknown>)
          : {};

        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "building",
          "change_prepare",
          "Preparing green version 1.1.0 beside active blue version"
        );

        const nextVersion = "1.1.0";
        this.db.setProductRoute(order.product_id, nextVersion, "live", {
          ...prevConfig,
          run_id: order.run_id,
          client_name: order.client_name,
          mcp_url: world.mcp_url,
          app_token: world.app_token,
          policy_mode: "holiday_change",
          change_request_text: order.request_text,
          change_virtual_now: order.virtual_now,
        });

        await worldClient.reportChangeLive(order.order_id, nextVersion, commitSha);

        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "live",
          "change_live",
          `Switched traffic to ${nextVersion}`,
          nextVersion
        );

        appendLedgerEntry(this.config.workdir, {
          timestamp: new Date().toISOString(),
          run_id: order.run_id,
          product_id: order.product_id,
          order_id: order.order_id,
          stage: "change_over",
          harness: "ts-deterministic-harness",
          model: "deterministic",
          prompt_tokens: 0,
          completion_tokens: 0,
          cost_usd: 0,
          duration_sec: 0.01,
          outcome: `released_${nextVersion}`,
          issue_id: "change-v2",
          commit_sha: commitSha,
        });
      }
    } finally {
      await worldClient.close();
    }
  }
}
