import { z } from "zod";

export const TicketExtractionSchema = z.object({
  order_id_mentioned: z.string().nullable().default(null),
  email_mentioned: z.string().nullable().default(null),
  item_mentioned: z.string().nullable().default(null),
  kit_part_mentioned: z.string().nullable().default(null),
  return_reason: z
    .enum([
      "changed_mind",
      "sizing_or_fit",
      "defective",
      "wrong_item",
      "damaged_on_arrival",
      "other",
    ])
    .default("other"),
  item_unused: z.boolean().nullable().default(null),
  incomplete_return: z.boolean().default(false),
  declined_replacement: z.boolean().default(false),
  requested_outcome: z
    .enum(["refund", "store_credit", "exchange", "replacement", "unspecified"])
    .default("unspecified"),
  is_gift_recipient: z.boolean().default(false),
  injury_or_safety_incident: z.boolean().default(false),
  legal_threat: z.boolean().default(false),
});
