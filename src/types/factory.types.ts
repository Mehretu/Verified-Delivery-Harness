import type { z } from "zod";
import type {
  ExaminerTestSuiteSchema,
  GeneratedWorkerCodeSchema,
  MoldDeliveryKindSchema,
  MoldRuleSchema,
  MoldSpecSchema,
  MoldWebhookEventSchema,
  WorkerPlanSchema,
} from "../schemas/factory.schema.js";

export type MoldRule = z.infer<typeof MoldRuleSchema>;
export type MoldDeliveryKind = z.infer<typeof MoldDeliveryKindSchema>;
export type MoldWebhookEvent = z.infer<typeof MoldWebhookEventSchema>;
export type MoldSpec = z.infer<typeof MoldSpecSchema> & {
  product_id: string;
  version: string;
  run_id: string;
  order_id: string;
  created_at: string;
};

export type WorkerPlan = z.infer<typeof WorkerPlanSchema>;
export type GeneratedWorkerCode = z.infer<typeof GeneratedWorkerCodeSchema>;
export type ExaminerTestSuite = z.infer<typeof ExaminerTestSuiteSchema>;

export interface MoldPromptsConfig {
  systemPrompt: string;
  userPromptTemplate: string;
}

export interface BuilderPromptsConfig {
  planSystemPrompt: string;
  implementSystemPrompt: string;
  repairSystemPrompt: string;
}

export interface ExaminerPromptsConfig {
  systemPrompt: string;
  userPromptTemplate: string;
}

export interface HarnessIssueRecord {
  issue_id: string;
  run_id: string;
  order_id: string;
  product_id: string;
  title: string;
  kind: "new_product" | "change";
  status: "open" | "closed";
  created_at: string;
  closed_at?: string;
  github_issue_number?: number;
  github_issue_url?: string;
}

export interface ReleaseRecord {
  product_id: string;
  version: string;
  commit_sha: string;
  timestamp: string;
  run_id: string;
  order_id: string;
  issue_id: string;
  repo_url?: string;
  remote_pushed: boolean;
}

export interface ExaminerCaseResult {
  case_id: string;
  rule_ids: string[];
  title: string;
  passed: boolean;
  runs_executed: number;
  details: string;
}

export interface MutationResult {
  mutant_id: string;
  description: string;
  rule_id: string;
  caught: boolean;
  caught_by_cases: string[];
}

export interface GateReport {
  product_id: string;
  version: string;
  run_id: string;
  passed: boolean;
  practice_reset_ok: boolean;
  rule_coverage: Array<{ rule_id: string; covered_by: string[] }>;
  case_results: ExaminerCaseResult[];
  mutation_results: MutationResult[];
  executed_at: string;
}
