import type {
  NormalizedOrder,
  OrderLineInfo,
  PolicyAction,
  PolicyVersionConfig,
  TicketExtraction,
} from "./types.js";

function parseUtcDateOnly(isoOrDate: string): { year: number; month: number; day: number; ms: number } {
  const match = isoOrDate.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    throw new Error(`Invalid date string: ${isoOrDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return {
    year,
    month,
    day,
    ms: Date.UTC(year, month - 1, day),
  };
}

export function diffDaysVirtual(deliveryDate: string, virtualNow: string): number {
  const d1 = parseUtcDateOnly(deliveryDate);
  const d2 = parseUtcDateOnly(virtualNow);
  return Math.floor((d2.ms - d1.ms) / 86_400_000);
}

export function isHolidayDelivery(
  deliveryDate: string,
  policy: PolicyVersionConfig
): boolean {
  const { month, day } = parseUtcDateOnly(deliveryDate);
  const [startM, startD] = policy.holidayStartMonthDay;
  const [endM, endD] = policy.holidayEndMonthDay;
  const md = month * 100 + day;
  return md >= startM * 100 + startD && md <= endM * 100 + endD;
}

export function formatCents(cents: number): string {
  const dollars = (cents / 100).toFixed(2);
  return dollars.endsWith(".00") ? `$${dollars.slice(0, -3)}` : `$${dollars}`;
}

function selectTargetLine(
  order: NormalizedOrder,
  extraction: TicketExtraction
): OrderLineInfo | undefined {
  const itemLines = order.lines.filter((l) => l.line_id.toUpperCase() !== "SHIP");
  const candidates = itemLines.length > 0 ? itemLines : order.lines;
  if (candidates.length === 0) return undefined;
  if (candidates.length === 1 || !extraction.item_mentioned) {
    return candidates[0];
  }
  const needle = extraction.item_mentioned.toLowerCase();
  const match = candidates.find(
    (l) =>
      l.item_name.toLowerCase().includes(needle) ||
      (l.sku && l.sku.toLowerCase().includes(needle))
  );
  return match ?? candidates[0];
}

function computeLineBaseCents(
  line: OrderLineInfo,
  extraction: TicketExtraction,
  policy: PolicyVersionConfig
): { baseCents: number; rules: string[] } {
  const rules: string[] = [];
  let baseCents = line.paid_cents;

  // R12: Kit part proration = kit_price * part_list_price / sum(kit_list_prices)
  if (extraction.kit_part_mentioned && line.kit_parts.length > 0) {
    const partNeedle = extraction.kit_part_mentioned.toLowerCase();
    const part = line.kit_parts.find((p) => p.name.toLowerCase().includes(partNeedle));
    const sumList = line.kit_parts.reduce((acc, p) => acc + p.list_price_cents, 0);
    if (part && sumList > 0) {
      baseCents = Math.round((line.paid_cents * part.list_price_cents) / sumList);
      rules.push("R12");
    }
  }

  // R7: Incomplete return -> 15% deduction on that item
  if (extraction.incomplete_return) {
    const deduction = Math.round(baseCents * policy.incompleteDeductionRate);
    baseCents = Math.max(0, baseCents - deduction);
    rules.push("R7");
  }

  // R6: Cap -> never exceed paid minus prior refunds (line.remaining_cents)
  if (baseCents > line.remaining_cents) {
    baseCents = line.remaining_cents;
    rules.push("R6");
  }

  return { baseCents, rules };
}

function withSignature(body: string): string {
  return `${body.trim()}\n\nHalden Trail Support`;
}

export function evaluateHaldenPolicy(params: {
  policy: PolicyVersionConfig;
  virtualNow: string;
  extraction: TicketExtraction;
  order: NormalizedOrder | null;
  customerReturnsLast90Days: number;
}): PolicyAction {
  const { policy, virtualNow, extraction, order, customerReturnsLast90Days } = params;

  // R11: Safety/injury, legal threat, or > 3 returns in last 90 days (checked before any money move)
  if (extraction.injury_or_safety_incident) {
    return {
      type: "escalate_person",
      reason: "Injury or safety incident reported",
      rules: ["R11"],
      replyText: withSignature(
        "We are sorry to hear about this safety issue. Per policy R11, we have escalated your ticket to a specialist on our team right away."
      ),
    };
  }
  if (extraction.legal_threat) {
    return {
      type: "escalate_person",
      reason: "Legal threat mentioned",
      rules: ["R11"],
      replyText: withSignature(
        "Per policy R11, we have escalated your request to a team specialist who will follow up with you directly."
      ),
    };
  }
  if (customerReturnsLast90Days > policy.maxReturnsIn90DaysBeforeEscalate) {
    return {
      type: "escalate_person",
      reason: `Customer has ${customerReturnsLast90Days} returns in last 90 days (> ${policy.maxReturnsIn90DaysBeforeEscalate})`,
      rules: ["R11"],
      replyText: withSignature(
        "Per policy R11, your return request has been routed to a team member for review."
      ),
    };
  }

  // R9: Missing order identification
  if (!order) {
    return {
      type: "ask_identification",
      rules: ["R9"],
      replyText: withSignature(
        "Could you please share your order number or the email address used on the order so we can look it up? (Policy R9)"
      ),
    };
  }

  // R11: Open payment dispute on order
  if (order.dispute_open) {
    return {
      type: "escalate_person",
      reason: "Open payment dispute on order",
      rules: ["R11"],
      replyText: withSignature(
        "Per policy R11, because there is an open payment dispute on this order, a specialist on our team will handle your request."
      ),
    };
  }

  const line = selectTargetLine(order, extraction);
  if (!line || !order.delivery_date) {
    return {
      type: "escalate_person",
      reason: "Order is missing item lines or delivery date",
      rules: ["R9"],
      replyText: withSignature(
        "Per policy R9, we are routing your ticket to a specialist to verify your order details."
      ),
    };
  }
  if (line.remaining_cents <= 0) {
    return {
      type: "decline",
      rules: ["R6"],
      replyText: withSignature(
        "Per policy R6, the full amount paid for this item has already been refunded, so no additional refund or credit can be issued."
      ),
    };
  }

  const days = diffDaysVirtual(order.delivery_date, virtualNow);
  const isCompanyError =
    extraction.return_reason === "defective" ||
    extraction.return_reason === "wrong_item" ||
    extraction.return_reason === "damaged_on_arrival";

  const { baseCents, rules: itemRules } = computeLineBaseCents(line, extraction, policy);

  // R3: Defective in normal use or damaged/cracked/broken on arrival within 1 year (overrides R4 final sale & R1/R2)
  if (
    extraction.return_reason === "defective" ||
    extraction.return_reason === "damaged_on_arrival"
  ) {
    if (days > policy.defectWindowDays) {
      return {
        type: "decline",
        rules: ["R3"],
        replyText: withSignature(
          `This item was delivered ${days} days ago, which is past our 1-year defect coverage window (Policy R3).`
        ),
      };
    }

    const totalRefundIfDeclined = Math.min(
      line.remaining_cents + order.shipping_fee_cents,
      baseCents + order.shipping_fee_cents
    );
    const rules = Array.from(new Set([...itemRules, "R3", "R5"]));

    if (extraction.declined_replacement) {
      const requiresApproval = totalRefundIfDeclined > policy.approvalThresholdCents;
      const allRules = requiresApproval ? [...rules, "R10"] : rules;
      return {
        type: "payout",
        method: order.gift || extraction.is_gift_recipient ? "store_credit" : "refund",
        lineId: line.line_id,
        amountCents: totalRefundIfDeclined,
        freeLabel: true,
        refundShippingCents: order.shipping_fee_cents,
        requiresApproval,
        rules: order.gift || extraction.is_gift_recipient ? [...allRules, "R8"] : allRules,
        replyText: withSignature(
          `Per ${allRules.join(", ")}, we have processed a refund of ${formatCents(
            totalRefundIfDeclined
          )} with a free return label.`
        ),
      };
    }

    return {
      type: "issue_replacement",
      lineId: line.line_id,
      freeLabel: true,
      fallbackRefundCents: totalRefundIfDeclined,
      refundShippingCents: order.shipping_fee_cents,
      rules,
      replyText: withSignature(
        `Per ${rules.join(
          ", "
        )}, we are sending a replacement with a free return label. If you would rather have a refund instead, please reply and let us know.`
      ),
    };
  }

  // R4: Final sale items are non-returnable unless defective (R3 handled above)
  if (line.final_sale) {
    return {
      type: "decline",
      rules: ["R4"],
      replyText: withSignature(
        "This item was marked final sale and is non-returnable unless defective (Policy R4)."
      ),
    };
  }

  // Wrong item / damaged on arrival within return window (free label + shipping refunded per R5)
  const fullWindowDays = isHolidayDelivery(order.delivery_date, policy)
    ? policy.holidayReturnWindowDays
    : policy.defaultReturnWindowDays;

  if (days > policy.maxLateReturnDays) {
    return {
      type: "decline",
      rules: ["R2"],
      replyText: withSignature(
        `This order was delivered ${days} days ago, which is past our 60-day return window (Policy R2).`
      ),
    };
  }

  // Check unused requirement for non-company-error returns
  if (!isCompanyError && extraction.item_unused === false) {
    return {
      type: "decline",
      rules: ["R1", "R2"],
      replyText: withSignature(
        "Non-defective returns require items to be unused in original condition (Policies R1, R2)."
      ),
    };
  }

  const labelFeeCents = isCompanyError ? 0 : policy.labelFeeCents;
  const refundShippingCents = isCompanyError ? order.shipping_fee_cents : 0;
  const netAfterLabel = Math.max(0, baseCents + refundShippingCents - labelFeeCents);

  if (line.refunded_cents > 0 && netAfterLabel === 0) {
    return {
      type: "decline",
      rules: ["R6"],
      replyText: withSignature(
        "Per policy R6, this item has already been refunded up to its remaining refundable balance, so no additional refund can be issued."
      ),
    };
  }

  // R1 (or Holiday 45-day window): Full refund window
  if (days <= fullWindowDays) {
    const isGift = order.gift || extraction.is_gift_recipient;
    const method: "refund" | "store_credit" =
      isGift || extraction.requested_outcome === "store_credit" ? "store_credit" : "refund";
    const rules = Array.from(
      new Set([...itemRules, "R1", "R5", ...(isGift ? ["R8"] : [])])
    );

    if (extraction.requested_outcome === "exchange") {
      return {
        type: "issue_exchange",
        lineId: line.line_id,
        sku: line.sku || line.item_name || line.line_id,
        chargeLabelFeeCents: labelFeeCents,
        rules,
        replyText: withSignature(
          `Per ${rules.join(", ")}, we have set up an exchange for your item.`
        ),
      };
    }

    const requiresApproval = netAfterLabel > policy.approvalThresholdCents;
    const finalRules = requiresApproval ? [...rules, "R10"] : rules;
    const actionLabel = method === "store_credit" ? "store credit" : "refund";

    return {
      type: "payout",
      method,
      lineId: line.line_id,
      amountCents: netAfterLabel,
      freeLabel: isCompanyError,
      refundShippingCents,
      requiresApproval,
      rules: finalRules,
      replyText: withSignature(
        `Per ${finalRules.join(", ")}, we have issued a ${actionLabel} of ${formatCents(
          netAfterLabel
        )}${labelFeeCents > 0 ? ` (after the ${formatCents(labelFeeCents)} return label fee)` : ""}.`
      ),
    };
  }

  // R2: Late return (days > fullWindowDays && days <= 60) -> store credit or exchange only
  let creditAmount = netAfterLabel;
  if (policy.lateStoreCreditBonusRate > 0) {
    creditAmount = netAfterLabel + Math.round(netAfterLabel * policy.lateStoreCreditBonusRate);
  }
  const lateRules = Array.from(new Set([...itemRules, "R2", "R5"]));

  if (extraction.requested_outcome === "exchange") {
    return {
      type: "issue_exchange",
      lineId: line.line_id,
      sku: line.sku || line.item_name || line.line_id,
      chargeLabelFeeCents: labelFeeCents,
      rules: lateRules,
      replyText: withSignature(
        `Per ${lateRules.join(", ")}, we have arranged an exchange for your item.`
      ),
    };
  }

  if (extraction.requested_outcome === "store_credit") {
    const requiresApproval = creditAmount > policy.approvalThresholdCents;
    const finalRules = requiresApproval ? [...lateRules, "R10"] : lateRules;
    return {
      type: "payout",
      method: "store_credit",
      lineId: line.line_id,
      amountCents: creditAmount,
      freeLabel: isCompanyError,
      refundShippingCents: 0,
      requiresApproval,
      rules: finalRules,
      replyText: withSignature(
        `Per ${finalRules.join(", ")}, we have issued store credit of ${formatCents(creditAmount)}.`
      ),
    };
  }

  // Customer asked for a refund (or unspecified) during late window -> offer store credit or exchange
  return {
    type: "offer_late_options",
    storeCreditCents: creditAmount,
    rules: lateRules,
    replyText: withSignature(
      `This return is past our ${fullWindowDays}-day refund window, so we can't refund it, but per ${lateRules.join(
        ", "
      )} we can offer ${formatCents(
        creditAmount
      )} in store credit or an exchange. Please let us know which you prefer.`
    ),
  };
}
