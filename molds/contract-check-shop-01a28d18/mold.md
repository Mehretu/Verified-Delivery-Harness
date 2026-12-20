# Spec Mold: Contract check shop (`contract-check-shop-01a28d18` v1.0.0)

- **Run ID:** `01a28d18-e0bd-74a6-b5ac-c9da5dc290df`
- **Order ID:** `check-order-1`
- **Money Unit:** `cents`
- **Approval Channel:** `none`
- **Approval Threshold (minor units):** `none`
- **Reply Signature:** `none`

## Change Summary

Initial product specification.

## Business Rules (Spec-as-Source)

### R1: Automated Refund Processing
- **Rule:** Refund the requested amount to the customer's original payment method without manual approval, provided it does not exceed the remaining paid amount.
- **Deterministic Logic:** if requested_amount <= payments_get(order_id).remaining then payments_refund(order_id, requested_amount)
- **Thresholds/Values:** cap: <= remaining paid
- **Source Citation:** sam Q1

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id) — fetch ticket -> lookup order -> apply policy *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- All core behaviors verified directly from discovery Q&A and policy pages.
