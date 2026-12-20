# Spec Mold: Contract check shop (`contract-check-shop-01a28852` v1.1.0)

- **Run ID:** `01a28852-d37f-7430-9150-c72790a450e3`
- **Order ID:** `check-change-1`
- **Money Unit:** `cents`
- **Approval Channel:** `#approvals`
- **Approval Threshold (minor units):** `none`
- **Reply Signature:** `none`

## Change Summary

Added rule R2 to post all refund requests to the #approvals channel per client request.

## Business Rules (Spec-as-Source)

### R1: Automated Refund Execution
- **Rule:** Automatically issue card refunds for requested amounts up to the remaining paid balance.
- **Deterministic Logic:** if requested_amount <= payments_get(order_id).remaining: payments_refund(order_id, requested_amount)
- **Thresholds/Values:** cap: <= remaining paid
- **Source Citation:** sam Q2

### R2: Refund Notification `[DEFAULT]`
- **Rule:** Post every refund request to the #approvals channel.
- **Deterministic Logic:** teamchat_post(channel='#approvals', text='Refund requested: ' + order_id + ' amount: ' + amount)
- **Source Citation:** request_text
- **Default Rationale:** The client explicitly requested all refunds be posted to #approvals; no specific formatting or conditional logic was provided, so a standard notification is assumed.

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id) — fetch ticket -> lookup order -> apply policy *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] Refund notification channel set to #approvals as requested.

## Mold Diff vs. Previous Version

- **ADDED R2**: Post every refund request to the #approvals channel.
