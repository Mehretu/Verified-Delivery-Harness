export interface WorldPersona {
  id: string;
  display_name?: string;
  role?: string;
  suggested_questions?: string[];
  [key: string]: unknown;
}

export interface WorldViewResult {
  ok?: boolean;
  data?: {
    personas?: WorldPersona[];
    people?: WorldPersona[];
    scenario?: Record<string, unknown>;
    [key: string]: unknown;
  };
  brief?: string;
  request_text?: string;
  people?: WorldPersona[];
  personas?: WorldPersona[];
  virtual_now?: string;
  phase?: string;
  [key: string]: unknown;
}

export interface WorldToolDefinition {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface WorldReleaseInput {
  product_id: string;
  version: string;
  repo_url?: string;
  commit_sha?: string;
  image_digest?: string;
  webhook_url?: string;
  endpoints?: Record<string, string>;
  notes?: string;
}

export interface ConversationQA {
  persona_id: string;
  persona_name: string;
  role: string;
  question: string;
  answer: string;
  asked_at: string;
}

export interface ConversationLog {
  product_id: string;
  run_id: string;
  order_id: string;
  client_name: string;
  request_text: string;
  virtual_now: string;
  view: WorldViewResult;
  tools: WorldToolDefinition[];
  qa: ConversationQA[];
}
