import crypto from "node:crypto";
import type { WorldClient } from "../../services/world-client.service.js";
import type { WorldToolDefinition } from "../../types/world.types.js";
import { createLogger } from "../../utils/logger.js";
import type {
  HaldenTicketInfo,
  KitPartInfo,
  NormalizedOrder,
  OrderLineInfo,
} from "./types.js";

const log = createLogger("halden-adapter");

function unwrapWorldData(raw: unknown): Record<string, unknown> {
  let cur: unknown = raw;
  for (let depth = 0; depth < 4; depth++) {
    if (Array.isArray(cur)) {
      return { items: cur };
    }
    if (!cur || typeof cur !== "object") {
      break;
    }
    const obj = cur as Record<string, unknown>;
    if ("ok" in obj && "data" in obj && obj.data !== undefined && obj.data !== null) {
      cur = obj.data;
      continue;
    }
    if ("status" in obj && "response" in obj && obj.response !== undefined && obj.response !== null) {
      cur = obj.response;
      continue;
    }
    return obj;
  }
  return {};
}

export function makeIdempotencyKey(...parts: Array<string | number>): string {
  return crypto
    .createHash("sha256")
    .update(parts.map(String).join(":"))
    .digest("hex")
    .slice(0, 32);
}

function getSchemaProps(
  tools: Map<string, WorldToolDefinition>,
  toolName: string
): Set<string> {
  const def = tools.get(toolName);
  const props = def?.inputSchema?.properties;
  if (props && typeof props === "object") {
    return new Set(Object.keys(props as Record<string, unknown>));
  }
  return new Set();
}

function mapArgsBySchema(
  tools: Map<string, WorldToolDefinition>,
  toolName: string,
  candidates: Record<string, unknown>,
  aliases: Array<[string[], unknown]>
): Record<string, unknown> {
  const allowed = getSchemaProps(tools, toolName);
  if (allowed.size === 0) {
    const fallbackOut: Record<string, unknown> = { ...candidates };
    for (const [keys, value] of aliases) {
      if (value !== undefined && keys.length > 0 && fallbackOut[keys[0]] === undefined) {
        fallbackOut[keys[0]] = value;
      }
    }
    return fallbackOut;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(candidates)) {
    if (allowed.has(k) && v !== undefined) {
      out[k] = v;
    }
  }
  for (const [keys, value] of aliases) {
    if (value === undefined) continue;
    for (const k of keys) {
      if (allowed.has(k) && out[k] === undefined) {
        out[k] = value;
        break;
      }
    }
  }
  return out;
}

function toCents(val: unknown): number {
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.round(val);
  }
  return 0;
}

export class HaldenWorldAdapter {
  private toolMap: Map<string, WorldToolDefinition> | null = null;

  constructor(
    private readonly world: WorldClient,
    private readonly sharedToolCache?: Map<string, WorldToolDefinition>
  ) {
    if (sharedToolCache && sharedToolCache.size > 0) {
      this.toolMap = sharedToolCache;
    }
  }

  private async ensureTools(): Promise<Map<string, WorldToolDefinition>> {
    if (this.toolMap) return this.toolMap;
    const list = await this.world.listTools();
    this.toolMap = new Map(list.map((t) => [t.name, t]));
    if (this.sharedToolCache && this.toolMap.size > 0) {
      for (const [k, v] of this.toolMap.entries()) {
        this.sharedToolCache.set(k, v);
      }
    }
    return this.toolMap;
  }

  async getTicket(ticketId: string): Promise<HaldenTicketInfo> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(tools, "helpdesk_get_ticket", { ticket_id: ticketId }, [
      [["ticket_id", "id"], ticketId],
    ]);
    const raw = await this.world.callTool<unknown>("helpdesk_get_ticket", args);
    const res = unwrapWorldData(raw);
    const ticket = (res.ticket ?? {}) as Record<string, unknown>;
    // Guide quirk: always read top-level text first (ticket.text is often empty on routine tickets)
    const baseText =
      (typeof res.text === "string" && res.text.trim() ? res.text : undefined) ??
      (typeof ticket.text === "string" ? ticket.text : "");

    // Include follow-up replies if present so follow-up answers (e.g. order ID or choice) are captured
    const replies = Array.isArray(res.replies)
      ? (res.replies as Array<Record<string, unknown>>)
          .filter((r) => String(r.author_type ?? r.role ?? "customer") !== "agent")
          .map((r) => String(r.text ?? r.body ?? r.message ?? ""))
          .filter(Boolean)
      : [];
    const text = [baseText, ...replies].filter(Boolean).join("\n\n");

    const orderIdResolved = (res.order_id ?? ticket.order_id) as string | undefined;
    const customerIdResolved = (res.customer_id ??
      res.customer ??
      ticket.customer_id ??
      ticket.customer) as string | undefined;
    const customerEmailResolved = (res.customer_email ??
      res.email ??
      ticket.customer_email ??
      ticket.email) as string | undefined;

    if (!text && !orderIdResolved && !customerIdResolved && !customerEmailResolved) {
      log.warn("helpdesk_get_ticket returned empty fields", {
        ticket_id: ticketId,
        keys: Object.keys(res),
        rawPreview: JSON.stringify(raw).slice(0, 400),
      });
    }

    return {
      ticket_id: (res.ticket_id as string) ?? ticketId,
      text,
      order_id: orderIdResolved,
      customer_id: customerIdResolved,
      customer_email: customerEmailResolved,
      merged_into: (res.merged_into ?? ticket.merged_into ?? null) as string | null,
      status: (res.status ?? ticket.status) as string | undefined,
      raw: res,
    };
  }

  async replyTicket(
    ticketId: string,
    message: string,
    idempotencyKey: string
  ): Promise<void> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(
      tools,
      "helpdesk_reply",
      { ticket_id: ticketId, idempotency_key: idempotencyKey },
      [
        [["ticket_id", "id"], ticketId],
        [["text", "body", "message", "reply"], message],
        [["idempotency_key"], idempotencyKey],
      ]
    );
    try {
      await this.world.callTool("helpdesk_reply", args);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("ticket_merged")) {
        log.warn("Skipped helpdesk_reply on merged ticket", { ticket_id: ticketId });
        return;
      }
      throw err;
    }
  }

  async addInternalNote(
    ticketId: string,
    note: string,
    idempotencyKey: string
  ): Promise<void> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(
      tools,
      "helpdesk_note",
      { ticket_id: ticketId, idempotency_key: idempotencyKey },
      [
        [["ticket_id", "id"], ticketId],
        [["text", "note", "body", "message"], note],
        [["idempotency_key"], idempotencyKey],
      ]
    );
    await this.world.callTool("helpdesk_note", args);
  }

  async setTicketStatus(
    ticketId: string,
    status: "waiting_on_customer" | "with_person" | "solved",
    idempotencyKey: string
  ): Promise<void> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(
      tools,
      "helpdesk_set_status",
      { ticket_id: ticketId, status, idempotency_key: idempotencyKey },
      [
        [["ticket_id", "id"], ticketId],
        [["status"], status],
        [["idempotency_key"], idempotencyKey],
      ]
    );
    await this.world.callTool("helpdesk_set_status", args);
  }

  async getCustomerReturnsCount(customerId: string, days = 90): Promise<number> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(
      tools,
      "helpdesk_customer_returns",
      { customer: customerId, days },
      [
        [["customer", "customer_id"], customerId],
        [["days", "window_days"], days],
      ]
    );
    const raw = await this.world.callTool<unknown>("helpdesk_customer_returns", args);
    if (typeof raw === "number") return raw;
    const res = unwrapWorldData(raw);
    if (typeof res.count === "number") return res.count;
    if (typeof res.total === "number") return res.total;
    if (Array.isArray(res.returns)) return res.returns.length;
    if (Array.isArray(res.tickets)) return res.tickets.length;
    if (Array.isArray(res.items)) return res.items.length;
    return 0;
  }

  async findOrders(query: { customer?: string; email?: string }): Promise<string[]> {
    const tools = await this.ensureTools();
    const queries = Array.from(new Set([query.email, query.customer].filter((q): q is string => Boolean(q && q.trim()))));
    for (const q of queries) {
      const args = mapArgsBySchema(tools, "payments_find_orders", { query: q }, [
        [["query"], q],
        [["email", "customer_email"], query.email],
        [["customer", "customer_id"], query.customer ?? query.email],
      ]);
      const raw = await this.world.callTool<unknown>("payments_find_orders", args);
      const res = unwrapWorldData(raw);
      const list = (res.orders ?? res.order_ids ?? res.items ?? []) as Array<
        string | { order_id?: string; id?: string }
      >;
      const ids = list
        .map((o) => (typeof o === "string" ? o : o.order_id ?? o.id ?? ""))
        .filter(Boolean);
      if (ids.length > 0) return ids;
    }
    return [];
  }

  async getOrder(orderId: string): Promise<NormalizedOrder | null> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(tools, "payments_get_order", { order_id: orderId }, [
      [["order_id", "id"], orderId],
    ]);
    try {
      const raw = await this.world.callTool<unknown>("payments_get_order", args);
      const unwrapped = unwrapWorldData(raw);
      const orderObj = (unwrapped.order as Record<string, unknown> | undefined) ?? unwrapped;
      const rawLinesVal =
        orderObj.lines ??
        orderObj.items ??
        orderObj.line_items ??
        unwrapped.lines ??
        [];
      const rawLines = (
        Array.isArray(rawLinesVal)
          ? rawLinesVal
          : typeof rawLinesVal === "object" && rawLinesVal !== null
            ? Object.values(rawLinesVal)
            : []
      ) as Array<Record<string, unknown>>;

      const allLines: OrderLineInfo[] = rawLines.map((l, idx) => {
        const rawKit = (l.kit_parts ?? l.parts ?? []) as Array<Record<string, unknown>>;
        const kit_parts: KitPartInfo[] = rawKit.map((kp) => ({
          name: String(kp.name ?? kp.title ?? kp.part ?? ""),
          list_price_cents: toCents(kp.list_price_cents ?? kp.list_price ?? kp.price),
        }));
        const paid = toCents(l.paid_cents ?? l.paid ?? l.price_paid);
        const refunded = toCents(l.refunded_cents ?? l.refunded);
        const credited = toCents(l.credited_cents ?? l.credited);
        const remaining =
          l.remaining_cents !== undefined || l.remaining !== undefined
            ? toCents(l.remaining_cents ?? l.remaining)
            : Math.max(0, paid - refunded - credited);

        return {
          line_id: String(l.line_id ?? l.id ?? `line-${idx}`),
          sku: String(l.sku ?? l.item_sku ?? l.line_id ?? l.id ?? `line-${idx}`),
          item_name: String(l.name ?? l.item_name ?? l.title ?? l.sku ?? "item"),
          paid_cents: paid,
          list_price_cents: toCents(l.list_price_cents ?? l.list_price ?? paid),
          refunded_cents: refunded + credited,
          remaining_cents: remaining,
          final_sale: Boolean(l.final_sale),
          kit_parts,
        };
      });

      const shipLine = allLines.find((l) => l.line_id.toUpperCase() === "SHIP");
      const lines = allLines.filter((l) => l.line_id.toUpperCase() !== "SHIP");
      const shippingFeeCents = shipLine
        ? shipLine.remaining_cents > 0
          ? shipLine.remaining_cents
          : shipLine.paid_cents
        : toCents(orderObj.shipping_fee_cents ?? orderObj.shipping_fee);

      const deliveryDate = String(
        orderObj.delivered_on ?? orderObj.delivery_date ?? orderObj.delivered_at ?? ""
      );
      if (lines.length === 0 || !deliveryDate) {
        log.warn("payments_get_order missing item lines or delivery date", {
          order_id: orderId,
          lines_count: lines.length,
          delivery_date: deliveryDate,
          keys: Object.keys(orderObj),
          rawPreview: JSON.stringify(raw).slice(0, 400),
        });
      }

      return {
        order_id: String(orderObj.order_id ?? orderObj.id ?? orderId),
        customer_id: String(orderObj.customer_id ?? orderObj.customer ?? ""),
        customer_email: String(orderObj.customer_email ?? orderObj.email ?? ""),
        delivery_date: deliveryDate,
        shipping_fee_cents: shippingFeeCents,
        gift: Boolean(orderObj.gift),
        dispute_open: Boolean(orderObj.dispute_open),
        lines,
      };
    } catch (err) {
      log.warn("payments_get_order failed or not found", {
        order_id: orderId,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  async issueLabel(
    orderId: string,
    lineId: string,
    free: boolean,
    idempotencyKey: string
  ): Promise<void> {
    const tools = await this.ensureTools();
    if (!tools.has("payments_label")) return;
    const args = mapArgsBySchema(
      tools,
      "payments_label",
      { order_id: orderId, line_id: lineId, free, idempotency_key: idempotencyKey },
      [
        [["order_id"], orderId],
        [["line_id"], lineId],
        [["free", "is_free"], free],
        [["idempotency_key"], idempotencyKey],
      ]
    );
    await this.world.callTool("payments_label", args);
  }

  async issueRefund(
    orderId: string,
    lineId: string,
    amountCents: number,
    reason: string,
    idempotencyKey: string
  ): Promise<void> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(
      tools,
      "payments_refund",
      {
        order_id: orderId,
        line_id: lineId,
        reason,
        idempotency_key: idempotencyKey,
      },
      [
        [["order_id"], orderId],
        [["line_id"], lineId],
        [["amount_cents", "amount"], amountCents],
        [["reason"], reason],
        [["idempotency_key"], idempotencyKey],
      ]
    );
    await this.world.callTool("payments_refund", args);
  }

  async issueCredit(
    orderId: string,
    lineId: string,
    customerId: string,
    amountCents: number,
    reason: string,
    idempotencyKey: string
  ): Promise<void> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(
      tools,
      "payments_credit",
      {
        order_id: orderId,
        line_id: lineId,
        reason,
        idempotency_key: idempotencyKey,
      },
      [
        [["order_id"], orderId],
        [["line_id"], lineId],
        [["customer_id", "customer"], customerId],
        [["amount_cents", "amount"], amountCents],
        [["reason"], reason],
        [["idempotency_key"], idempotencyKey],
      ]
    );
    await this.world.callTool("payments_credit", args);
  }

  async issueExchange(
    orderId: string,
    lineId: string,
    sku: string,
    idempotencyKey: string
  ): Promise<{ ok: boolean; outOfStock: boolean }> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(
      tools,
      "payments_exchange",
      {
        order_id: orderId,
        line_id: lineId,
        sku,
        idempotency_key: idempotencyKey,
      },
      [
        [["order_id"], orderId],
        [["line_id"], lineId],
        [["sku"], sku],
        [["idempotency_key"], idempotencyKey],
      ]
    );
    try {
      const raw = await this.world.callTool<unknown>("payments_exchange", args);
      const res = unwrapWorldData(raw);
      if (res.out_of_stock === true || res.status === "out_of_stock") {
        return { ok: false, outOfStock: true };
      }
      return { ok: true, outOfStock: false };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("out_of_stock")) {
        return { ok: false, outOfStock: true };
      }
      throw err;
    }
  }

  async issueReplacement(
    orderId: string,
    lineId: string,
    idempotencyKey: string
  ): Promise<{ ok: boolean; outOfStock: boolean }> {
    const tools = await this.ensureTools();
    const args = mapArgsBySchema(
      tools,
      "payments_replacement",
      { order_id: orderId, line_id: lineId, idempotency_key: idempotencyKey },
      [
        [["order_id"], orderId],
        [["line_id"], lineId],
        [["idempotency_key"], idempotencyKey],
      ]
    );
    try {
      const raw = await this.world.callTool<unknown>("payments_replacement", args);
      const res = unwrapWorldData(raw);
      if (res.out_of_stock === true || res.status === "out_of_stock") {
        return { ok: false, outOfStock: true };
      }
      return { ok: true, outOfStock: false };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("out_of_stock")) {
        return { ok: false, outOfStock: true };
      }
      throw err;
    }
  }

  async requestApproval(params: {
    subject: string;
    amountCents: number;
    summary: string;
    idempotencyKey: string;
  }): Promise<string> {
    const tools = await this.ensureTools();
    // Guide quirk: channel name must be "refund-approvals" WITHOUT #
    const args = mapArgsBySchema(
      tools,
      "teamchat_request_approval",
      {
        channel: "refund-approvals",
        subject: params.subject,
        idempotency_key: params.idempotencyKey,
      },
      [
        [["channel"], "refund-approvals"],
        [["subject", "title"], params.subject],
        [["amount_cents", "amount"], params.amountCents],
        [["summary", "reason", "text", "description"], params.summary],
        [["idempotency_key"], params.idempotencyKey],
      ]
    );
    const raw = await this.world.callTool<unknown>("teamchat_request_approval", args);
    const res = unwrapWorldData(raw);
    const approvalId = res.approval_id ?? res.id;
    if (!approvalId || typeof approvalId !== "string") {
      throw new Error(`teamchat_request_approval missing approval_id: ${JSON.stringify(res)}`);
    }
    return approvalId;
  }
}
