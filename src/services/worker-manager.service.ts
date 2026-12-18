import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DeliverInput, DeliverResult } from "../types/contract.types.js";
import type { HarnessConfig, ModelGatewayOverride } from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("worker-manager");

interface RunningWorker {
  productId: string;
  version: string;
  port: number;
  endpoint: string;
  useIpc: boolean;
  inFlight: number;
  process: ChildProcess;
  pendingIpc: Map<
    string,
    { resolve: (res: { statusCode: number; payload: Record<string, unknown> }) => void; reject: (err: Error) => void }
  >;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function probeHttpHealth(url: string): Promise<"ok" | "eperm" | "down"> {
  return await new Promise((resolve) => {
    const req = http.get(`${url}/health`, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200 ? "ok" : "down");
    });
    req.on("error", (err: NodeJS.ErrnoException) => {
      resolve(err.code === "EPERM" || err.code === "EACCES" ? "eperm" : "down");
    });
    req.on("timeout", () => {
      req.destroy();
      resolve("down");
    });
  });
}

/**
 * Manages isolated Blue/Green child worker processes for generated products.
 * Verifies HTTP `/health` (with automatic Node IPC fallback in socket-restricted sandboxes),
 * swaps active version pointers atomically, and drains superseded workers cleanly.
 */
export class WorkerManagerService {
  private readonly activeWorkers = new Map<string, RunningWorker>();

  constructor(private readonly config: HarnessConfig) {}

  getActiveEndpoint(productId: string): { version: string; endpoint: string } | null {
    const active = this.activeWorkers.get(productId);
    if (!active) return null;
    return { version: active.version, endpoint: active.endpoint };
  }

  getActiveProductIds(): string[] {
    return Array.from(this.activeWorkers.keys());
  }

  async deployVersion(params: {
    productId: string;
    version: string;
    workerModulePath: string;
  }): Promise<{ version: string; endpoint: string }> {
    const port = await getFreePort();
    const { command, args } = this.resolveWorkerCommand();

    const pendingIpc = new Map<
      string,
      { resolve: (res: { statusCode: number; payload: Record<string, unknown> }) => void; reject: (err: Error) => void }
    >();

    const child = spawn(command, args, {
      cwd: this.config.workdir,
      env: {
        ...process.env,
        SIMHOURS_WORKDIR: this.config.workdir,
        WORKER_MODULE_PATH: params.workerModulePath,
        WORKER_PRODUCT_ID: params.productId,
        WORKER_VERSION: params.version,
        WORKER_PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });

    let ipcReady = false;
    let readyResolve: (() => void) | null = null;
    const readyPromise = new Promise<void>((resolve) => {
      readyResolve = resolve;
    });

    child.on(
      "message",
      (msg: { type?: string; id?: string; statusCode?: number; payload?: Record<string, unknown> }) => {
        if (msg?.type === "ready") {
          ipcReady = true;
          readyResolve?.();
          return;
        }
        if (msg?.id) {
          const waiter = pendingIpc.get(msg.id);
          if (waiter) {
            pendingIpc.delete(msg.id);
            waiter.resolve({
              statusCode: msg.statusCode ?? 200,
              payload: msg.payload ?? {},
            });
          }
        }
      }
    );

    child.stderr?.on("data", (chunk) => {
      const text = chunk.toString("utf8").trim();
      if (text) log.warn(`worker stderr (${params.productId}@${params.version})`, { text: text.slice(0, 300) });
    });
    child.stdout?.resume();

    const endpoint = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 15000;
    let healthy = false;
    let useIpc = false;

    while (Date.now() < deadline) {
      if (!ipcReady) {
        await Promise.race([readyPromise, new Promise((r) => setTimeout(r, 150))]);
      }
      const probe = await probeHttpHealth(endpoint);
      if (probe === "ok") {
        healthy = true;
        useIpc = false;
        break;
      }
      if (probe === "eperm" && ipcReady) {
        // Fallback inside socket-restricted macOS/sandbox test environments
        const ipcCheck = await this.sendIpc(child, pendingIpc, "/health", {}, 3000);
        if (ipcCheck.statusCode === 200) {
          healthy = true;
          useIpc = true;
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    if (!healthy) {
      child.kill("SIGTERM");
      throw new Error(`Worker ${params.productId}@${params.version} failed /health check on ${endpoint}`);
    }

    const nextWorker: RunningWorker = {
      productId: params.productId,
      version: params.version,
      port,
      endpoint,
      useIpc,
      inFlight: 0,
      process: child,
      pendingIpc,
    };

    const previous = this.activeWorkers.get(params.productId);
    this.activeWorkers.set(params.productId, nextWorker);
    log.info("Activated worker version cleanly", {
      product_id: params.productId,
      version: params.version,
      endpoint,
      transport: useIpc ? "ipc" : "http",
      replacedVersion: previous?.version ?? null,
    });

    if (previous) {
      void this.drainAndStop(previous);
    }

    return { version: params.version, endpoint };
  }

  private sendIpc(
    child: ChildProcess,
    pending: RunningWorker["pendingIpc"],
    actionPath: string,
    body: Record<string, unknown>,
    timeoutMs: number
  ): Promise<{ statusCode: number; payload: Record<string, unknown> }> {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Worker IPC ${actionPath} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      child.send({ id, path: actionPath, body });
    });
  }

  private resolveWorkerCommand(): { command: string; args: string[] } {
    const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
    const distCandidates = [
      path.resolve(process.cwd(), "dist", "runtime", "worker-host.js"),
      path.join(appRoot, "dist", "runtime", "worker-host.js"),
    ];
    for (const candidate of distCandidates) {
      if (fs.existsSync(candidate)) {
        return { command: process.execPath, args: [candidate] };
      }
    }
    const srcHost = path.join(appRoot, "src", "runtime", "worker-host.ts");
    const tsxBin = path.join(appRoot, "node_modules", ".bin", "tsx");
    return { command: tsxBin, args: [srcHost] };
  }

  private async drainAndStop(worker: RunningWorker): Promise<void> {
    const deadline = Date.now() + 10000;
    while (worker.inFlight > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    worker.process.kill("SIGTERM");
    log.info("Drained and stopped superseded worker", {
      product_id: worker.productId,
      version: worker.version,
    });
  }

  async forwardDeliver(params: {
    productId: string;
    input: DeliverInput;
    runId: string;
    mcpUrl: string;
    appToken: string;
    modelGateway?: ModelGatewayOverride | null;
  }): Promise<DeliverResult> {
    const worker = this.activeWorkers.get(params.productId);
    if (!worker) {
      throw new Error(`No active worker running for ${params.productId}`);
    }
    const body = {
      input: params.input,
      run_id: params.runId,
      mcp_url: params.mcpUrl,
      token: params.appToken,
      model_gateway: params.modelGateway ?? null,
    };

    worker.inFlight++;
    try {
      if (worker.useIpc) {
        const res = await this.sendIpc(worker.process, worker.pendingIpc, "/deliver", body, 50000);
        if (res.statusCode >= 400) {
          throw new Error(`Worker IPC HTTP ${res.statusCode}: ${JSON.stringify(res.payload)}`);
        }
        return res.payload as unknown as DeliverResult;
      }

      const res = await fetch(`${worker.endpoint}/deliver`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(50000),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(`Worker HTTP ${res.status}: ${txt.slice(0, 300)}`);
      }
      return (await res.json()) as DeliverResult;
    } finally {
      worker.inFlight = Math.max(0, worker.inFlight - 1);
    }
  }

  async forwardWebhook(params: {
    productId: string;
    event: Record<string, unknown>;
    runId: string;
    mcpUrl: string;
    appToken: string;
    modelGateway?: ModelGatewayOverride | null;
  }): Promise<void> {
    const worker = this.activeWorkers.get(params.productId);
    if (!worker) return;
    const body = {
      event: params.event,
      run_id: params.runId,
      mcp_url: params.mcpUrl,
      token: params.appToken,
      model_gateway: params.modelGateway ?? null,
    };
    worker.inFlight++;
    try {
      if (worker.useIpc) {
        await this.sendIpc(worker.process, worker.pendingIpc, "/webhook", body, 30000);
        return;
      }
      await fetch(`${worker.endpoint}/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } finally {
      worker.inFlight = Math.max(0, worker.inFlight - 1);
    }
  }

  stopAll(): void {
    for (const worker of this.activeWorkers.values()) {
      worker.process.kill("SIGTERM");
    }
    this.activeWorkers.clear();
  }
}
