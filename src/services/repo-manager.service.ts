import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { HarnessIssueRecord, ReleaseRecord } from "../types/factory.types.js";
import type { HarnessConfig } from "../types/harness.types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("repo-manager");

interface SavedGithubMeta {
  owner: string;
  name: string;
  html_url: string;
  clone_url: string;
}

function stripUrlCredentials(rawUrl: string): string {
  if (!rawUrl) return "";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
      return parsed.toString().replace(/\/+$/, "");
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

function sanitizeGithubRepoName(productId: string): string {
  const cleaned = productId
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
  return cleaned || "verified-product";
}

/**
 * Manages isolated product repositories under `<workdir>/products/<product_id>/repo`,
 * bot-attributed commits (never personal identity), harness-created issues,
 * optional GitHub REST API repo/issue automation under HARNESS_GITHUB_TOKEN,
 * and pushes to `SIMHOURS_GIT_REMOTE` or the provisioned GitHub remote.
 */
export class RepoManagerService {
  private cachedAuthOwner: string | null = null;

  constructor(private readonly config: HarnessConfig) {}

  getProductRootDir(productId: string): string {
    const safeProd = productId.replace(/[^a-zA-Z0-9._-]/g, "_");
    return path.join(this.config.workdir, "products", safeProd);
  }

  getProductRepoDir(productId: string): string {
    return path.join(this.getProductRootDir(productId), "repo");
  }

  private getGithubMetaPath(productId: string): string {
    return path.join(this.getProductRootDir(productId), "github.json");
  }

  private loadGithubMeta(productId: string): SavedGithubMeta | null {
    const p = this.getGithubMetaPath(productId);
    if (!fs.existsSync(p)) return null;
    try {
      return JSON.parse(fs.readFileSync(p, "utf8")) as SavedGithubMeta;
    } catch {
      return null;
    }
  }

  private git(repoDir: string, args: string[]): string {
    return execFileSync("git", args, {
      cwd: repoDir,
      stdio: ["ignore", "pipe", "pipe"],
    })
      .toString("utf8")
      .trim();
  }

  private syncRemoteOrigin(repoDir: string, remoteUrl: string): void {
    if (!remoteUrl) return;
    try {
      const existing = this.git(repoDir, ["remote", "get-url", "origin"]);
      if (existing !== remoteUrl) {
        this.git(repoDir, ["remote", "set-url", "origin", remoteUrl]);
      }
    } catch {
      this.git(repoDir, ["remote", "add", "origin", remoteUrl]);
    }
  }

  private resolvePushRemoteUrl(productId: string): string {
    if (this.config.gitRemote) return this.config.gitRemote;
    return this.loadGithubMeta(productId)?.clone_url ?? "";
  }

  getProductRepoUrl(productId: string): string | null {
    const meta = this.loadGithubMeta(productId);
    if (meta?.html_url) return meta.html_url;
    if (this.config.gitRemote) return stripUrlCredentials(this.config.gitRemote);
    return this.config.repoUrl || null;
  }

  private async githubRequest<T>(
    apiPath: string,
    init: { method?: string; body?: Record<string, unknown> } = {}
  ): Promise<{ ok: boolean; status: number; data: T | null; errorText?: string }> {
    const token = (this.config.githubToken || "").trim();
    if (!token) {
      return { ok: false, status: 0, data: null, errorText: "HARNESS_GITHUB_TOKEN not set" };
    }
    const base = (this.config.githubApiBase || "https://api.github.com").replace(/\/+$/, "");
    const res = await fetch(`${base}${apiPath}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "verified-delivery-harness",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text().catch(() => "");
    let data: T | null = null;
    try {
      data = text ? (JSON.parse(text) as T) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      return { ok: false, status: res.status, data, errorText: text.slice(0, 300) };
    }
    return { ok: true, status: res.status, data };
  }

  private async resolveGithubOwner(): Promise<string | null> {
    const configured = (this.config.githubOwner || "").trim();
    if (configured) return configured;
    if (this.cachedAuthOwner) return this.cachedAuthOwner;
    const me = await this.githubRequest<{ login?: string }>("/user");
    if (me.ok && me.data?.login) {
      this.cachedAuthOwner = me.data.login;
      return this.cachedAuthOwner;
    }
    return null;
  }

  /**
   * Provisions a per-product repository on GitHub under the harness bot account (when HARNESS_GITHUB_TOKEN is set
   * and SIMHOURS_GIT_REMOTE is not overriding it). Stores metadata outside `<repo>/` to keep git status clean.
   */
  async ensureGithubRepoAsync(productId: string, description?: string): Promise<string | null> {
    const repoDir = this.ensureProductRepo(productId);
    if (this.config.gitRemote) {
      this.syncRemoteOrigin(repoDir, this.config.gitRemote);
      return this.getProductRepoUrl(productId);
    }

    const existingMeta = this.loadGithubMeta(productId);
    if (existingMeta?.clone_url) {
      this.syncRemoteOrigin(repoDir, existingMeta.clone_url);
      return existingMeta.html_url;
    }

    if (!(this.config.githubToken || "").trim()) {
      return null;
    }

    try {
      const owner = await this.resolveGithubOwner();
      if (!owner) {
        log.warn("Could not resolve GitHub bot owner from HARNESS_GITHUB_TOKEN; continuing locally");
        return null;
      }

      const repoName = sanitizeGithubRepoName(productId);
      const check = await this.githubRequest<{
        html_url?: string;
        clone_url?: string;
        owner?: { login?: string };
        name?: string;
      }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`);

      let repoData = check.ok ? check.data : null;

      if (!repoData && check.status === 404) {
        const me = await this.githubRequest<{ login?: string }>("/user");
        const authLogin = me.ok ? me.data?.login : undefined;
        const createEndpoint =
          authLogin && authLogin.toLowerCase() !== owner.toLowerCase()
            ? `/orgs/${encodeURIComponent(owner)}/repos`
            : "/user/repos";

        const created = await this.githubRequest<{
          html_url?: string;
          clone_url?: string;
          owner?: { login?: string };
          name?: string;
        }>(createEndpoint, {
          method: "POST",
          body: {
            name: repoName,
            description: (description || `Verified Delivery product repo for ${productId}`).slice(0, 300),
            private: Boolean(this.config.githubRepoPrivate),
            auto_init: false,
          },
        });

        if (created.ok && created.data) {
          repoData = created.data;
        } else if (created.status === 422) {
          const retryGet = await this.githubRequest<{
            html_url?: string;
            clone_url?: string;
            owner?: { login?: string };
            name?: string;
          }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`);
          repoData = retryGet.ok ? retryGet.data : null;
        } else {
          log.warn("GitHub repository creation failed; continuing locally", {
            product_id: productId,
            status: created.status,
            error: created.errorText,
          });
        }
      }

      if (repoData?.clone_url && repoData?.html_url) {
        const meta: SavedGithubMeta = {
          owner: repoData.owner?.login || owner,
          name: repoData.name || repoName,
          html_url: repoData.html_url,
          clone_url: repoData.clone_url,
        };
        fs.writeFileSync(this.getGithubMetaPath(productId), JSON.stringify(meta, null, 2), "utf8");
        this.syncRemoteOrigin(repoDir, meta.clone_url);
        log.info("Provisioned remote GitHub product repository", {
          product_id: productId,
          repo_url: meta.html_url,
          bot: this.config.botName,
        });
        return meta.html_url;
      }
    } catch (err) {
      log.warn("GitHub API repo setup failed; continuing locally", {
        product_id: productId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    return null;
  }

  ensureProductRepo(productId: string): string {
    const repoDir = this.getProductRepoDir(productId);
    fs.mkdirSync(repoDir, { recursive: true });
    const remoteUrl = this.resolvePushRemoteUrl(productId);

    if (!fs.existsSync(path.join(repoDir, ".git"))) {
      this.git(repoDir, ["init", "-b", "main"]);
      this.git(repoDir, ["config", "user.name", this.config.botName]);
      this.git(repoDir, ["config", "user.email", this.config.botEmail]);
      fs.writeFileSync(
        path.join(repoDir, ".gitignore"),
        "node_modules/\ndist/\n*.db\n*.db-wal\n*.db-shm\nrelease.json\n",
        "utf8"
      );
      if (remoteUrl) {
        this.syncRemoteOrigin(repoDir, remoteUrl);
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
      if (remoteUrl) {
        this.syncRemoteOrigin(repoDir, remoteUrl);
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

  async createIssueAsync(params: {
    productId: string;
    runId: string;
    orderId: string;
    kind: "new_product" | "change";
    title: string;
    description: string;
  }): Promise<HarnessIssueRecord> {
    const record = this.createIssue(params);
    const meta = this.loadGithubMeta(params.productId);
    if (!meta || !(this.config.githubToken || "").trim()) {
      return record;
    }

    try {
      const ghIssue = await this.githubRequest<{ number?: number; html_url?: string }>(
        `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.name)}/issues`,
        {
          method: "POST",
          body: {
            title: `[${record.issue_id}] ${params.title}`,
            body: `**Run ID:** \`${params.runId}\`\n**Order ID:** \`${params.orderId}\`\n**Kind:** \`${params.kind}\`\n\n${params.description}`,
          },
        }
      );
      if (ghIssue.ok && ghIssue.data?.number) {
        record.github_issue_number = ghIssue.data.number;
        record.github_issue_url = ghIssue.data.html_url;
        const repoDir = this.getProductRepoDir(params.productId);
        const issueFile = path.join(repoDir, "issues", `${record.issue_id}.json`);
        fs.writeFileSync(
          issueFile,
          JSON.stringify({ ...record, description: params.description }, null, 2),
          "utf8"
        );
        this.syncIssuesMarkdown(repoDir);
        log.info("Created GitHub issue for product order", {
          product_id: params.productId,
          issue_id: record.issue_id,
          github_issue_number: record.github_issue_number,
        });
      }
    } catch (err) {
      log.warn("Failed creating remote GitHub issue; keeping local issue record", {
        product_id: params.productId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    return record;
  }

  closeIssue(productId: string, issueId: string): HarnessIssueRecord | null {
    const repoDir = this.getProductRepoDir(productId);
    const issueFile = path.join(repoDir, "issues", `${issueId}.json`);
    if (!fs.existsSync(issueFile)) return null;
    const parsed = JSON.parse(fs.readFileSync(issueFile, "utf8")) as HarnessIssueRecord & {
      description?: string;
    };
    parsed.status = "closed";
    parsed.closed_at = new Date().toISOString();
    fs.writeFileSync(issueFile, JSON.stringify(parsed, null, 2), "utf8");
    this.syncIssuesMarkdown(repoDir);
    return parsed;
  }

  async closeIssueAsync(productId: string, issueId: string): Promise<void> {
    const closed = this.closeIssue(productId, issueId);
    const meta = this.loadGithubMeta(productId);
    if (!closed?.github_issue_number || !meta || !(this.config.githubToken || "").trim()) {
      return;
    }

    try {
      await this.githubRequest(
        `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.name)}/issues/${closed.github_issue_number}`,
        {
          method: "PATCH",
          body: { state: "closed" },
        }
      );
    } catch (err) {
      log.warn("Failed closing remote GitHub issue", {
        product_id: productId,
        issue_id: issueId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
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
      const issueLabel = rec.github_issue_url
        ? `[${rec.issue_id} (#${rec.github_issue_number})](${rec.github_issue_url})`
        : rec.issue_id;
      lines.push(
        `| ${issueLabel} | ${rec.kind} | ${rec.status} | \`${rec.order_id}\` | \`${rec.run_id}\` | ${rec.title} |`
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
    const remoteUrl = this.resolvePushRemoteUrl(productId);
    if (!remoteUrl) return false;
    const repoDir = this.ensureProductRepo(productId);
    this.syncRemoteOrigin(repoDir, remoteUrl);
    const branchRef = `refs/heads/${productId}`;

    const gitPrefixArgs: string[] = [];
    const token = (this.config.githubToken || "").trim();
    if (token && remoteUrl.startsWith("https://github.com/")) {
      const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
      gitPrefixArgs.push("-c", `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`);
    }

    try {
      this.git(repoDir, [...gitPrefixArgs, "push", "origin", `HEAD:${branch}`]);
      try {
        this.git(repoDir, [...gitPrefixArgs, "push", "origin", `HEAD:${branchRef}`]);
      } catch {
        // Optional per-product branch ref; main already pushed
      }
      log.info("Pushed product repository commit to remote", {
        product_id: productId,
        remote: stripUrlCredentials(remoteUrl),
      });
      return true;
    } catch (err) {
      log.warn("Failed pushing product commit to remote", {
        product_id: productId,
        remote: stripUrlCredentials(remoteUrl),
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  recordReleaseManifest(productId: string, release: ReleaseRecord): void {
    const rootDir = this.getProductRootDir(productId);
    fs.mkdirSync(rootDir, { recursive: true });
    fs.writeFileSync(
      path.join(rootDir, "release.json"),
      JSON.stringify(release, null, 2),
      "utf8"
    );
  }
}
