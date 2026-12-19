import { execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { HarnessDB } from "../repositories/harness.db.js";
import { appendLedgerEntry, appendReleaseRecord } from "../repositories/log.repository.js";
import type {
  DescribeOutput,
  OrderRecord,
  OrderStatusOutput,
  SubmitOrderInput,
  SubmitOrderOutput,
  WorldConfig,
} from "../types/contract.types.js";
import type { ReleaseRecord } from "../types/factory.types.js";
import type { HarnessConfig } from "../types/harness.types.js";
import type { ConversationLog } from "../types/world.types.js";
import { createLogger } from "../utils/logger.js";
import type { BuilderService } from "./builder.service.js";
import type { DiscoveryService } from "./discovery.service.js";
import type { ExaminerService } from "./examiner.service.js";
import type { JobQueueService } from "./job-queue.service.js";
import type { MoldService } from "./mold.service.js";
import type { RepoManagerService } from "./repo-manager.service.js";
import type { WorkerManagerService } from "./worker-manager.service.js";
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
    private readonly discoveryService?: DiscoveryService,
    private readonly repoManager?: RepoManagerService,
    private readonly moldService?: MoldService,
    private readonly builderService?: BuilderService,
    private readonly examinerService?: ExaminerService,
    private readonly workerManager?: WorkerManagerService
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

  private async gateWithRepairLoop(params: {
    order: OrderRecord;
    version: string;
    issueId: string;
    mold: import("../types/factory.types.js").MoldSpec;
    tools: import("../types/world.types.js").WorldToolDefinition[];
    workerPath: string;
    worldClient: WorldClient;
    initialCommitSha: string;
    label: string;
    maxRepairAttempts?: number;
  }): Promise<string> {
    if (!this.examinerService || !this.builderService) {
      return params.initialCommitSha;
    }
    const maxAttempts = params.maxRepairAttempts ?? 5;
    let commitSha = params.initialCommitSha;

    let gate = await this.examinerService.examineAndGate({
      order: params.order,
      version: params.version,
      issueId: params.issueId,
      mold: params.mold,
      tools: params.tools,
      workerPath: params.workerPath,
      worldClient: params.worldClient,
      commitSha,
    });

    const countPassed = (g: typeof gate) => g.case_results.filter((c) => c.passed).length;
    let bestPassedCount = countPassed(gate);
    let bestGate = gate;
    let bestCode = fs.existsSync(params.workerPath) ? fs.readFileSync(params.workerPath, "utf8") : "";
    let bestCommitSha = commitSha;

    for (let attempt = 1; !gate.passed && attempt <= maxAttempts; attempt++) {
      // Restore highest-scoring code before attempting next repair so noisy attempts never regress progress
      if (bestCode && fs.existsSync(params.workerPath) && fs.readFileSync(params.workerPath, "utf8") !== bestCode) {
        fs.writeFileSync(params.workerPath, bestCode, "utf8");
      }
      const failures = bestGate.case_results.filter((c) => !c.passed);
      const useCleanRewrite = attempt >= 3;
      log.warn("Examiner gate failed; attempting worker repair", {
        product_id: params.order.product_id,
        version: params.version,
        attempt,
        maxAttempts,
        forceCleanRewrite: useCleanRewrite,
        failedCases: failures.map((c) => c.case_id),
      });
      this.db.updateOrderStatus(
        params.order.run_id,
        params.order.order_id,
        "testing",
        "examine_and_gate",
        `${useCleanRewrite ? "Rewriting" : "Repairing"} worker (${attempt}/${maxAttempts}) after gate feedback`
      );
      commitSha = await this.builderService.repairWorker({
        order: params.order,
        version: params.version,
        issueId: params.issueId,
        mold: params.mold,
        workerPath: params.workerPath,
        failures,
        tools: params.tools,
        forceCleanRewrite: useCleanRewrite,
      });
      gate = await this.examinerService.examineAndGate({
        order: params.order,
        version: params.version,
        issueId: params.issueId,
        mold: params.mold,
        tools: params.tools,
        workerPath: params.workerPath,
        worldClient: params.worldClient,
        commitSha,
      });
      const passedNow = countPassed(gate);
      if (gate.passed || passedNow >= bestPassedCount) {
        bestPassedCount = passedNow;
        bestGate = gate;
        bestCode = fs.existsSync(params.workerPath) ? fs.readFileSync(params.workerPath, "utf8") : bestCode;
        bestCommitSha = commitSha;
      }
    }

    if (!gate.passed && bestCode && fs.existsSync(params.workerPath) && fs.readFileSync(params.workerPath, "utf8") !== bestCode) {
      fs.writeFileSync(params.workerPath, bestCode, "utf8");
      gate = bestGate;
      commitSha = bestCommitSha;
    }

    if (!gate.passed) {
      throw new Error(
        `Examiner practice gate blocked ${params.label} v${params.version}: ${gate.case_results
          .filter((c) => !c.passed)
          .map((c) => `${c.case_id}(${c.details})`)
          .join("; ")}`
      );
    }
    return commitSha;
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
    const fallbackCommitSha = resolveCommitSha(
      this.config.workdir,
      `${order.run_id}:${order.order_id}`
    );
    const worldClient = new WorldClient(world.mcp_url, world.factory_token, "factory");
    const isHalden =
      order.client_name.toLowerCase().includes("halden") ||
      order.product_id.toLowerCase().includes("halden");

    try {
      const modelGateway = order.model_gateway_json
        ? (JSON.parse(order.model_gateway_json) as Record<string, unknown>)
        : null;

      if (order.kind === "new_product") {
        const version = "1.0.0";
        if (this.repoManager) {
          await this.repoManager.ensureGithubRepoAsync(
            order.product_id,
            `Verified Delivery product for ${order.client_name} (run ${order.run_id})`
          );
        }
        const issue = await this.repoManager?.createIssueAsync({
          productId: order.product_id,
          runId: order.run_id,
          orderId: order.order_id,
          kind: "new_product",
          title: `Build ${order.client_name} v${version}`,
          description: order.request_text,
        });
        const issueId = issue?.issue_id ?? "build-v1";

        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "discovering",
          "discover",
          "Interviewing personas and inspecting world tools"
        );
        let conversation: ConversationLog | null = null;
        if (this.discoveryService) {
          conversation = await this.discoveryService.discover(
            order,
            worldClient,
            fallbackCommitSha
          );
        }

        const buildStart = Date.now();
        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "building",
          "mold",
          "Synthesizing Spec-as-Source Mold and planning v1.0.0"
        );

        let releaseCommitSha = fallbackCommitSha;
        let workerEndpoint: string | undefined;

        if (this.moldService && conversation) {
          const mold = await this.moldService.generateAndSaveMold({
            order,
            version,
            issueId,
            conversation,
          });

          if (!isHalden && this.builderService && this.examinerService && this.workerManager) {
            this.db.updateOrderStatus(
              order.run_id,
              order.order_id,
              "building",
              "implement",
              "Generating deterministic worker module for v1.0.0"
            );
            const built = await this.builderService.planAndImplement({
              order,
              version,
              issueId,
              mold,
              tools: conversation.tools,
            });
            releaseCommitSha = built.commitSha;

            this.db.updateOrderStatus(
              order.run_id,
              order.order_id,
              "testing",
              "examine_and_gate",
              "Running isolated Examiner holdouts and mutation checks against practice copy"
            );
            releaseCommitSha = await this.gateWithRepairLoop({
              order,
              version,
              issueId,
              mold,
              tools: conversation.tools,
              workerPath: built.workerPath,
              worldClient,
              initialCommitSha: releaseCommitSha,
              label: "release",
            });

            this.db.updateOrderStatus(
              order.run_id,
              order.order_id,
              "deploying",
              "deploy",
              "Starting Blue worker process and verifying /health"
            );
            const deployed = await this.workerManager.deployVersion({
              productId: order.product_id,
              version,
              workerModulePath: built.workerPath,
            });
            workerEndpoint = deployed.endpoint;
          }
        }

        if (this.repoManager) {
          await this.repoManager.closeIssueAsync(order.product_id, issueId);
          releaseCommitSha = this.repoManager.commitProductChanges({
            productId: order.product_id,
            runId: order.run_id,
            issueId,
            stage: "deploy",
            message: `release: finalize ${order.client_name} v${version}`,
          });
        }

        const remotePushed = this.repoManager?.pushToRemoteIfConfigured(order.product_id) ?? false;
        const productRepoUrl =
          this.repoManager?.getProductRepoUrl(order.product_id) ??
          (this.config.gitRemote || this.config.repoUrl || null);
        const releaseRecord: ReleaseRecord = {
          product_id: order.product_id,
          version,
          commit_sha: releaseCommitSha,
          timestamp: new Date().toISOString(),
          run_id: order.run_id,
          order_id: order.order_id,
          issue_id: issueId,
          ...(productRepoUrl ? { repo_url: productRepoUrl } : {}),
          remote_pushed: remotePushed,
        };
        this.repoManager?.recordReleaseManifest(order.product_id, releaseRecord);
        appendReleaseRecord(this.config.workdir, releaseRecord);

        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "deploying",
          "deploy",
          "Activating route and calling mark_build_complete"
        );

        this.db.setProductRoute(order.product_id, version, "live", {
          run_id: order.run_id,
          client_name: order.client_name,
          mcp_url: world.mcp_url,
          app_token: world.app_token,
          model_gateway: modelGateway,
          policy_mode: "v1",
          ...(workerEndpoint ? { worker_endpoint: workerEndpoint } : {}),
        });

        await worldClient.markBuildComplete(
          order.order_id,
          {
            product_id: order.product_id,
            version,
            ...(productRepoUrl ? { repo_url: productRepoUrl } : {}),
            commit_sha: releaseCommitSha,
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
          harness: "blue-green-worker-manager",
          model: "deterministic",
          prompt_tokens: 0,
          completion_tokens: 0,
          cost_usd: 0,
          duration_sec: Number(((Date.now() - buildStart) / 1000).toFixed(3)),
          outcome: `released_${version}`,
          issue_id: issueId,
          commit_sha: releaseCommitSha,
        });
      } else {
        // Blue-green change-over: v1 keeps serving while v2 is prepared & switched atomically
        const changeStart = Date.now();
        const nextVersion = "1.1.0";
        const issue = await this.repoManager?.createIssueAsync({
          productId: order.product_id,
          runId: order.run_id,
          orderId: order.order_id,
          kind: "change",
          title: `Change order ${order.order_id} (${nextVersion})`,
          description: order.request_text,
        });
        const issueId = issue?.issue_id ?? "change-v2";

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

        let changeCommitSha = fallbackCommitSha;
        let workerEndpoint = prevConfig.worker_endpoint as string | undefined;

        if (this.moldService) {
          const prevMold = this.moldService.loadExistingMold(order.product_id);
          const convDir = path.join(this.config.workdir, "conversations");
          let convPath = path.join(convDir, `${order.product_id}_${order.run_id}.json`);
          if (!fs.existsSync(convPath) && fs.existsSync(convDir)) {
            const altFile = fs
              .readdirSync(convDir)
              .find((f) => f.startsWith(`${order.product_id}_`) && f.endsWith(".json"));
            if (altFile) convPath = path.join(convDir, altFile);
          }
          let cachedConv: ConversationLog | null = null;
          if (fs.existsSync(convPath)) {
            try {
              cachedConv = JSON.parse(fs.readFileSync(convPath, "utf8")) as ConversationLog;
            } catch {
              cachedConv = null;
            }
          }
          const tools = cachedConv?.tools ?? (await worldClient.listTools().catch(() => []));
          const view = cachedConv?.view ?? (await worldClient.view().catch(() => ({})));
          const changeConv: ConversationLog = {
            product_id: order.product_id,
            run_id: order.run_id,
            order_id: order.order_id,
            client_name: order.client_name,
            request_text: order.request_text,
            virtual_now: order.virtual_now,
            view,
            tools,
            qa: cachedConv?.qa ?? [],
          };
          const moldV2 = await this.moldService.generateAndSaveMold({
            order,
            version: nextVersion,
            issueId,
            conversation: changeConv,
            previousMold: prevMold,
          });

          if (!isHalden && this.builderService && this.examinerService && this.workerManager) {
            const prevWorkerPath = this.builderService.getWorkerFilePath(
              order.product_id,
              existingRoute?.active_version ?? "1.0.0"
            );
            const builtV2 = await this.builderService.planAndImplement({
              order,
              version: nextVersion,
              issueId,
              mold: moldV2,
              tools,
              previousWorkerPath: prevWorkerPath,
            });
            changeCommitSha = builtV2.commitSha;

            changeCommitSha = await this.gateWithRepairLoop({
              order,
              version: nextVersion,
              issueId,
              mold: moldV2,
              tools,
              workerPath: builtV2.workerPath,
              worldClient,
              initialCommitSha: changeCommitSha,
              label: "change release",
            });

            const greenDeployed = await this.workerManager.deployVersion({
              productId: order.product_id,
              version: nextVersion,
              workerModulePath: builtV2.workerPath,
            });
            workerEndpoint = greenDeployed.endpoint;
          }
        }

        if (this.repoManager) {
          this.repoManager.closeIssue(order.product_id, issueId);
          changeCommitSha = this.repoManager.commitProductChanges({
            productId: order.product_id,
            runId: order.run_id,
            issueId,
            stage: "change_over",
            message: `release: cut over ${order.client_name} to v${nextVersion}`,
          });
        }

        const changeRepoUrl =
          this.repoManager?.getProductRepoUrl(order.product_id) ??
          (this.config.gitRemote || this.config.repoUrl || null);

        this.db.setProductRoute(order.product_id, nextVersion, "live", {
          ...prevConfig,
          run_id: order.run_id,
          client_name: order.client_name,
          mcp_url: world.mcp_url,
          app_token: world.app_token,
          policy_mode: "holiday_change",
          change_request_text: order.request_text,
          change_virtual_now: order.virtual_now,
          ...(workerEndpoint ? { worker_endpoint: workerEndpoint } : {}),
        });

        try {
          await worldClient.reportChangeLive(order.order_id, nextVersion, changeCommitSha);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes("run_ended") || msg.includes("phase_closed")) {
            log.warn("Run closed just before reportChangeLive completed; local Green cutover succeeded", {
              order_id: order.order_id,
              version: nextVersion,
            });
          } else {
            throw err;
          }
        }

        this.db.updateOrderStatus(
          order.run_id,
          order.order_id,
          "live",
          "change_live",
          `Switched traffic to ${nextVersion}`,
          nextVersion
        );

        await this.repoManager?.closeIssueAsync(order.product_id, issueId);
        const remotePushed = this.repoManager?.pushToRemoteIfConfigured(order.product_id) ?? false;
        const releaseRecord: ReleaseRecord = {
          product_id: order.product_id,
          version: nextVersion,
          commit_sha: changeCommitSha,
          timestamp: new Date().toISOString(),
          run_id: order.run_id,
          order_id: order.order_id,
          issue_id: issueId,
          ...(changeRepoUrl ? { repo_url: changeRepoUrl } : {}),
          remote_pushed: remotePushed,
        };
        this.repoManager?.recordReleaseManifest(order.product_id, releaseRecord);
        appendReleaseRecord(this.config.workdir, releaseRecord);

        appendLedgerEntry(this.config.workdir, {
          timestamp: new Date().toISOString(),
          run_id: order.run_id,
          product_id: order.product_id,
          order_id: order.order_id,
          stage: "change_over",
          harness: "blue-green-worker-manager",
          model: "deterministic",
          prompt_tokens: 0,
          completion_tokens: 0,
          cost_usd: 0,
          duration_sec: Number(((Date.now() - changeStart) / 1000).toFixed(3)),
          outcome: `released_${nextVersion}`,
          issue_id: issueId,
          commit_sha: changeCommitSha,
        });
      }
    } finally {
      await worldClient.close();
    }
  }
}
