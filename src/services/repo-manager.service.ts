import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { HarnessIssueRecord, ReleaseRecord } from "../types/factory.types.js";
import type { HarnessConfig } from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("repo-manager");

/**
 * Manages isolated product repositories under `<workdir>/products/<product_id>/repo`,
 * bot-attributed commits (never personal identity), harness-created issues,
 * and pushes to `SIMHOURS_GIT_REMOTE` when configured.
 */
export class RepoManagerService {
  constructor(private readonly config: HarnessConfig) {}

  getProductRepoDir(productId: string): string {
    const safeProd = productId.replace(/[^a-zA-Z0-9._-]/g, "_");
    return path.join(this.config.workdir, "products", safeProd, "repo");
  }

  private git(repoDir: string, args: string[]): string {
    return execFileSync("git", args, {
      cwd: repoDir,
      stdio: ["ignore", "pipe", "pipe"],
    })
      .toString("utf8")
      .trim();
  }

  ensureProductRepo(productId: string): string {
    const repoDir = this.getProductRepoDir(productId);
    fs.mkdirSync(repoDir, { recursive: true });

    if (!fs.existsSync(path.join(repoDir, ".git"))) {
      this.git(repoDir, ["init", "-b", "main"]);
      this.git(repoDir, ["config", "user.name", this.config.botName]);
      this.git(repoDir, ["config", "user.email", this.config.botEmail]);
      fs.writeFileSync(
        path.join(repoDir, ".gitignore"),
        "node_modules/\ndist/\n*.db\n*.db-wal\n*.db-shm\n",
        "utf8"
      );
      if (this.config.gitRemote) {
        this.git(repoDir, ["remote", "add", "origin", this.config.gitRemote]);
      }
      log.info("Initialized product repository under bot identity", {
        product_id: productId,
        repoDir,
        bot: this.config.botName,
      });
    } else {
      // Ensure bot identity and remote stay synced cleanly
      this.git(repoDir, ["config", "user.name", this.config.botName]);
      this.git(repoDir, ["config", "user.email", this.config.botEmail]);
      if (this.config.gitRemote) {
        try {
          const existing = this.git(repoDir, ["remote", "get-url", "origin"]);
          if (existing !== this.config.gitRemote) {
            this.git(repoDir, ["remote", "set-url", "origin", this.config.gitRemote]);
          }
        } catch {
          this.git(repoDir, ["remote", "add", "origin", this.config.gitRemote]);
        }
      }
    }

    return repoDir;
  }

  createIssue(params: {
    productId: string;
    runId: string;
    orderId: string;
    kind: "new_product" | "change";
    title: string;
    description: string;
  }): HarnessIssueRecord {
    const repoDir = this.ensureProductRepo(params.productId);
    const issuesDir = path.join(repoDir, "issues");
    fs.mkdirSync(issuesDir, { recursive: true });

    const existingFiles = fs.readdirSync(issuesDir).filter((f) => f.endsWith(".json"));
    const seq = existingFiles.length + 1;
    const issueId = `ISSUE-${seq}`;

    const record: HarnessIssueRecord = {
      issue_id: issueId,
      run_id: params.runId,
      order_id: params.orderId,
      product_id: params.productId,
      title: params.title,
      kind: params.kind,
      status: "open",
      created_at: new Date().toISOString(),
    };

    fs.writeFileSync(
      path.join(issuesDir, `${issueId}.json`),
      JSON.stringify({ ...record, description: params.description }, null, 2),
      "utf8"
    );
    this.syncIssuesMarkdown(repoDir);
    return record;
  }

  closeIssue(productId: string, issueId: string): void {
    const repoDir = this.getProductRepoDir(productId);
    const issueFile = path.join(repoDir, "issues", `${issueId}.json`);
    if (!fs.existsSync(issueFile)) return;
    const parsed = JSON.parse(fs.readFileSync(issueFile, "utf8")) as HarnessIssueRecord & {
      description?: string;
    };
    parsed.status = "closed";
    parsed.closed_at = new Date().toISOString();
    fs.writeFileSync(issueFile, JSON.stringify(parsed, null, 2), "utf8");
    this.syncIssuesMarkdown(repoDir);
  }

  private syncIssuesMarkdown(repoDir: string): void {
    const issuesDir = path.join(repoDir, "issues");
    if (!fs.existsSync(issuesDir)) return;
    const files = fs.readdirSync(issuesDir).filter((f) => f.endsWith(".json")).sort();
    const lines = [
      "# Harness Issues",
      "",
      "| Issue | Kind | Status | Order | Run | Title |",
      "| :--- | :--- | :--- | :--- | :--- | :--- |",
    ];
    for (const file of files) {
      const rec = JSON.parse(fs.readFileSync(path.join(issuesDir, file), "utf8")) as HarnessIssueRecord;
      lines.push(
        `| ${rec.issue_id} | ${rec.kind} | ${rec.status} | \`${rec.order_id}\` | \`${rec.run_id}\` | ${rec.title} |`
      );
    }
    fs.writeFileSync(path.join(repoDir, "ISSUES.md"), `${lines.join("\n")}\n`, "utf8");
  }

  commitProductChanges(params: {
    productId: string;
    runId: string;
    issueId: string;
    stage: string;
    message: string;
  }): string {
    const repoDir = this.ensureProductRepo(params.productId);
    this.git(repoDir, ["add", "-A"]);

    const status = this.git(repoDir, ["status", "--porcelain"]);
    if (status) {
      const commitMsg = `${params.message} [issue:${params.issueId}] [run:${params.runId}] [stage:${params.stage}]`;
      this.git(repoDir, ["commit", "-m", commitMsg]);
    }

    return this.git(repoDir, ["rev-parse", "HEAD"]);
  }

  pushToRemoteIfConfigured(productId: string, branch = "main"): boolean {
    if (!this.config.gitRemote) return false;
    const repoDir = this.getProductRepoDir(productId);
    const branchRef = `refs/heads/${productId}`;
    try {
      // Push to both dedicated product ref and main so multiple products don't collide on one SIMHOURS_GIT_REMOTE
      this.git(repoDir, ["push", "origin", `HEAD:${branchRef}`]);
      try {
        this.git(repoDir, ["push", "origin", `HEAD:${branch}`]);
      } catch {
        // Non-fast-forward on shared main is safe if product branch ref succeeded
      }
      log.info("Pushed product repository commit to SIMHOURS_GIT_REMOTE", {
        product_id: productId,
        remote: this.config.gitRemote,
      });
      return true;
    } catch (err) {
      log.warn("Failed pushing product commit to git remote", {
        product_id: productId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  recordReleaseManifest(productId: string, release: ReleaseRecord): void {
    const repoDir = this.ensureProductRepo(productId);
    fs.writeFileSync(
      path.join(repoDir, "release.json"),
      JSON.stringify(release, null, 2),
      "utf8"
    );
  }
}
