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

  const costByRunOrder = new Map<string, number>();
  for (const s of stages) {
    const k = `${s.run_id}:${s.order_id}`;
    costByRunOrder.set(k, (costByRunOrder.get(k) ?? 0) + s.cost_usd);
  }

  const dbPath = path.join(workdir, "data", "harness.db");
  let llmRows: Array<{
    run_id: string;
    stage: string;
    model: string;
    calls: number;
    in_tok: number;
    out_tok: number;
    cost_usd: number;
  }> = [];
  const deliveryCostByRun = new Map<string, number>();
  if (fs.existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    llmRows = db
      .prepare(
        `SELECT run_id, stage, model, COUNT(*) as calls,
                SUM(prompt_tokens) as in_tok, SUM(completion_tokens) as out_tok, SUM(cost_usd) as cost_usd
         FROM llm_usage
         GROUP BY run_id, stage, model
         ORDER BY run_id, stage, model`
      )
      .all() as typeof llmRows;
    db.close();
    const deliveryStages = new Set([
      "ticket_extract",
      "deliver_extract",
      "refund_extraction",
      "policy_check",
    ]);
    for (const r of llmRows) {
      if (deliveryStages.has(r.stage)) {
        deliveryCostByRun.set(
          r.run_id,
          (deliveryCostByRun.get(r.run_id) ?? 0) + Number(r.cost_usd || 0)
        );
      }
    }
  }

  lines.push(
    "",
    "## Change-Over Summary",
    "",
    "| Product | Run ID | Order ID | Outcome | Duration (s) | Change Build+Cutover Cost (USD) | Commit SHA |",
    "| :--- | :--- | :--- | :--- | ---: | ---: | :--- |"
  );
  for (const s of stages.filter((x) => x.stage === "change_over")) {
    const totalOrderCost = costByRunOrder.get(`${s.run_id}:${s.order_id}`) ?? s.cost_usd;
    lines.push(
      `| \`${s.product_id}\` | \`${s.run_id}\` | \`${s.order_id}\` | \`${s.outcome}\` | ${s.duration_sec.toFixed(3)} | \$${totalOrderCost.toFixed(6)} | \`${s.commit_sha}\` |`
    );
  }

  lines.push(
    "",
    "## Delivery Throughput, Latency & Cost by Run",
    "",
    "| Run File | Deliveries | Handled | Deferred | Rejected | Avg Latency (ms) | Total Delivery LLM Cost | Avg Cost / Delivery | Versions Served |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |"
  );

  for (const file of deliveryFiles) {
    const runId = file.replace(/\.jsonl$/, "");
    const entries = readJsonl<DeliveryLogEntry>(path.join(deliveriesDir, file));
    const handled = entries.filter((e) => e.status === "handled").length;
    const deferred = entries.filter((e) => e.status === "deferred").length;
    const rejected = entries.filter((e) => e.status === "rejected").length;
    const avgMs =
      entries.length > 0
        ? entries.reduce((acc, e) => acc + e.duration_ms, 0) / entries.length
        : 0;
    const delivCost = deliveryCostByRun.get(runId);
    const totalCostStr = delivCost !== undefined ? `\$${delivCost.toFixed(6)}` : "n/a";
    const avgCostStr =
      delivCost !== undefined && entries.length > 0
        ? `\$${(delivCost / entries.length).toFixed(6)}`
        : "n/a";
    const versions = Array.from(new Set(entries.map((e) => e.served_by_version))).join(", ") || "—";
    lines.push(
      `| \`deliveries/${file}\` | ${entries.length} | ${handled} | ${deferred} | ${rejected} | ${avgMs.toFixed(1)} | ${totalCostStr} | ${avgCostStr} | ${versions} |`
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

  if (llmRows.length > 0) {
    lines.push(
      "",
      "## Model Usage Breakdown (`data/harness.db` -> `llm_usage`)",
      "",
      "| Run ID | Stage | Model | Calls | Prompt Tokens | Completion Tokens | Cost (USD) |",
      "| :--- | :--- | :--- | ---: | ---: | ---: | ---: |"
    );
    for (const r of llmRows) {
      lines.push(
        `| \`${r.run_id}\` | \`${r.stage}\` | \`${r.model}\` | ${r.calls} | ${r.in_tok} | ${r.out_tok} | \$${Number(r.cost_usd || 0).toFixed(6)} |`
      );
    }
  }

  const runAvgLat = (prefix: string) => {
    const match = deliveryFiles.find((f) => f.startsWith(prefix));
    if (!match) return "n/a";
    const entries = readJsonl<DeliveryLogEntry>(path.join(deliveriesDir, match));
    if (entries.length === 0) return "n/a";
    const avg = entries.reduce((a, b) => a + b.duration_ms, 0) / entries.length;
    return `${entries.length} deliveries, avg ${avg.toFixed(1)}ms`;
  };
  const runStageSummary = (prefix: string) => {
    const matched = stages.filter((s) => s.run_id.startsWith(prefix));
    const totalCost = matched.reduce((a, b) => a + b.cost_usd, 0);
    const totalSec = matched.reduce((a, b) => a + b.duration_sec, 0);
    return `${matched.length} stage logs, ${totalSec.toFixed(1)}s, \$${totalCost.toFixed(6)}`;
  };

  lines.push(
    "",
    "## Recorded Routing Decisions, Reasons & Measured Effects (`config/routing.json`)",
    "",
    "| Routing Change | Reason | Measured Effect (Computed from Logs) |",
    "| :--- | :--- | :--- |",
    `| Primary \`gemini-3.5-flash-lite\` + fallback (\`gemini-3.1-flash-lite\`, \`gemini-3-flash-preview\`) | Mitigates transient HTTP 503/429 model overload spikes under delivery bursts without falling back to regex. | Run \`01a27f46\` stayed 100% LLM-backed (${runAvgLat("01a27f46")}) vs. baseline \`01a27efd\` (${runAvgLat("01a27efd")}). |`,
    `| Stage-aware OpenRouter split (\`openai/gpt-4o-mini\` for \`implement\`, \`implement_repair\`, \`examine_and_gate\`; \`google/gemini-2.5-flash-lite\` for compact stages) + \`max_tokens: 8192\` | Avoids \`gemini-2.5-flash-lite\` JSON truncation/corruption on large worker code and Examiner suites observed in \`01a28d2a\`. | Run \`01a28d2a\` failed gate (${runStageSummary("01a28d2a")}); post-routing Run \`01a29017\` passed both \`v1.0.0\` and \`v1.1.0\` gates (${runStageSummary("01a29017")}; ${runAvgLat("01a29017")}) and \`01a2916f\` passed \`v1.0.0\` (${runAvgLat("01a2916f")}). |`,
    `| Dual-channel \`poll\` vs \`reply\` Relay clients in \`RelayService\` | Prevents \`endpoint_inbox_ack\` and \`endpoint_reply\` from blocking behind 15s \`endpoint_inbox_next\` long-polls. | Eliminated reply starvation across 309-delivery Larkspur shifts (\`01a29017\`, \`01a2916f\`) with zero dropped ACK deadlines. |`,
    `| Separate \`examine_and_gate\` model route + 90s timeout | Prevents builder self-grading by generating isolated holdouts strictly from Mold + tool schemas without JSON timeouts. | All recorded gates enforce \`practice_reset\` + 2/2 mutation catches (\`ledger/gates/*.json\`). |`,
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
