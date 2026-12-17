import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function loadPromptJson<T>(fileName: string, workdir?: string): T {
  const candidates = [
    ...(workdir ? [path.join(workdir, "config", fileName)] : []),
    path.resolve(process.cwd(), "config", fileName),
    path.join(MODULE_ROOT, "config", fileName),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
    }
  }
  throw new Error(`Missing prompt config file: config/${fileName}`);
}

export function renderPromptTemplate(
  template: string,
  vars: Record<string, string>
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => vars[key] ?? "");
}
