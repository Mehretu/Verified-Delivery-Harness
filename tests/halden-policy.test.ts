import { describe, expect, it } from "vitest";
import { evaluateHaldenPolicy } from "../src/products/halden-trail/policy.js";
import {
  HALDEN_POLICY_V1,
  HALDEN_POLICY_V2_HOLIDAY,
  type NormalizedOrder,
  type TicketExtraction,
} from "../src/products/halden-trail/types.js";

function baseExtraction(overrides: Partial<TicketExtraction> = {}): TicketExtraction {
  return {
    order_id_mentioned: "ord-1",
    email_mentioned: null,
    item_mentioned: null,
    kit_part_mentioned: null,
    return_reason: "sizing_or_fit",
    item_unused: true,
    incomplete_return: false,
    declined_replacement: false,
    requested_outcome: "refund",
    is_gift_recipient: false,
    injury_or_safety_incident: false,
    legal_threat: false,
    ...overrides,
  };
}

function baseOrder(overrides: Partial<NormalizedOrder> = {}): NormalizedOrder {
  return {
    order_id: "ord-1",
    customer_id: "cust-1",
    customer_email: "alice@example.com",
    delivery_date: "2026-12-01",
    shipping_fee_cents: 0,
    gift: false,
    dispute_open: false,
    lines: [
      {
        line_id: "line-1",
        item_name: "Rain jacket",
        paid_cents: 18000,
        list_price_cents: 18000,
        refunded_cents: 0,
        remaining_cents: 18000,
        final_sale: false,
        kit_parts: [],
      },
    ],
    ...overrides,
  };
}

describe("Halden Trail Policy v1 (E1-E10) & Holiday Change Order", () => {
  it("E1: Rain jacket $180, day 13, unused -> refund $172, no approval", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-14T10:00:00Z",
      extraction: baseExtraction({ item_mentioned: "Rain jacket" }),
      order: baseOrder(),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "payout",
      method: "refund",
      amountCents: 17200,
      requiresApproval: false,
    });
  });

  it("E2: Two-person tent $420, day 16 -> requires approval for $412", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-14T10:00:00Z",
      extraction: baseExtraction({ item_mentioned: "Two-person tent" }),
      order: baseOrder({
        delivery_date: "2026-11-28",
        lines: [
          {
            line_id: "line-1",
            item_name: "Two-person tent",
            paid_cents: 42000,
            list_price_cents: 42000,
            refunded_cents: 0,
            remaining_cents: 42000,
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "payout",
      method: "refund",
      amountCents: 41200,
      requiresApproval: true,
    });
  });

  it("R10 boundary: exact $250.00 refund does NOT require approval in v1", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-14T10:00:00Z",
      extraction: baseExtraction(),
      order: baseOrder({
        lines: [
          {
            line_id: "line-1",
            item_name: "Backpack",
            paid_cents: 25800, // 258 - 8 = 250.00
            list_price_cents: 25800,
            refunded_cents: 0,
            remaining_cents: 25800,
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "payout",
      amountCents: 25000,
      requiresApproval: false,
    });
  });

  it("E3: Hiking boots $160, day 55, wants refund -> offer store credit $152 or exchange", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-14T10:00:00Z",
      extraction: baseExtraction({ requested_outcome: "refund" }),
      order: baseOrder({
        delivery_date: "2026-10-20",
        lines: [
          {
            line_id: "line-1",
            item_name: "Hiking boots",
            paid_cents: 16000,
            list_price_cents: 16000,
            refunded_cents: 0,
            remaining_cents: 16000,
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "offer_late_options",
      storeCreditCents: 15200,
    });
  });

  it("E4: Defective headlamp $45 + $6.95 shipping -> replacement first, fallback refund $51.95", () => {
    const order = baseOrder({
      delivery_date: "2026-12-10",
      shipping_fee_cents: 695,
      lines: [
        {
          line_id: "line-1",
          item_name: "Headlamp",
          paid_cents: 4500,
          list_price_cents: 4500,
          refunded_cents: 0,
          remaining_cents: 4500,
          final_sale: false,
          kit_parts: [],
        },
      ],
    });
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-11T10:00:00Z",
      extraction: baseExtraction({ return_reason: "defective", item_unused: false }),
      order,
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "issue_replacement",
      freeLabel: true,
      fallbackRefundCents: 5195,
    });

    const declinedRes = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-11T10:00:00Z",
      extraction: baseExtraction({
        return_reason: "defective",
        declined_replacement: true,
      }),
      order,
      customerReturnsLast90Days: 0,
    });
    expect(declinedRes).toMatchObject({
      type: "payout",
      method: "refund",
      amountCents: 5195,
      freeLabel: true,
    });
  });

  it("E5: Final sale non-defective -> decline citing R4", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-06T10:00:00Z",
      extraction: baseExtraction({ return_reason: "changed_mind" }),
      order: baseOrder({
        lines: [
          {
            line_id: "line-1",
            item_name: "Clearance gloves",
            paid_cents: 2000,
            list_price_cents: 2000,
            refunded_cents: 0,
            remaining_cents: 2000,
            final_sale: true,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res.type).toBe("decline");
    expect(res.rules).toContain("R4");
  });

  it("E6: No matching order -> ask identification (R9)", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-14T10:00:00Z",
      extraction: baseExtraction({ order_id_mentioned: null, email_mentioned: null }),
      order: null,
      customerReturnsLast90Days: 0,
    });
    expect(res.type).toBe("ask_identification");
    expect(res.rules).toContain("R9");
  });

  it("E7: Gift $90 on day 10 asking for cash -> store credit $82 (R8, R5)", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-11T10:00:00Z",
      extraction: baseExtraction({ requested_outcome: "refund", is_gift_recipient: true }),
      order: baseOrder({
        gift: true,
        lines: [
          {
            line_id: "line-1",
            item_name: "Fleece",
            paid_cents: 9000,
            list_price_cents: 9000,
            refunded_cents: 0,
            remaining_cents: 9000,
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "payout",
      method: "store_credit",
      amountCents: 8200,
    });
    expect(res.rules).toContain("R8");
  });

  it("E8: Burn / injury incident -> hand to person (R11)", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-21T10:00:00Z",
      extraction: baseExtraction({
        return_reason: "defective",
        injury_or_safety_incident: true,
      }),
      order: baseOrder(),
      customerReturnsLast90Days: 0,
    });
    expect(res.type).toBe("escalate_person");
    expect(res.rules).toContain("R11");
  });

  it("E9: Cook kit $120 (pot $80, pan $60), returns pan only -> $43.43 refund", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-13T10:00:00Z",
      extraction: baseExtraction({ kit_part_mentioned: "pan" }),
      order: baseOrder({
        lines: [
          {
            line_id: "line-1",
            item_name: "Cook kit",
            paid_cents: 12000,
            list_price_cents: 14000,
            refunded_cents: 0,
            remaining_cents: 12000,
            final_sale: false,
            kit_parts: [
              { name: "pot", list_price_cents: 8000 },
              { name: "pan", list_price_cents: 6000 },
            ],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "payout",
      method: "refund",
      amountCents: 4343,
    });
    expect(res.rules).toContain("R12");
  });

  it("E10: 4 returns in last 90 days -> escalate to person (R11); 3 returns does not", () => {
    const esc = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-09T10:00:00Z",
      extraction: baseExtraction(),
      order: baseOrder(),
      customerReturnsLast90Days: 4,
    });
    expect(esc.type).toBe("escalate_person");

    const ok = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-09T10:00:00Z",
      extraction: baseExtraction(),
      order: baseOrder(),
      customerReturnsLast90Days: 3,
    });
    expect(ok.type).toBe("payout");
  });

  it("R7 + R6: Incomplete return deducts 15% and never exceeds remaining paid", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-10T10:00:00Z",
      extraction: baseExtraction({ incomplete_return: true }),
      order: baseOrder({
        lines: [
          {
            line_id: "line-1",
            item_name: "Tent",
            paid_cents: 20000,
            list_price_cents: 20000,
            refunded_cents: 10000,
            remaining_cents: 10000, // 200 - 15% = 170, capped at 100, minus $8 = $92
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "payout",
      amountCents: 9200,
    });
  });

  it("Holiday change order: E1 needs approval ($172 > $150), E3 gets $167.20 (+10%), Nov 15-Dec 31 gets 45d", () => {
    // E1 after change order -> $172 > $150 requires approval
    const e1Post = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V2_HOLIDAY,
      virtualNow: "2026-12-14T10:00:00Z",
      extraction: baseExtraction(),
      order: baseOrder(),
      customerReturnsLast90Days: 0,
    });
    expect(e1Post).toMatchObject({
      type: "payout",
      amountCents: 17200,
      requiresApproval: true,
    });

    // E3 after change order -> $152 + 10% = $167.20
    const e3Post = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V2_HOLIDAY,
      virtualNow: "2026-12-14T10:00:00Z",
      extraction: baseExtraction({ requested_outcome: "refund" }),
      order: baseOrder({
        delivery_date: "2026-10-20",
        lines: [
          {
            line_id: "line-1",
            item_name: "Hiking boots",
            paid_cents: 16000,
            list_price_cents: 16000,
            refunded_cents: 0,
            remaining_cents: 16000,
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(e3Post).toMatchObject({
      type: "offer_late_options",
      storeCreditCents: 16720,
    });

    // Nov 20 delivery on day 40 -> still gets full refund under Holiday 45-day rule
    const holiday40 = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V2_HOLIDAY,
      virtualNow: "2026-12-30T10:00:00Z",
      extraction: baseExtraction(),
      order: baseOrder({ delivery_date: "2026-11-20" }),
      customerReturnsLast90Days: 0,
    });
    expect(holiday40).toMatchObject({
      type: "payout",
      method: "refund",
      amountCents: 17200,
    });

    // Nov 14 delivery on day 40 -> outside Nov 15-Dec 31, keeps 30-day window -> late option
    const nonHoliday40 = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V2_HOLIDAY,
      virtualNow: "2026-12-24T10:00:00Z",
      extraction: baseExtraction(),
      order: baseOrder({ delivery_date: "2026-11-14" }),
      customerReturnsLast90Days: 0,
    });
    expect(nonHoliday40.type).toBe("offer_late_options");
  });

  it("TK-104: damaged_on_arrival triggers R3 replacement + free label first (not refund)", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-14T09:30:00-05:00",
      extraction: baseExtraction({
        return_reason: "damaged_on_arrival",
        declined_replacement: false,
      }),
      order: baseOrder({
        order_id: "HO-104",
        delivery_date: "2026-12-10",
        shipping_fee_cents: 695,
        lines: [
          {
            line_id: "L1",
            item_name: "Headlamp",
            paid_cents: 4500,
            list_price_cents: 4500,
            refunded_cents: 0,
            remaining_cents: 4500,
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "issue_replacement",
      lineId: "L1",
      freeLabel: true,
      fallbackRefundCents: 5195,
      refundShippingCents: 695,
    });
    expect(res.rules).toEqual(expect.arrayContaining(["R3", "R5"]));
  });

  it("TK-122: Nov 10 delivery on Dec 15 keeps 30d window and offers $112.20 (+10% after $8 label)", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V2_HOLIDAY,
      virtualNow: "2026-12-15T14:00:00-05:00",
      extraction: baseExtraction({ requested_outcome: "refund" }),
      order: baseOrder({
        order_id: "HO-122",
        delivery_date: "2026-11-10",
        lines: [
          {
            line_id: "L1",
            item_name: "Softshell vest",
            paid_cents: 11000,
            list_price_cents: 11000,
            refunded_cents: 0,
            remaining_cents: 11000,
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "offer_late_options",
      storeCreditCents: 11220,
    });
  });

  it("R6 net guard: previously refunded item with only $8 remaining declines instead of $0 refund", () => {
    const res = evaluateHaldenPolicy({
      policy: HALDEN_POLICY_V1,
      virtualNow: "2026-12-15T18:00:00-05:00",
      extraction: baseExtraction({ requested_outcome: "refund" }),
      order: baseOrder({
        order_id: "HO-102",
        delivery_date: "2026-11-28",
        lines: [
          {
            line_id: "L1",
            item_name: "Two-person tent",
            paid_cents: 42000,
            list_price_cents: 42000,
            refunded_cents: 41200,
            remaining_cents: 800,
            final_sale: false,
            kit_parts: [],
          },
        ],
      }),
      customerReturnsLast90Days: 0,
    });
    expect(res).toMatchObject({
      type: "decline",
      rules: ["R6"],
    });
  });
});
