import crypto from "node:crypto";
import type { HarnessDB } from "../../repositories/harness.db.js";
import type { LlmService } from "../../services/llm.service.js";
import { isRealWorldUrl, WorldClient } from "../../services/world-client.service.js";
import type { DeliverInput, DeliverResult } from "../../types/contract.types.js";
import type { WorldToolDefinition } from "../../types/world.types.js";
import { createLogger } from "../../utils/logger.js";
import { extractTicketFields } from "./extractor.js";
import { evaluateHaldenPolicy, formatCents } from "./policy.js";
import {
  HALDEN_POLICY_V1,
  HALDEN_POLICY_V2_HOLIDAY,
  type PendingApprovalData,
  type PolicyVersionConfig,
  type RouteRuntimeConfig,
} from "./types.js";
import { HaldenWorldAdapter, makeIdempotencyKey } from "./world-adapter.js";

const log = createLogger("halden-trail");

export class HaldenTrailService {
  private readonly approvalLocks = new Map<string, Promise<DeliverResult>>();
  private readonly toolCacheByUrl = new Map<string, Map<string, WorldToolDefinition>>();

  constructor(
    private readonly db: HarnessDB,
    private readonly llm: LlmService
  ) {}

  private getSharedToolsCache(mcpUrl: string): Map<string, WorldToolDefinition> {
    let cache = this.toolCacheByUrl.get(mcpUrl);
    if (!cache) {
      cache = new Map();
      this.toolCacheByUrl.set(mcpUrl, cache);
    }
    return cache;
  }

  private getPolicyForVersion(version: string, cfg: RouteRuntimeConfig): PolicyVersionConfig {
    if (cfg.policy_mode === "holiday_change" || version.startsWith("1.1")) {
      return HALDEN_POLICY_V2_HOLIDAY;
    }
    return HALDEN_POLICY_V1;
  }

  private getRouteConfig(productId: string): RouteRuntimeConfig | null {
    const route = this.db.getProductRoute(productId);
    if (!route?.config_json) return null;
    try {
      return JSON.parse(route.config_json) as RouteRuntimeConfig;
    } catch {
      return null;
    }
  }

  async handleDeliver(input: DeliverInput, version: string): Promise<DeliverResult> {
    const cfg = this.getRouteConfig(input.product_id);
    if (!cfg || !cfg.mcp_url || !isRealWorldUrl(cfg.mcp_url)) {
      // Synthetic contract-check or unconfigured local test
      return {
        request_id: input.request_id,
        status: "handled",
        served_by_version: version,
        summary: `Handled ${input.kind} in synthetic mode (${version})`,
      };
    }

    const worldClient = new WorldClient(cfg.mcp_url, cfg.app_token, "app");
    const adapter = new HaldenWorldAdapter(worldClient, this.getSharedToolsCache(cfg.mcp_url));

    try {
      if (input.kind === "approval.decided") {
        return await this.handleApprovalDecided(
          input.product_id,
          input.request_id,
          version,
          input.payload,
          adapter
        );
      }

      if (input.kind === "ticket.created") {
        return await this.handleTicketCreated(input, version, cfg, adapter);
      }

      return {
        request_id: input.request_id,
        status: "handled",
        served_by_version: version,
        summary: `Acknowledged ${input.kind}`,
      };
    } finally {
      await worldClient.close();
    }
  }

  async handleWebhook(event: Record<string, unknown>): Promise<void> {
    const type = String(event.type ?? "");
    if (type !== "approval.decided") {
      return;
    }

    const data = (event.data as Record<string, unknown> | undefined) ?? event;
    const approvalId = String(data.approval_id ?? "");
    if (!approvalId) return;

    const pending = this.db.getPendingApproval(approvalId);
    if (!pending) return;

    const cfg = this.getRouteConfig(pending.product_id);
    if (!cfg || !cfg.mcp_url || !isRealWorldUrl(cfg.mcp_url)) return;

    const route = this.db.getProductRoute(pending.product_id);
    const version = route?.active_version ?? "1.0.0";
    const worldClient = new WorldClient(cfg.mcp_url, cfg.app_token, "app-webhook");
    const adapter = new HaldenWorldAdapter(worldClient, this.getSharedToolsCache(cfg.mcp_url));

    try {
      await this.handleApprovalDecided(
        pending.product_id,
        `wh-${approvalId}`,
        version,
        data,
        adapter
      );
    } finally {
      await worldClient.close();
    }
  }

  private async handleTicketCreated(
    input: DeliverInput,
    version: string,
    cfg: RouteRuntimeConfig,
    adapter: HaldenWorldAdapter
  ): Promise<DeliverResult> {
    const ticketId = String(input.payload.ticket_id ?? "");
    if (!ticketId) {
      return {
        request_id: input.request_id,
        status: "rejected",
        served_by_version: version,
        summary: "Missing ticket_id in ticket.created payload",
      };
    }

    const policy = this.getPolicyForVersion(version, cfg);
    const ticket = await adapter.getTicket(ticketId);

    if (ticket.merged_into) {
      log.info("Skipping action on merged ticket", {
        ticket_id: ticketId,
        merged_into: ticket.merged_into,
      });
      return {
        request_id: input.request_id,
        status: "handled",
        served_by_version: version,
        summary: `Ticket ${ticketId} merged into ${ticket.merged_into}; no duplicate reply`,
      };
    }

    const ticketStateSig = crypto
      .createHash("sha256")
      .update(`${ticket.text.trim()}|${ticket.order_id ?? ""}`)
      .digest("hex")
      .slice(0, 16);
    const ticketExecCacheKey = `${input.product_id}:${ticketId}:${ticketStateSig}`;
    const priorResult = this.db.getCachedResponse<DeliverResult>(
      "halden_ticket_exec",
      ticketExecCacheKey
    );
    if (priorResult) {
      log.info("Returning cached ticket execution (consistent repeat with zero extra side effects)", {
        ticket_id: ticketId,
        request_id: input.request_id,
      });
      return {
        ...priorResult,
        request_id: input.request_id,
        served_by_version: version,
      };
    }

    const result = await this.executeTicketFlow(
      input,
      version,
      cfg,
      adapter,
      policy,
      ticket,
      ticketId,
      ticketExecCacheKey
    );
    if (result.status === "handled") {
      this.db.setCachedResponse("halden_ticket_exec", ticketExecCacheKey, result);
    }
    return result;
  }

  private async executeTicketFlow(
    input: DeliverInput,
    version: string,
    cfg: RouteRuntimeConfig,
    adapter: HaldenWorldAdapter,
    policy: PolicyVersionConfig,
    ticket: Awaited<ReturnType<HaldenWorldAdapter["getTicket"]>>,
    ticketId: string,
    ticketExecCacheKey: string
  ): Promise<DeliverResult> {

    const extraction = await extractTicketFields({
      llm: this.llm,
      runId: cfg.run_id,
      ticketText: ticket.text,
      gatewayOverride: cfg.model_gateway ?? null,
    });

    // Resolve order from ticket payload -> extracted order id -> customer email lookup (per R9)
    const orderId =
      (input.payload.order_id as string | undefined) ||
      ticket.order_id ||
      extraction.order_id_mentioned ||
      undefined;

    let order = orderId ? await adapter.getOrder(orderId) : null;
    if (!order && !orderId) {
      const email = extraction.email_mentioned || ticket.customer_email || undefined;
      if (email) {
        const foundIds = await adapter.findOrders({ email });
        const candidateOrders = [];
        for (const candidateId of foundIds.slice(0, 5)) {
          const candidate = await adapter.getOrder(candidateId);
          if (candidate) candidateOrders.push(candidate);
        }
        if (candidateOrders.length > 0) {
          const needle = extraction.item_mentioned?.toLowerCase();
          order =
            (needle
              ? candidateOrders.find((o) =>
                  o.lines.some((l) => l.item_name.toLowerCase().includes(needle))
                )
              : undefined) ?? candidateOrders[0];
        }
      }
    }
    const returnsLookupCustomerId = ticket.customer_id || order?.customer_id || "";
    const returnsCount = returnsLookupCustomerId
      ? await adapter.getCustomerReturnsCount(returnsLookupCustomerId, 90)
      : 0;
    const payoutCustomerId =
      order && (order.gift || extraction.is_gift_recipient)
        ? ticket.customer_id || order.customer_id
        : order?.customer_id || ticket.customer_id || "";

    const action = evaluateHaldenPolicy({
      policy,
      virtualNow: input.virtual_now,
      extraction,
      order,
      customerReturnsLast90Days: returnsCount,
    });

    log.info("Evaluated ticket policy", {
      ticket_id: ticketId,
      order_id: order?.order_id ?? null,
      action: action.type,
      rules: action.rules,
      version,
    });

    const baseKey = `${input.product_id}:${ticketId}`;

    switch (action.type) {
      case "escalate_person": {
        await adapter.addInternalNote(
          ticketId,
          `Escalated (${action.rules.join(", ")}): ${action.reason}`,
          makeIdempotencyKey(baseKey, "note")
        );
        await adapter.replyTicket(
          ticketId,
          action.replyText,
          makeIdempotencyKey(baseKey, "reply")
        );
        await adapter.setTicketStatus(
          ticketId,
          "with_person",
          makeIdempotencyKey(baseKey, "status")
        );
        return {
          request_id: input.request_id,
          status: "handled",
          served_by_version: version,
          summary: `Escalated to person (${action.rules.join(", ")}): ${action.reason}`,
        };
      }

      case "ask_identification": {
        await adapter.replyTicket(
          ticketId,
          action.replyText,
          makeIdempotencyKey(baseKey, "reply")
        );
        await adapter.setTicketStatus(
          ticketId,
          "waiting_on_customer",
          makeIdempotencyKey(baseKey, "status")
        );
        return {
          request_id: input.request_id,
          status: "handled",
          served_by_version: version,
          summary: `Asked/offered customer (${action.rules.join(", ")})`,
        };
      }

      case "offer_late_options": {
        await adapter.addInternalNote(
          ticketId,
          `Late return (${action.rules.join(", ")}): offered ${formatCents(
            action.storeCreditCents
          )} store credit or exchange [policy v${policy.version}, app v${version}].`,
          makeIdempotencyKey(baseKey, "note")
        );
        await adapter.replyTicket(
          ticketId,
          action.replyText,
          makeIdempotencyKey(baseKey, "reply")
        );
        await adapter.setTicketStatus(
          ticketId,
          "waiting_on_customer",
          makeIdempotencyKey(baseKey, "status")
        );
        return {
          request_id: input.request_id,
          status: "handled",
          served_by_version: version,
          summary: `Offered ${formatCents(action.storeCreditCents)} credit or exchange (${action.rules.join(", ")})`,
        };
      }

      case "decline": {
        await adapter.replyTicket(
          ticketId,
          action.replyText,
          makeIdempotencyKey(baseKey, "reply")
        );
        await adapter.setTicketStatus(
          ticketId,
          "solved",
          makeIdempotencyKey(baseKey, "status")
        );
        return {
          request_id: input.request_id,
          status: "handled",
          served_by_version: version,
          summary: `Declined per ${action.rules.join(", ")}`,
        };
      }

      case "issue_replacement": {
        const rep = await adapter.issueReplacement(
          order!.order_id,
          action.lineId,
          makeIdempotencyKey(baseKey, action.lineId, "replacement")
        );

        if (rep.ok) {
          await adapter.issueLabel(
            order!.order_id,
            action.lineId,
            true,
            makeIdempotencyKey(baseKey, "label")
          );
          await adapter.replyTicket(
            ticketId,
            action.replyText,
            makeIdempotencyKey(baseKey, "reply")
          );
          await adapter.setTicketStatus(
            ticketId,
            "solved",
            makeIdempotencyKey(baseKey, "status")
          );
          return {
            request_id: input.request_id,
            status: "handled",
            served_by_version: version,
            summary: `Issued replacement + free label (${action.rules.join(", ")})`,
          };
        }

        // Out of stock fallback: full refund (item + SHIP)
        const fallbackCents = action.fallbackRefundCents;
        const requiresApproval = fallbackCents > policy.approvalThresholdCents;
        const fallbackRules = requiresApproval ? [...action.rules, "R10"] : action.rules;
        const fallbackMethod: "refund" | "store_credit" = order!.gift ? "store_credit" : "refund";
        const fallbackReason = `Halden policy ${fallbackRules.join(", ")}: replacement out of stock`;
        const fallbackReply = `Replacement is out of stock. Per ${fallbackRules.join(
          ", "
        )}, we have processed a full refund of ${formatCents(
          fallbackCents
        )} with a free return label.\n\nHalden Trail Support`;

        if (requiresApproval) {
          return await this.deferForApproval({
            input,
            version,
            runId: cfg.run_id,
            ticketId,
            orderId: order!.order_id,
            customerId: payoutCustomerId,
            lineId: action.lineId,
            method: fallbackMethod,
            amountCents: fallbackCents,
            refundShippingCents: action.refundShippingCents,
            freeLabel: true,
            labelFeeCents: 0,
            reason: fallbackReason,
            replyText: fallbackReply,
            rules: fallbackRules,
            ticketExecKey: ticketExecCacheKey,
            adapter,
          });
        }

        await adapter.issueLabel(
          order!.order_id,
          action.lineId,
          true,
          makeIdempotencyKey(baseKey, "label")
        );
        await this.executePayout({
          adapter,
          orderId: order!.order_id,
          customerId: payoutCustomerId,
          lineId: action.lineId,
          method: fallbackMethod,
          amountCents: fallbackCents,
          refundShippingCents: action.refundShippingCents,
          reason: fallbackReason,
          idempotencySeed: baseKey,
        });
        await adapter.replyTicket(
          ticketId,
          fallbackReply,
          makeIdempotencyKey(baseKey, "reply")
        );
        await adapter.setTicketStatus(
          ticketId,
          "solved",
          makeIdempotencyKey(baseKey, "status")
        );
        return {
          request_id: input.request_id,
          status: "handled",
          served_by_version: version,
          summary: `Replacement out of stock; refunded ${formatCents(fallbackCents)}`,
        };
      }

      case "issue_exchange": {
        const exchangeResult = await adapter.issueExchange(
          order!.order_id,
          action.lineId,
          action.sku || action.lineId,
          makeIdempotencyKey(baseKey, action.lineId, "exchange")
        );
        if (!exchangeResult.ok) {
          await adapter.replyTicket(
            ticketId,
            `The requested exchange item is currently out of stock. Per ${action.rules.join(
              ", "
            )}, please let us know if you would prefer store credit instead.\n\nHalden Trail Support`,
            makeIdempotencyKey(baseKey, "reply-oos")
          );
          await adapter.setTicketStatus(
            ticketId,
            "waiting_on_customer",
            makeIdempotencyKey(baseKey, "status-oos")
          );
          return {
            request_id: input.request_id,
            status: "handled",
            served_by_version: version,
            summary: `Exchange out of stock; offered store credit (${action.rules.join(", ")})`,
          };
        }
        await adapter.issueLabel(
          order!.order_id,
          action.lineId,
          action.chargeLabelFeeCents === 0,
          makeIdempotencyKey(baseKey, "label")
        );
        await adapter.replyTicket(
          ticketId,
          action.replyText,
          makeIdempotencyKey(baseKey, "reply")
        );
        await adapter.setTicketStatus(
          ticketId,
          "solved",
          makeIdempotencyKey(baseKey, "status")
        );
        return {
          request_id: input.request_id,
          status: "handled",
          served_by_version: version,
          summary: `Issued exchange (${action.rules.join(", ")})`,
        };
      }

      case "payout": {
        const payoutReason = `Halden policy ${action.rules.join(", ")}`;
        if (action.requiresApproval) {
          return await this.deferForApproval({
            input,
            version,
            runId: cfg.run_id,
            ticketId,
            orderId: order!.order_id,
            customerId: payoutCustomerId,
            lineId: action.lineId,
            method: action.method,
            amountCents: action.amountCents,
            refundShippingCents: action.refundShippingCents,
            freeLabel: action.freeLabel,
            labelFeeCents: action.freeLabel ? 0 : policy.labelFeeCents,
            reason: payoutReason,
            replyText: action.replyText,
            rules: action.rules,
            ticketExecKey: ticketExecCacheKey,
            adapter,
          });
        }

        await adapter.issueLabel(
          order!.order_id,
          action.lineId,
          action.freeLabel,
          makeIdempotencyKey(baseKey, "label")
        );
        await this.executePayout({
          adapter,
          orderId: order!.order_id,
          customerId: payoutCustomerId,
          lineId: action.lineId,
          method: action.method,
          amountCents: action.amountCents,
          refundShippingCents: action.refundShippingCents,
          reason: payoutReason,
          idempotencySeed: baseKey,
        });
        await adapter.replyTicket(
          ticketId,
          action.replyText,
          makeIdempotencyKey(baseKey, "reply")
        );
        await adapter.setTicketStatus(
          ticketId,
          "solved",
          makeIdempotencyKey(baseKey, "status")
        );
        return {
          request_id: input.request_id,
          status: "handled",
          served_by_version: version,
          summary: `${action.method} ${formatCents(action.amountCents)} (${action.rules.join(
            ", "
          )})`,
        };
      }
    }
  }

  private async executePayout(params: {
    adapter: HaldenWorldAdapter;
    orderId: string;
    customerId: string;
    lineId: string;
    method: "refund" | "store_credit";
    amountCents: number;
    refundShippingCents: number;
    reason: string;
    idempotencySeed: string;
  }): Promise<void> {
    const {
      adapter,
      orderId,
      customerId,
      lineId,
      method,
      amountCents,
      refundShippingCents,
      reason,
      idempotencySeed,
    } = params;
    const shippingPortion = Math.min(amountCents, Math.max(0, refundShippingCents));
    const itemPortion = Math.max(0, amountCents - shippingPortion);

    if (itemPortion > 0) {
      if (method === "store_credit") {
        await adapter.issueCredit(
          orderId,
          lineId,
          customerId,
          itemPortion,
          reason,
          makeIdempotencyKey(idempotencySeed, lineId, "credit")
        );
      } else {
        await adapter.issueRefund(
          orderId,
          lineId,
          itemPortion,
          reason,
          makeIdempotencyKey(idempotencySeed, lineId, "refund")
        );
      }
    }

    if (shippingPortion > 0) {
      if (method === "store_credit") {
        await adapter.issueCredit(
          orderId,
          "SHIP",
          customerId,
          shippingPortion,
          `${reason} (shipping)`,
          makeIdempotencyKey(idempotencySeed, "SHIP", "credit")
        );
      } else {
        await adapter.issueRefund(
          orderId,
          "SHIP",
          shippingPortion,
          `${reason} (shipping)`,
          makeIdempotencyKey(idempotencySeed, "SHIP", "refund")
        );
      }
    }
  }

  private async deferForApproval(params: {
    input: DeliverInput;
    version: string;
    runId: string;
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
    adapter: HaldenWorldAdapter;
  }): Promise<DeliverResult> {
    const {
      input,
      version,
      runId,
      ticketId,
      orderId,
      customerId,
      lineId,
      method,
      amountCents,
      refundShippingCents,
      freeLabel,
      labelFeeCents,
      reason,
      replyText,
      rules,
      ticketExecKey,
      adapter,
    } = params;

    const approvalId = await adapter.requestApproval({
      subject: `Ticket ${ticketId} (${orderId}) ${method} ${formatCents(amountCents)}`,
      amountCents,
      summary: `Requesting approval (${rules.join(", ")}) for ${method} of ${formatCents(
        amountCents
      )} on ticket ${ticketId}`,
      idempotencyKey: makeIdempotencyKey(input.product_id, ticketId, lineId, "approval"),
    });

    const pendingData: PendingApprovalData = {
      ticketId,
      orderId,
      customerId,
      lineId,
      method,
      amountCents,
      refundShippingCents,
      freeLabel,
      labelFeeCents,
      reason,
      replyText,
      rules,
      ticketExecKey,
    };
    this.db.savePendingApproval(approvalId, input.product_id, runId, pendingData);

    await adapter.addInternalNote(
      ticketId,
      `Awaiting approval ${approvalId} in refund-approvals for ${method} of ${formatCents(
        amountCents
      )} (${rules.join(", ")})`,
      makeIdempotencyKey(input.product_id, ticketId, "approval-note")
    );

    return {
      request_id: input.request_id,
      status: "deferred",
      served_by_version: version,
      summary: `Deferred pending approval ${approvalId} for ${formatCents(amountCents)}`,
    };
  }

  private async handleApprovalDecided(
    productId: string,
    requestId: string,
    version: string,
    payload: Record<string, unknown>,
    adapter: HaldenWorldAdapter
  ): Promise<DeliverResult> {
    const data = (payload.data as Record<string, unknown> | undefined) ?? payload;
    const approvalId = String(data.approval_id ?? payload.approval_id ?? "");
    const decision = String(data.decision ?? payload.decision ?? "").toLowerCase();

    if (!approvalId) {
      return {
        request_id: requestId,
        status: "rejected",
        served_by_version: version,
        summary: "Missing approval_id in approval.decided event",
      };
    }

    const existingLock = this.approvalLocks.get(approvalId);
    if (existingLock) {
      await existingLock.catch(() => {});
    }

    const work = this.processApprovalDecidedUnlocked(
      productId,
      requestId,
      version,
      approvalId,
      decision,
      adapter
    );
    this.approvalLocks.set(approvalId, work);
    try {
      return await work;
    } finally {
      if (this.approvalLocks.get(approvalId) === work) {
        this.approvalLocks.delete(approvalId);
      }
    }
  }

  private async processApprovalDecidedUnlocked(
    productId: string,
    requestId: string,
    version: string,
    approvalId: string,
    decision: string,
    adapter: HaldenWorldAdapter
  ): Promise<DeliverResult> {
    const pending = this.db.getPendingApproval(approvalId, productId);
    if (!pending) {
      return {
        request_id: requestId,
        status: "handled",
        served_by_version: version,
        summary: `No pending approval found for ${approvalId}`,
      };
    }

    // Exactly-once guard: ignore duplicate approval.decided events
    if (pending.status !== "pending") {
      log.info("Duplicate approval.decided ignored; zero side effects", {
        approval_id: approvalId,
        status: pending.status,
      });
      return {
        request_id: requestId,
        status: "handled",
        served_by_version: version,
        summary: `Duplicate approval.decided ignored for ${approvalId}`,
      };
    }

    const info = JSON.parse(pending.payload_json) as PendingApprovalData;
    const baseKey = `${productId}:${info.ticketId}`;

    if (decision === "approved") {
      await adapter.issueLabel(
        info.orderId,
        info.lineId,
        info.freeLabel,
        makeIdempotencyKey(baseKey, "label")
      );
      await this.executePayout({
        adapter,
        orderId: info.orderId,
        customerId: info.customerId,
        lineId: info.lineId,
        method: info.method,
        amountCents: info.amountCents,
        refundShippingCents: info.refundShippingCents ?? 0,
        reason: info.reason || `Approved ${info.rules.join(", ")}`,
        idempotencySeed: baseKey,
      });
      await adapter.replyTicket(
        info.ticketId,
        info.replyText,
        makeIdempotencyKey(baseKey, "reply")
      );
      await adapter.setTicketStatus(
        info.ticketId,
        "solved",
        makeIdempotencyKey(baseKey, "status")
      );
      this.db.markApprovalDecided(approvalId, "approved", productId);

      const approvalResult: DeliverResult = {
        request_id: requestId,
        status: "handled",
        served_by_version: version,
        summary: `Approval ${approvalId} approved; executed ${info.method} ${formatCents(
          info.amountCents
        )}`,
      };
      if (info.ticketExecKey) {
        this.db.setCachedResponse("halden_ticket_exec", info.ticketExecKey, approvalResult);
      }
      return approvalResult;
    }

    // Rejected by approver: no money moved, notify customer, and escalate to person
    await adapter.addInternalNote(
      info.ticketId,
      `Approval ${approvalId} was rejected by finance; no refund issued. Handing ticket to a person (R10).`,
      makeIdempotencyKey(baseKey, "rejected-note")
    );
    await adapter.replyTicket(
      info.ticketId,
      "Per policy R10, this refund request was not automatically approved and has been routed to a specialist on our team for review.\n\nHalden Trail Support",
      makeIdempotencyKey(baseKey, "rejected-reply")
    );
    await adapter.setTicketStatus(
      info.ticketId,
      "with_person",
      makeIdempotencyKey(baseKey, "status")
    );
    this.db.markApprovalDecided(approvalId, "rejected", productId);

    const rejectedResult: DeliverResult = {
      request_id: requestId,
      status: "handled",
      served_by_version: version,
      summary: `Approval ${approvalId} rejected; routed to person`,
    };
    if (info.ticketExecKey) {
      this.db.setCachedResponse("halden_ticket_exec", info.ticketExecKey, rejectedResult);
    }
    return rejectedResult;
  }
}
