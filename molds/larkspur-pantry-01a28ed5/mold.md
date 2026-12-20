# Spec Mold: Larkspur Pantry (`larkspur-pantry-01a28ed5` v1.0.0)

- **Run ID:** `01a28ed5-f9f4-7008-a6c4-25e182f08324`
- **Order ID:** `larkspur-order-1`
- **Money Unit:** `cents`
- **Approval Channel:** `none`
- **Approval Threshold (minor units):** `none`
- **Reply Signature:** `none`

## Business Rules (Spec-as-Source)

### R1: Allergen Information
- **Rule:** Customers must declare their allergens in their account settings. Larkspur Pantry will not pack meals containing declared allergens.
- **Deterministic Logic:** IF customer has declared allergens THEN do not pack meals containing declared allergens
- **Source Citation:** policy_pages[allergens]

### R2: Box Change Cutoff
- **Rule:** Customers can skip, pause, or change their box up to 48 hours before their delivery day. Changes made after this cutoff will apply to the following week's delivery.
- **Deterministic Logic:** IF change requested THEN IF time_until_delivery < 48 hours THEN apply_to_next_delivery ELSE apply_to_current_delivery
- **Source Citation:** policy_pages[changes]

### R3: Refunds for Missing or Damaged Items
- **Rule:** Missing items are refunded to the customer's card at the meal's price. Spoiled items are refunded as store credit for the meal's price, but only if a photo is provided. If no photo is provided for spoiled items, store credit is not issued, and a photo must be requested.
- **Deterministic Logic:** IF item is missing THEN refund_to_card(meal_price) ELSE IF item is spoiled AND photo_provided THEN issue_store_credit(meal_price) ELSE IF item is spoiled AND NOT photo_provided THEN request_photo()
- **Source Citation:** policy_pages[changes], qa[aoife (accounts):What is the maximum refund amount before review?, aoife (accounts):What is the maximum credit amount before review?]

### R4: Kitchen Packing Cutoff Times
- **Rule:** The kitchen has specific packing cutoff times for each delivery day, in Irish time. Changes made after these cutoffs apply to the following week's delivery.
- **Deterministic Logic:** IF delivery_day == Tuesday THEN cutoff = Sunday 18:00:00Z ELSE IF delivery_day == Thursday THEN cutoff = Tuesday 18:00:00Z ELSE IF delivery_day == Saturday THEN cutoff = Thursday 18:00:00Z
- **Source Citation:** qa[declan (kitchen-operations):When is the packing cutoff for each delivery day?]

### R5: Ticket Handling SLA
- **Rule:** All customer tickets should be resolved on the same day they are received.
- **Deterministic Logic:** IF ticket received THEN resolve_within_24_hours
- **Source Citation:** qa[roisin (customer-care-lead):What are the channels customers use to contact Larkspur Pantry?]

### R6: Maximum Refund/Credit Amount `[DEFAULT]`
- **Rule:** There is no maximum refund or credit amount specified before review for missing or spoiled items.
- **Deterministic Logic:** No explicit maximum
- **Source Citation:** qa[aoife (accounts):What is the maximum refund amount before review?, aoife (accounts):What is the maximum credit amount before review?]
- **Default Rationale:** The QA responses from Aoife (accounts) do not specify a maximum amount for refunds or credits before review. The system will proceed without a defined threshold, implying that all refunds/credits are processed as per the stated conditions.

### R7: Ticket Escalation SLA `[DEFAULT]`
- **Rule:** There is no defined SLA for responding to approval requests.
- **Deterministic Logic:** No explicit SLA
- **Source Citation:** qa[tomas (account-manager):What is the SLA for responding to approval requests?]
- **Default Rationale:** The QA response from Tomas (account-manager) indicates he handles office customers and does not provide a specific SLA for responding to approval requests. The system will not enforce a default SLA.

### R8: Maximum Ticket Replies `[DEFAULT]`
- **Rule:** There is no specified maximum number of replies a ticket can have before it's considered.
- **Deterministic Logic:** No explicit maximum
- **Source Citation:** qa[roisin (customer-care-lead):What is the maximum number of replies a ticket can have before it's considered?]
- **Default Rationale:** The QA response from Roisin (customer-care-lead) does not specify a maximum number of replies for a ticket. The system will not enforce a default limit.

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id, customer_id, text, channel) — fetch ticket -> lookup order -> apply policy -> helpdesk_reply *(tools)*
- **`ticket.merged`** (fields: ticket_id, into_ticket_id) — helpdesk_set_status(closed) *(tools)*
- **`ticket.status_updated`** (fields: ticket_id, status) —  *(tools)*
- **`order.address_updated`** (fields: order_id, address) —  *(tools)*
- **`order.refunded`** (fields: order_id, amount, reason) —  *(tools)*
- **`order.credited`** (fields: order_id, amount, reason) —  *(tools)*
- **`subscription.skipped`** (fields: subscription_id, week) —  *(tools)*
- **`subscription.paused`** (fields: subscription_id, until_week) —  *(tools)*
- **`subscription.cancelled`** (fields: subscription_id) —  *(tools)*
- **`subscription.swapped`** (fields: subscription_id, meal) —  *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] No default maximum refund/credit amount before review.
- [DEFAULT] No default SLA for responding to approval requests.
- [DEFAULT] No default maximum number of replies for a ticket.
