import { z } from "zod";

export const WorldSchema = z
  .object({
    mcp_url: z.string().default(""),
    factory_token: z.string().default(""),
    app_token: z.string().default(""),
    expires_at: z.string().optional(),
    webhook_secret: z.string().optional(),
    inbound_url: z.string().optional(),
    inbound_secret: z.string().optional(),
  })
  .passthrough();

export const SubmitOrderInputSchema = z
  .object({
    order_id: z.string().min(1),
    run_id: z.string().min(1),
    kind: z.enum(["new_product", "change"]),
    product_id: z.string().optional(),
    client_name: z.string().min(1),
    request_text: z.string(),
    world: WorldSchema,
    virtual_now: z.string().min(1),
    model_gateway: z.record(z.unknown()).optional(),
  })
  .passthrough();

export const OrderStatusInputSchema = z
  .object({
    order_id: z.string().min(1),
  })
  .passthrough();

export const DeliverInputSchema = z
  .object({
    product_id: z.string().min(1),
    request_id: z.string().min(1),
    kind: z.string().min(1),
    virtual_now: z.string().min(1),
    payload: z
      .record(z.unknown())
      .nullish()
      .transform((v) => v ?? {}),
  })
  .passthrough();
