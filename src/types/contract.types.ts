import type { z } from "zod";
import type {
  DeliverInputSchema,
  OrderStatusInputSchema,
  SubmitOrderInputSchema,
  WorldSchema,
} from "../schemas/contract.schema.js";

export type WorldConfig = z.infer<typeof WorldSchema>;
export type SubmitOrderInput = z.infer<typeof SubmitOrderInputSchema>;
export type OrderStatusInput = z.infer<typeof OrderStatusInputSchema>;
export type DeliverInput = z.infer<typeof DeliverInputSchema>;

export type OrderState =
  | "queued"
  | "discovering"
  | "building"
  | "testing"
  | "deploying"
  | "live"
  | "failed";

export interface DescribeOutput {
  contract_version: "1";
  name: string;
  version: string;
  repo_url?: string;
  harnesses: string[];
  models: string[];
}

export interface SubmitOrderOutput {
  accepted: boolean;
  product_id: string;
  message: string;
}

export interface OrderStatusOutput {
  state: OrderState;
  stage: string;
  note: string;
  release?: string;
}

export interface DeliverResult {
  request_id: string;
  status: "handled" | "deferred" | "rejected";
  served_by_version: string;
  summary: string;
}

export interface OrderRecord {
  order_id: string;
  run_id: string;
  product_id: string;
  kind: "new_product" | "change";
  client_name: string;
  request_text: string;
  world_json: string;
  virtual_now: string;
  model_gateway_json: string | null;
  state: OrderState;
  stage: string;
  note: string;
  release_version: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProductRoute {
  product_id: string;
  active_version: string;
  status: string;
  config_json: string;
  updated_at: string;
}

export interface OrderJobRecord {
  job_id: number;
  run_id: string;
  order_id: string;
  product_id: string;
  status: "pending" | "running" | "completed" | "failed";
  attempts: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}
