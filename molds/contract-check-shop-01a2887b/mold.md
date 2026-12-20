# Spec Mold: Contract check shop (`contract-check-shop-01a2887b` v1.0.0)

- **Run ID:** `01a2887b-5ebc-77db-9018-e6ca6d18f019`
- **Order ID:** `check-order-1`
- **Money Unit:** `cents`
- **Approval Channel:** `none`
- **Approval Threshold (minor units):** `none`
- **Reply Signature:** `none`

## Change Summary

Initial product specification for Contract check shop.

## Business Rules (Spec-as-Source)

### R1: Refund Limit
- **Rule:** Refunds are limited to the amount requested by the customer, capped at the total amount paid for the order.
- **Deterministic Logic:** refund_amount = min(requested_amount, payments_get(order_id).remaining)
- **Thresholds/Values:** cap: <= remaining paid
- **Source Citation:** sam Q1

### R2: Refund Failure Fallback `[DEFAULT]`
- **Rule:** If a card refund fails, no specific fallback action is defined.
- **Deterministic Logic:** if refund_status == 'failed' then no_action
- **Source Citation:** sam Q1
- **Default Rationale:** The client did not specify a fallback mechanism for failed card refunds, only that store credit is not automatically issued.

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id) — fetch ticket -> lookup order -> apply policy *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] Refund failure handling is set to no-action by default as no specific fallback was provided.
