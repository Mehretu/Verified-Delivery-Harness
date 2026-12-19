import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../config/env.js";
import { HarnessDB } from "../repositories/harness.db.js";
import { BuilderService } from "../services/builder.service.js";
import { ExaminerService } from "../services/examiner.service.js";
import { LlmService } from "../services/llm.service.js";
import { MoldService } from "../services/mold.service.js";
import { RepoManagerService } from "../services/repo-manager.service.js";
import type { OrderRecord } from "../types/contract.types.js";
import type { ConversationLog } from "../types/world.types.js";

function resolveLatestConversationPath(workdir: string): string {
  const convDir = path.join(workdir, "conversations");
  if (!fs.existsSync(convDir)) {
    throw new Error(`No conversations directory found at ${convDir}`);
  }
  const files = fs
    .readdirSync(convDir)
    .filter((f) => f.endsWith(".json") && !f.startsWith("contract-check"))
    .map((f) => ({
      fullPath: path.join(convDir, f),
      mtimeMs: fs.statSync(path.join(convDir, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (files.length === 0) {
    throw new Error(`No non-contract-check conversation JSON found in ${convDir}`);
  }
  return files[0].fullPath;
}

async function main() {
  const baseConfig = loadConfig();
  const argPath = process.argv[2]
    ? path.resolve(process.cwd(), process.argv[2])
    : resolveLatestConversationPath(baseConfig.workdir);

  if (!fs.existsSync(argPath)) {
    throw new Error(`Conversation file not found: ${argPath}`);
  }

  const conv = JSON.parse(fs.readFileSync(argPath, "utf8")) as ConversationLog;
  const tmpWorkdir = fs.mkdtempSync(path.join(os.tmpdir(), "sim-replay-"));
  fs.cpSync(path.resolve(process.cwd(), "config"), path.join(tmpWorkdir, "config"), {
    recursive: true,
  });

  const config = {
    ...baseConfig,
    workdir: tmpWorkdir,
    dbPath: path.join(tmpWorkdir, "harness.sqlite"),
    gitRemote: "",
    githubToken: "",
    githubOwner: "",
  };

  console.log(`[sim:replay] Replaying conversation: ${argPath}`);
  console.log(`[sim:replay] Client: ${conv.client_name}, QA count: ${conv.qa.length}, Tools: ${conv.tools.length}`);
  console.log(`[sim:replay] Isolated temp workdir: ${tmpWorkdir}\n`);

  const db = new HarnessDB(config.dbPath);
  const llm = new LlmService(config, db);
  const repoManager = new RepoManagerService(config);
  const moldService = new MoldService(config, llm, repoManager);
  const builderService = new BuilderService(config, llm, repoManager);
  const examinerService = new ExaminerService(config, db, llm);

  const now = new Date().toISOString();
  const order: OrderRecord = {
    order_id: conv.order_id,
    run_id: `replay-${conv.run_id.slice(0, 8)}`,
    product_id: `${conv.product_id}-replay`,
    kind: "new_product",
    client_name: conv.client_name,
    request_text: conv.request_text,
    world_json: "{}",
    virtual_now: conv.virtual_now,
    model_gateway_json: null,
    state: "building",
    stage: "mold",
    note: "Local conversation replay",
    release_version: null,
    created_at: now,
    updated_at: now,
  };
  db.upsertOrder(order);

  const issue = repoManager.createIssue({
    productId: order.product_id,
    runId: order.run_id,
    orderId: order.order_id,
    kind: "new_product",
    title: `Replay ${conv.client_name} v1.0.0`,
    description: conv.request_text,
  });

  try {
    const t0 = Date.now();
    const mold = await moldService.generateAndSaveMold({
      order,
      version: "1.0.0",
      issueId: issue.issue_id,
      conversation: conv,
    });
    console.log(`[sim:replay] Mold generated (${mold.rules.length} rules) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

    const tImpl = Date.now();
    const built = await builderService.planAndImplement({
      order,
      version: "1.0.0",
      issueId: issue.issue_id,
      mold,
      tools: conv.tools,
    });
    console.log(`[sim:replay] Plan+Implement finished in ${((Date.now() - tImpl) / 1000).toFixed(1)}s`);

    let commitSha = built.commitSha;
    let gate = await examinerService.examineAndGate({
      order,
      version: "1.0.0",
      issueId: issue.issue_id,
      mold,
      tools: conv.tools,
      workerPath: built.workerPath,
      commitSha,
    });

    const countPassed = (g: typeof gate) => g.case_results.filter((c) => c.passed).length;
    let bestPassedCount = countPassed(gate);
    let bestGate = gate;
    let bestCode = fs.readFileSync(built.workerPath, "utf8");

    for (let attempt = 1; !gate.passed && attempt <= 5; attempt++) {
      if (bestCode && fs.readFileSync(built.workerPath, "utf8") !== bestCode) {
        fs.writeFileSync(built.workerPath, bestCode, "utf8");
      }
      const failures = bestGate.case_results.filter((c) => !c.passed);
      const useCleanRewrite = attempt >= 3;
      console.log(
        `[sim:replay] Gate failed (${bestPassedCount}/${bestGate.case_results.length}), ${useCleanRewrite ? "clean-rewrite" : "repair"} attempt ${attempt}/5: ${failures.map((f) => `${f.case_id}(${f.details})`).join("; ")}`
      );
      commitSha = await builderService.repairWorker({
        order,
        version: "1.0.0",
        issueId: issue.issue_id,
        mold,
        workerPath: built.workerPath,
        failures,
        tools: conv.tools,
        forceCleanRewrite: useCleanRewrite,
      });
      gate = await examinerService.examineAndGate({
        order,
        version: "1.0.0",
        issueId: issue.issue_id,
        mold,
        tools: conv.tools,
        workerPath: built.workerPath,
        commitSha,
      });
      const passedNow = countPassed(gate);
      if (gate.passed || passedNow >= bestPassedCount) {
        bestPassedCount = passedNow;
        bestGate = gate;
        bestCode = fs.readFileSync(built.workerPath, "utf8");
      }
    }
    if (!gate.passed) {
      gate = bestGate;
    }

    const passedCount = gate.case_results.filter((c) => c.passed).length;
    const totalCount = gate.case_results.length;
    const spend = db.getTotalSpendUsd();

    console.log("\n=== REPLAY GATE SUMMARY ===");
    console.log(
      JSON.stringify(
        {
          passed: gate.passed,
          cases_passed: passedCount,
          cases_total: totalCount,
          mutants_caught: gate.mutation_results.filter((m) => m.caught).length,
          total_spend_usd: Number(spend.toFixed(6)),
          duration_sec: Number(((Date.now() - t0) / 1000).toFixed(1)),
          failed_cases: gate.case_results.filter((c) => !c.passed),
          workdir: tmpWorkdir,
        },
        null,
        2
      )
    );

    if (!gate.passed) {
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
