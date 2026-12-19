import type {
  DeliverInput,
  DeliverResult,
  OrderJobRecord,
  OrderRecord,
} from "./contract.types.js";

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

export interface HarnessConfig {
  harnessName: string;
  harnessVersion: string;
  repoUrl: string;
  port: number;
  workdir: string;
  dbPath: string;
  relayUrl: string;
  relayKey: string;
  signingSecret: string;
  geminiApiKeys: string[];
  geminiModel: string;
  geminiFallbackModels: string[];
  examinerModel: string;
  gitRemote: string;
  botName: string;
  botEmail: string;
  githubToken?: string;
  githubOwner?: string;
  githubApiBase?: string;
  githubRepoPrivate?: boolean;
  sandboxOpenAIBaseUrl: string;
  sandboxAnthropicBaseUrl: string;
  sandboxModelApiKey: string;
  openrouterApiKey?: string;
  openrouterModel?: string;
  openrouterFallbackModels?: string[];
  preferFreeGemini?: boolean;
  budgetUsd: number | null;
  openrouterUrl?: string;
}

export type FactoryStage =
  | "discover"
  | "mold"
  | "plan"
  | "implement"
  | "examine_and_gate"
  | "deploy"
  | "change_over"
  | "deliver_extract";

export interface StageRouteConfig {
  harness: string;
  model: string;
  reason: string;
}

export interface RoutingConfig {
  stages: Record<string, StageRouteConfig>;
}

export interface SignatureVerifyInput {
  rawBody: Buffer | string;
  headers: Record<string, string | string[] | undefined>;
  secret: string;
  nowMs?: number;
  maxToleranceSec?: number;
}

export interface SignatureVerifyResult {
  ok: boolean;
  webhookId?: string;
  reason?: string;
}

export interface DeliveryLogEntry {
  request_id: string;
  product_id: string;
  kind: string;
  served_by_version: string;
  status: "handled" | "deferred" | "rejected";
  received_at: string;
  completed_at: string;
  duration_ms: number;
}

export interface LedgerEntry {
  timestamp: string;
  run_id: string;
  product_id: string;
  order_id: string;
  stage: string;
  harness: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: number;
  duration_sec: number;
  outcome: string;
  issue_id: string;
  commit_sha: string;
}

export type JobProcessor = (order: OrderRecord, job: OrderJobRecord) => Promise<void>;

export type ProductDeliveryHandler = (
  input: DeliverInput,
  version: string
) => Promise<DeliverResult>;

export type OutboundWebhookHandler = (event: Record<string, unknown>) => Promise<void>;

export interface RelayInboxItem {
  message_id?: string;
  id?: string;
  kind?: string;
  tool?: string;
  name?: string;
  tool_name?: string;
  method?: string;
  arguments?: unknown;
  args?: unknown;
  input?: unknown;
  payload?: unknown;
  data?: unknown;
  body?: unknown;
  params?: Record<string, unknown>;
  webhook_id?: string;
  sent_wall_ms?: number;
  [key: string]: unknown;
}

export interface LlmJsonResult<T> {
  data: T;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: number;
}

export interface ModelGatewayOverride {
  openai_base_url?: string;
  anthropic_base_url?: string;
  base_url?: string;
  api_key?: string;
  model?: string;
}

export interface DiscoveryPromptsConfig {
  maxQuestionsPerOrder: number;
  maxQuestionChars: number;
  plannedQuestionBatchLimit: number;
  maxPlanningRounds: number;
  systemPrompt: string;
  discoveryTopics: string[];
  fallbackTemplates: string[];
}
