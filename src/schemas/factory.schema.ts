import { z } from "zod";

export const MoldRuleSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().min(1),
  deterministic_logic: z.string().min(1),
  thresholds: z.array(z.string()).default([]),
  source_citation: z.string().min(1),
  is_default: z.boolean().default(false),
  default_rationale: z.string().default(""),
});

export const MoldDeliveryKindSchema = z.object({
  kind: z.string().min(1),
  payload_fields: z.array(z.string()).default([]),
  workflow_steps: z.array(z.string()).default([]),
  approval_required: z.boolean().default(false),
  idempotency_notes: z.string().default(""),
  source_citation: z.string().min(1),
});

export const MoldWebhookEventSchema = z.object({
  event_type: z.string().min(1),
  required_fields: z.array(z.string()).default([]),
  action_when_received: z.string().min(1),
  duplicate_guard: z.string().default("Deduplicate on webhook-id and event/entity ID"),
  source_citation: z.string().min(1),
});

export const MoldSpecSchema = z.object({
  client_name: z.string().min(1),
  money_unit: z.enum(["cents", "dollars", "unknown"]).default("cents"),
  approval_channel: z.string().default(""),
  approval_threshold_minor: z.number().int().nonnegative().nullable().default(null),
  signature_required: z.string().default(""),
  rules: z.array(MoldRuleSchema).min(1),
  delivery_kinds: z.array(MoldDeliveryKindSchema).min(1),
  webhook_events: z.array(MoldWebhookEventSchema).default([]),
  defaults_summary: z.array(z.string()).default([]),
  change_summary: z.string().default(""),
});

export const WorkerPlanSchema = z.object({
  architecture_summary: z.string().min(1),
  handles_deliver_kinds: z.array(z.string()).default(["ticket.created"]),
  handles_webhooks: z.array(z.string()).default([]),
  extraction_fields: z
    .array(
      z.object({
        name: z.string().min(1),
        type: z.enum(["string", "number", "boolean"]),
        description: z.string().min(1),
      })
    )
    .default([]),
  tool_mappings: z
    .array(
      z.object({
        logical_action: z.string().min(1),
        tool_name: z.string().min(1),
        required_args: z.array(z.string()).default([]),
      })
    )
    .default([]),
  deterministic_invariants: z.array(z.string()).default([]),
});

export const GeneratedWorkerCodeSchema = z.object({
  extraction_system_prompt: z.string().min(1),
  module_code: z.string().min(1),
  notes: z.string().default(""),
});

export const ExaminerTestSuiteSchema = z.object({
  cases: z.array(
    z.object({
      id: z.string().min(1),
      rule_ids: z.array(z.string()).min(1),
      title: z.string().min(1),
      kind: z.string().min(1),
      virtual_now: z.string().min(1),
      payload: z.record(z.unknown()),
      seed_mocks: z
        .object({
          ticket: z.record(z.unknown()).optional(),
          order: z.record(z.unknown()).optional(),
          returns_90d: z.number().int().nonnegative().optional(),
        })
        .optional(),
      expected_status: z.enum(["handled", "deferred", "rejected"]),
      repeat_check: z.boolean().default(false),
      prompt_injection_check: z.boolean().default(false),
      assert_tool_calls: z.array(z.string()).default([]),
      forbid_tool_calls: z.array(z.string()).default([]),
    })
  ),
});
