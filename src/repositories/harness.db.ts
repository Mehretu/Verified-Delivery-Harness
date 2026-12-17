import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  OrderJobRecord,
  OrderRecord,
  OrderState,
  ProductRoute,
} from "../types/contract.types.js";

export class HarnessDB {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS idempotency_cache (
        scope TEXT NOT NULL,
        key TEXT NOT NULL,
        response_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (scope, key)
      );

      CREATE TABLE IF NOT EXISTS orders (
        order_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        client_name TEXT NOT NULL,
        request_text TEXT NOT NULL,
        world_json TEXT NOT NULL,
        virtual_now TEXT NOT NULL,
        model_gateway_json TEXT,
        state TEXT NOT NULL,
        stage TEXT NOT NULL,
        note TEXT NOT NULL,
        release_version TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (run_id, order_id)
      );

      CREATE TABLE IF NOT EXISTS order_jobs (
        job_id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (run_id, order_id)
      );

      CREATE TABLE IF NOT EXISTS product_routes (
        product_id TEXT PRIMARY KEY,
        active_version TEXT NOT NULL,
        status TEXT NOT NULL,
        config_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pending_approvals (
        approval_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (product_id, approval_id)
      );

      CREATE TABLE IF NOT EXISTS llm_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        stage TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        cost_usd REAL NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    this.migrateLegacyTables();
  }

  private migrateLegacyTables(): void {
    const ordersSqlRow = this.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'")
      .get() as { sql?: string } | undefined;

    if (ordersSqlRow?.sql && !ordersSqlRow.sql.includes("PRIMARY KEY (run_id, order_id)")) {
      this.db.exec(`
        BEGIN;
        CREATE TABLE orders_v2 (
          order_id TEXT NOT NULL,
          run_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          client_name TEXT NOT NULL,
          request_text TEXT NOT NULL,
          world_json TEXT NOT NULL,
          virtual_now TEXT NOT NULL,
          model_gateway_json TEXT,
          state TEXT NOT NULL,
          stage TEXT NOT NULL,
          note TEXT NOT NULL,
          release_version TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (run_id, order_id)
        );
        INSERT OR IGNORE INTO orders_v2 (
          order_id, run_id, product_id, kind, client_name, request_text,
          world_json, virtual_now, model_gateway_json, state, stage, note,
          release_version, created_at, updated_at
        )
        SELECT order_id, run_id, product_id, kind, client_name, request_text,
               world_json, virtual_now, model_gateway_json, state, stage, note,
               release_version, created_at, updated_at
        FROM orders;
        DROP TABLE orders;
        ALTER TABLE orders_v2 RENAME TO orders;
        COMMIT;
      `);
    }

    const jobsSqlRow = this.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'order_jobs'")
      .get() as { sql?: string } | undefined;

    if (jobsSqlRow?.sql && !jobsSqlRow.sql.includes("UNIQUE (run_id, order_id)")) {
      this.db.exec(`
        BEGIN;
        CREATE TABLE order_jobs_v2 (
          job_id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id TEXT NOT NULL,
          order_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE (run_id, order_id)
        );
        INSERT OR IGNORE INTO order_jobs_v2 (
          job_id, run_id, order_id, product_id, status, attempts, last_error, created_at, updated_at
        )
        SELECT j.job_id,
               COALESCE((SELECT o.run_id FROM orders o WHERE o.order_id = j.order_id LIMIT 1), 'legacy'),
               j.order_id, j.product_id, j.status, j.attempts, j.last_error, j.created_at, j.updated_at
        FROM order_jobs j;
        DROP TABLE order_jobs;
        ALTER TABLE order_jobs_v2 RENAME TO order_jobs;
        COMMIT;
      `);
    }

    const approvalsSqlRow = this.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'pending_approvals'")
      .get() as { sql?: string } | undefined;

    if (
      approvalsSqlRow?.sql &&
      !approvalsSqlRow.sql.includes("PRIMARY KEY (product_id, approval_id)")
    ) {
      this.db.exec(`
        BEGIN;
        CREATE TABLE pending_approvals_v2 (
          approval_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          run_id TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (product_id, approval_id)
        );
        INSERT OR IGNORE INTO pending_approvals_v2
        SELECT approval_id, product_id, run_id, payload_json, status, created_at, updated_at
        FROM pending_approvals;
        DROP TABLE pending_approvals;
        ALTER TABLE pending_approvals_v2 RENAME TO pending_approvals;
        COMMIT;
      `);
    }

    // Clear legacy non-run-scoped submit_order cache entries (without run_id prefix)
    this.db.exec(
      "DELETE FROM idempotency_cache WHERE scope = 'submit_order' AND instr(key, ':') = 0;"
    );
  }

  getCachedResponse<T>(scope: string, key: string): T | null {
    const stmt = this.db.prepare(
      "SELECT response_json FROM idempotency_cache WHERE scope = ? AND key = ?"
    );
    const row = stmt.get(scope, key) as { response_json: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.response_json) as T;
  }

  setCachedResponse(scope: string, key: string, response: unknown): void {
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO idempotency_cache (scope, key, response_json, created_at)
       VALUES (?, ?, ?, ?)`
    );
    stmt.run(scope, key, JSON.stringify(response), new Date().toISOString());
  }

  upsertOrder(order: Omit<OrderRecord, "created_at" | "updated_at">): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO orders (
        order_id, run_id, product_id, kind, client_name, request_text,
        world_json, virtual_now, model_gateway_json, state, stage, note,
        release_version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id, order_id) DO UPDATE SET
        state = excluded.state,
        stage = excluded.stage,
        note = excluded.note,
        release_version = COALESCE(excluded.release_version, orders.release_version),
        updated_at = excluded.updated_at
    `);
    stmt.run(
      order.order_id,
      order.run_id,
      order.product_id,
      order.kind,
      order.client_name,
      order.request_text,
      order.world_json,
      order.virtual_now,
      order.model_gateway_json,
      order.state,
      order.stage,
      order.note,
      order.release_version,
      now,
      now
    );
  }

  updateOrderStatus(
    runId: string,
    orderId: string,
    state: OrderState,
    stage: string,
    note: string,
    releaseVersion?: string
  ): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      UPDATE orders
      SET state = ?, stage = ?, note = ?,
          release_version = COALESCE(?, release_version),
          updated_at = ?
      WHERE run_id = ? AND order_id = ?
    `);
    stmt.run(state, stage, note, releaseVersion ?? null, now, runId, orderId);
  }

  getOrder(runId: string, orderId: string): OrderRecord | null {
    const stmt = this.db.prepare("SELECT * FROM orders WHERE run_id = ? AND order_id = ?");
    const row = stmt.get(runId, orderId) as OrderRecord | undefined;
    return row ?? null;
  }

  getLatestOrderByOrderId(orderId: string): OrderRecord | null {
    const stmt = this.db.prepare(
      "SELECT * FROM orders WHERE order_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1"
    );
    const row = stmt.get(orderId) as OrderRecord | undefined;
    return row ?? null;
  }

  enqueueOrderJob(runId: string, orderId: string, productId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO order_jobs (run_id, order_id, product_id, status, attempts, last_error, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', 0, NULL, ?, ?)`
      )
      .run(runId, orderId, productId, now, now);
  }

  claimNextOrderJob(): OrderJobRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM order_jobs WHERE status = 'pending' ORDER BY job_id ASC LIMIT 1`
      )
      .get() as OrderJobRecord | undefined;
    if (!row) return null;

    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE order_jobs
         SET status = 'running', attempts = attempts + 1, updated_at = ?
         WHERE job_id = ? AND status = 'pending'`
      )
      .run(now, row.job_id);
    if (res.changes === 0) return null;
    return { ...row, status: "running", attempts: row.attempts + 1, updated_at: now };
  }

  completeOrderJob(jobId: number): void {
    this.db
      .prepare(`UPDATE order_jobs SET status = 'completed', updated_at = ? WHERE job_id = ?`)
      .run(new Date().toISOString(), jobId);
  }

  failOrderJob(jobId: number, errorMessage: string): void {
    this.db
      .prepare(
        `UPDATE order_jobs SET status = 'failed', last_error = ?, updated_at = ? WHERE job_id = ?`
      )
      .run(errorMessage.slice(0, 1000), new Date().toISOString(), jobId);
  }

  resetStuckRunningJobs(): number {
    const res = this.db
      .prepare(
        `UPDATE order_jobs SET status = 'pending', updated_at = ? WHERE status = 'running'`
      )
      .run(new Date().toISOString());
    return Number(res.changes);
  }

  setProductRoute(
    productId: string,
    activeVersion: string,
    status: string,
    config: Record<string, unknown>
  ): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO product_routes (product_id, active_version, status, config_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(product_id) DO UPDATE SET
        active_version = excluded.active_version,
        status = excluded.status,
        config_json = excluded.config_json,
        updated_at = excluded.updated_at
    `);
    stmt.run(productId, activeVersion, status, JSON.stringify(config), now);
  }

  getProductRoute(productId: string): ProductRoute | null {
    const stmt = this.db.prepare("SELECT * FROM product_routes WHERE product_id = ?");
    const row = stmt.get(productId) as ProductRoute | undefined;
    return row ?? null;
  }

  savePendingApproval(
    approvalId: string,
    productId: string,
    runId: string,
    payload: unknown
  ): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO pending_approvals (
        approval_id, product_id, run_id, payload_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `);
    stmt.run(approvalId, productId, runId, JSON.stringify(payload), now, now);
  }

  getPendingApproval(approvalId: string, productId?: string) {
    const row = productId
      ? (this.db
          .prepare(
            "SELECT approval_id, product_id, run_id, payload_json, status FROM pending_approvals WHERE product_id = ? AND approval_id = ? ORDER BY rowid DESC LIMIT 1"
          )
          .get(productId, approvalId) as
          | {
              approval_id: string;
              product_id: string;
              run_id: string;
              payload_json: string;
              status: string;
            }
          | undefined)
      : (this.db
          .prepare(
            "SELECT approval_id, product_id, run_id, payload_json, status FROM pending_approvals WHERE approval_id = ? ORDER BY rowid DESC LIMIT 1"
          )
          .get(approvalId) as
          | {
              approval_id: string;
              product_id: string;
              run_id: string;
              payload_json: string;
              status: string;
            }
          | undefined);
    return row ?? null;
  }

  markApprovalDecided(approvalId: string, status: string, productId?: string): void {
    if (productId) {
      this.db
        .prepare(
          "UPDATE pending_approvals SET status = ?, updated_at = ? WHERE product_id = ? AND approval_id = ?"
        )
        .run(status, new Date().toISOString(), productId, approvalId);
      return;
    }
    this.db
      .prepare("UPDATE pending_approvals SET status = ?, updated_at = ? WHERE approval_id = ?")
      .run(status, new Date().toISOString(), approvalId);
  }

  recordLlmUsage(entry: {
    run_id: string;
    stage: string;
    model: string;
    prompt_tokens: number;
    completion_tokens: number;
    cost_usd: number;
  }): void {
    const stmt = this.db.prepare(`
      INSERT INTO llm_usage (run_id, stage, model, prompt_tokens, completion_tokens, cost_usd, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      entry.run_id,
      entry.stage,
      entry.model,
      entry.prompt_tokens,
      entry.completion_tokens,
      entry.cost_usd,
      new Date().toISOString()
    );
  }

  getTotalSpendUsd(): number {
    const row = this.db
      .prepare("SELECT COALESCE(SUM(cost_usd), 0) AS total FROM llm_usage")
      .get() as { total: number };
    return row.total;
  }

  close(): void {
    this.db.close();
  }
}
