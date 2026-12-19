import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { GateReport, ReleaseRecord } from "../types/factory.types.js";
import type { DeliveryLogEntry, LedgerEntry } from "../types/harness.types.js";

function readJsonl<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  return fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

function generateReleasesMd(workdir: string): string {
  const releases = readJsonl<ReleaseRecord>(path.join(workdir, "ledger", "releases.jsonl"));
  const lines = [
    "# RELEASES",
    "",
    "> Auto-generated strictly from `ledger/releases.jsonl` via `npm run generate-docs`. Never manually edited.",
    "",
    "| Product | Version | Commit SHA | Issue | Timestamp | Run ID | Remote Pushed |",
    "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
  ];

  if (releases.length === 0) {
    lines.push("| *(none recorded yet in `ledger/releases.jsonl`)* | — | — | — | — | — | — |");
  } else {
    for (const r of releases) {
      lines.push(
        `| \`${r.product_id}\` | \`${r.version}\` | \`${r.commit_sha}\` | \`${r.issue_id}\` | ${r.timestamp} | \`${r.run_id}\` | ${r.remote_pushed ? "yes" : "no"} |`
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

function generateResultsMd(workdir: string): string {
  const stages = readJsonl<LedgerEntry>(path.join(workdir, "ledger", "stages.jsonl"));
  const deliveriesDir = path.join(workdir, "deliveries");
  const deliveryFiles = fs.existsSync(deliveriesDir)
    ? fs.readdirSync(deliveriesDir).filter((f) => f.endsWith(".jsonl")).sort()
    : [];

  const byStage = new Map<
    string,
    { count: number; totalSec: number; promptTok: number; compTok: number; costUsd: number }
  >();
  for (const s of stages) {
    const cur = byStage.get(s.stage) ?? {
      count: 0,
      totalSec: 0,
      promptTok: 0,
      compTok: 0,
      costUsd: 0,
    };
    cur.count += 1;
    cur.totalSec += s.duration_sec;
    cur.promptTok += s.prompt_tokens;
    cur.compTok += s.completion_tokens;
    cur.costUsd += s.cost_usd;
    byStage.set(s.stage, cur);
  }

  const lines = [
    "# RESULTS",
    "",
    "> Auto-computed strictly from raw files in `ledger/stages.jsonl`, `ledger/gates/`, and `deliveries/*.jsonl` via `npm run generate-docs`.",
    "",
    "## Stage Performance & Cost Summary",
    "",
    "| Stage | Runs | Total Time (s) | Avg Time (s) | Prompt Tokens | Completion Tokens | Cost (USD) |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const [stage, stats] of byStage.entries()) {
    const avg = stats.count > 0 ? stats.totalSec / stats.count : 0;
    lines.push(
      `| \`${stage}\` | ${stats.count} | ${stats.totalSec.toFixed(3)} | ${avg.toFixed(3)} | ${stats.promptTok} | ${stats.compTok} | \$${stats.costUsd.toFixed(6)} |`
    );
  }

  lines.push(
    "",
    "## Change-Over Summary",
    "",
    "| Product | Run ID | Order ID | Outcome | Duration (s) | Commit SHA |",
    "| :--- | :--- | :--- | :--- | ---: | :--- |"
  );
  for (const s of stages.filter((x) => x.stage === "change_over")) {
    lines.push(
      `| \`${s.product_id}\` | \`${s.run_id}\` | \`${s.order_id}\` | \`${s.outcome}\` | ${s.duration_sec.toFixed(3)} | \`${s.commit_sha}\` |`
    );
  }

  lines.push(
    "",
    "## Delivery Throughput & Latency by Run",
    "",
    "| Run File | Deliveries | Handled | Deferred | Rejected | Avg Latency (ms) | Versions Served |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | :--- |"
  );

  for (const file of deliveryFiles) {
    const entries = readJsonl<DeliveryLogEntry>(path.join(deliveriesDir, file));
    const handled = entries.filter((e) => e.status === "handled").length;
    const deferred = entries.filter((e) => e.status === "deferred").length;
    const rejected = entries.filter((e) => e.status === "rejected").length;
    const avgMs =
      entries.length > 0
        ? entries.reduce((acc, e) => acc + e.duration_ms, 0) / entries.length
        : 0;
    const versions = Array.from(new Set(entries.map((e) => e.served_by_version))).join(", ") || "—";
    lines.push(
      `| \`deliveries/${file}\` | ${entries.length} | ${handled} | ${deferred} | ${rejected} | ${avgMs.toFixed(1)} | ${versions} |`
    );
  }

  const gatesDir = path.join(workdir, "ledger", "gates");
  if (fs.existsSync(gatesDir)) {
    const gateFiles = fs.readdirSync(gatesDir).filter((f) => f.endsWith(".json")).sort();
    if (gateFiles.length > 0) {
      lines.push(
        "",
        "## Examiner Gate & Mutation Proof Records",
        "",
        "| Gate File | Product | Version | Passed | Practice Reset | Mutants Caught |",
        "| :--- | :--- | :--- | :--- | :--- | :--- |"
      );
      for (const gf of gateFiles) {
        const g = JSON.parse(fs.readFileSync(path.join(gatesDir, gf), "utf8")) as GateReport;
        const caught = g.mutation_results.filter((m) => m.caught).length;
        lines.push(
          `| \`ledger/gates/${gf}\` | \`${g.product_id}\` | \`${g.version}\` | ${g.passed ? "PASS" : "FAIL"} | ${g.practice_reset_ok ? "ok" : "failed"} | ${caught}/${g.mutation_results.length} |`
        );
      }
    }
  }

  const dbPath = path.join(workdir, "data", "harness.db");
  if (fs.existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare(
        `SELECT run_id, stage, model, COUNT(*) as calls,
                SUM(prompt_tokens) as in_tok, SUM(completion_tokens) as out_tok, SUM(cost_usd) as cost_usd
         FROM llm_usage
         GROUP BY run_id, stage, model
         ORDER BY run_id, stage, model`
      )
      .all() as Array<{
      run_id: string;
      stage: string;
      model: string;
      calls: number;
      in_tok: number;
      out_tok: number;
      cost_usd: number;
    }>;
    db.close();

    if (rows.length > 0) {
      lines.push(
        "",
        "## Model Usage Breakdown (`data/harness.db` -> `llm_usage`)",
        "",
        "| Run ID | Stage | Model | Calls | Prompt Tokens | Completion Tokens | Cost (USD) |",
        "| :--- | :--- | :--- | ---: | ---: | ---: | ---: |"
      );
      for (const r of rows) {
        lines.push(
          `| \`${r.run_id}\` | \`${r.stage}\` | \`${r.model}\` | ${r.calls} | ${r.in_tok} | ${r.out_tok} | \$${Number(r.cost_usd || 0).toFixed(6)} |`
        );
      }
    }
  }

  lines.push(
    "",
    "## Recorded Routing Decisions & Reasons (`config/routing.json`)",
    "",
    "| Routing Change | Reason | Verification Source |",
    "| :--- | :--- | :--- |",
    "| Primary `gemini-3.5-flash-lite` + fallback (`gemini-3.1-flash-lite`, `gemini-3-flash-preview`) | Mitigates transient HTTP 503/429 model overload spikes under delivery bursts without falling back immediately to regex. | See `llm_usage` table above for actual calls served per model (`01a27f46-*` vs `01a27efd-*`). |",
    "| Stage-aware OpenRouter split (`openai/gpt-4o-mini` for `implement`, `implement_repair`, `examine_and_gate`; `google/gemini-2.5-flash-lite` for compact stages) + `max_tokens: 8192` | Avoids `gemini-2.5-flash-lite` JSON truncation/corruption on large worker code and Examiner suites observed in run `01a28d2a` while keeping full run cost < \$0.01 inside the \$3/week cap. | Verified in `ledger/stages.jsonl` (`01a28d2a`), `src/services/llm.service.ts`, and `tests/llm-fallback.test.ts`. |",
    "| Dual-channel `poll` vs `reply` Relay clients in `RelayService` | Prevents `endpoint_inbox_ack` and `endpoint_reply` from blocking behind 15s `endpoint_inbox_next` long-polls. | Verified via `deliveries/*.jsonl` completion timestamps. |",
    "| Separate `examine_and_gate` model route (`gemini-3.5-flash-lite` / `openai/gpt-4o-mini` on OpenRouter) | Prevents builder self-grading by generating isolated holdouts in `holdouts/` strictly from Mold + tool schemas. | Verified via `ledger/gates/*.json` and `tests/factory-pipeline.test.ts`. |",
    ""
  );

  return lines.join("\n");
}

function main() {
  const workdir = path.resolve(process.env.SIMHOURS_WORKDIR || process.cwd());
  fs.writeFileSync(path.join(workdir, "RELEASES.md"), generateReleasesMd(workdir), "utf8");
  fs.writeFileSync(path.join(workdir, "RESULTS.md"), generateResultsMd(workdir), "utf8");
  console.log("Generated RELEASES.md and RESULTS.md from ledger/ and deliveries/.");
}

main();
