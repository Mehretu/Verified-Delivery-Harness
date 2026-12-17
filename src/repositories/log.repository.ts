import fs from "node:fs";
import path from "node:path";
import type { DeliveryLogEntry, LedgerEntry } from "../types/harness.types.js";

export function appendDeliveryLog(
  workdir: string,
  runId: string,
  entry: DeliveryLogEntry
): void {
  const dir = path.join(workdir, "deliveries");
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${runId || "unknown"}.jsonl`);
  fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");
}

export function saveConversationLog(
  workdir: string,
  productId: string,
  runId: string,
  data: unknown
): string {
  const dir = path.join(workdir, "conversations");
  fs.mkdirSync(dir, { recursive: true });
  const safeProd = productId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const safeRun = runId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = path.join(dir, `${safeProd}_${safeRun}.json`);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  return filePath;
}

export function appendLedgerEntry(workdir: string, entry: LedgerEntry): void {
  const dir = path.join(workdir, "ledger");
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, "stages.jsonl");
  fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");
}
