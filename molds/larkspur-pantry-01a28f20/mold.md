# Spec Mold: Larkspur Pantry (`larkspur-pantry-01a28f20` v1.0.0)

- **Run ID:** `01a28f20-4941-7171-95b8-92e90559a264`
- **Order ID:** `larkspur-order-1`
- **Money Unit:** `cents`
- **Approval Channel:** `none`
- **Approval Threshold (minor units):** `none`
- **Reply Signature:** `none`

## Business Rules (Spec-as-Source)

### R1: Client Request Baseline
- **Rule:** Customers write to us to skip, pause, cancel, change addresses, swap meals and complain about missing or spoiled items. Build a box desk that handles these tickets end to end in our systems and keeps the kitchen and accounts right. Talk to the team.
- **Deterministic Logic:** Inspect incoming delivery payload, lookup authoritative world records, apply client rules deterministically with virtual_now and integer money units.
- **Source Citation:** request_text + discovery Q&A

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id) — Fetch ticket/order state -> Evaluate policy rules deterministically -> Execute idempotent tool calls *(world.tools)*

## Webhooks & Async Events

- None declared `[DEFAULT]`

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] Fallback deterministic mold used [DEFAULT]
