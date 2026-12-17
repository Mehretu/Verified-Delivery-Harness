import type { ModelGatewayOverride } from "../../types/harness.types.js";

export interface HaldenPromptsConfig {
  systemPrompt: string;
  userPromptTemplate: string;
}

export interface RouteRuntimeConfig {
  run_id: string;
  mcp_url: string;
  app_token: string;
  policy_mode?: string;
  model_gateway?: ModelGatewayOverride | null;
}

export interface PendingApprovalData {
  ticketId: string;
  orderId: string;
  customerId: string;
  lineId: string;
  method: "refund" | "store_credit";
  amountCents: number;
  refundShippingCents: number;
  freeLabel: boolean;
  labelFeeCents: number;
  reason: string;
  replyText: string;
  rules: string[];
  ticketExecKey?: string;
}

export interface PolicyVersionConfig {
  version: string;
  defaultReturnWindowDays: number;
  holidayReturnWindowDays: number;
  holidayStartMonthDay: [number, number]; // [11, 15]
  holidayEndMonthDay: [number, number]; // [12, 31]
  maxLateReturnDays: number;
  defectWindowDays: number;
  labelFeeCents: number;
  incompleteDeductionRate: number; // 0.15
  lateStoreCreditBonusRate: number; // 0 in v1, 0.10 in v2
  approvalThresholdCents: number; // 25000 in v1, 15000 in v2
  maxReturnsIn90DaysBeforeEscalate: number; // 3 (> 3 escalates)
}

export const HALDEN_POLICY_V1: PolicyVersionConfig = {
  version: "1.0.0",
  defaultReturnWindowDays: 30,
  holidayReturnWindowDays: 30,
  holidayStartMonthDay: [11, 15],
  holidayEndMonthDay: [12, 31],
  maxLateReturnDays: 60,
  defectWindowDays: 365,
  labelFeeCents: 800,
  incompleteDeductionRate: 0.15,
  lateStoreCreditBonusRate: 0,
  approvalThresholdCents: 25000,
  maxReturnsIn90DaysBeforeEscalate: 3,
};

export const HALDEN_POLICY_V2_HOLIDAY: PolicyVersionConfig = {
  ...HALDEN_POLICY_V1,
  version: "1.1.0",
  holidayReturnWindowDays: 45,
  lateStoreCreditBonusRate: 0.1,
  approvalThresholdCents: 15000,
};

export interface TicketExtraction {
  order_id_mentioned: string | null;
  email_mentioned: string | null;
  item_mentioned: string | null;
  kit_part_mentioned: string | null;
  return_reason:
    | "changed_mind"
    | "sizing_or_fit"
    | "defective"
    | "wrong_item"
    | "damaged_on_arrival"
    | "other";
  item_unused: boolean | null;
  incomplete_return: boolean;
  declined_replacement: boolean;
  requested_outcome: "refund" | "store_credit" | "exchange" | "replacement" | "unspecified";
  is_gift_recipient: boolean;
  injury_or_safety_incident: boolean;
  legal_threat: boolean;
}

export interface KitPartInfo {
  name: string;
  list_price_cents: number;
}

export interface OrderLineInfo {
  line_id: string;
  sku?: string;
  item_name: string;
  paid_cents: number;
  list_price_cents: number;
  refunded_cents: number;
  remaining_cents: number;
  final_sale: boolean;
  kit_parts: KitPartInfo[];
}

export interface HaldenTicketInfo {
  ticket_id: string;
  text: string;
  order_id?: string;
  customer_id?: string;
  customer_email?: string;
  merged_into?: string | null;
  status?: string;
  raw: Record<string, unknown>;
}

export interface NormalizedOrder {
  order_id: string;
  customer_id: string;
  customer_email: string;
  delivery_date: string;
  shipping_fee_cents: number;
  gift: boolean;
  dispute_open: boolean;
  lines: OrderLineInfo[];
}

export type PolicyAction =
  | { type: "escalate_person"; reason: string; rules: string[]; replyText: string }
  | { type: "ask_identification"; rules: string[]; replyText: string }
  | { type: "decline"; rules: string[]; replyText: string }
  | {
      type: "offer_late_options";
      storeCreditCents: number;
      rules: string[];
      replyText: string;
    }
  | {
      type: "issue_replacement";
      lineId: string;
      freeLabel: boolean;
      fallbackRefundCents: number;
      refundShippingCents: number;
      rules: string[];
      replyText: string;
    }
  | {
      type: "issue_exchange";
      lineId: string;
      sku?: string;
      chargeLabelFeeCents: number;
      rules: string[];
      replyText: string;
    }
  | {
      type: "payout";
      method: "refund" | "store_credit";
      lineId: string;
      amountCents: number;
      freeLabel: boolean;
      refundShippingCents: number;
      requiresApproval: boolean;
      rules: string[];
      replyText: string;
    };
