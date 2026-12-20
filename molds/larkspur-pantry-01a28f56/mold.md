# Spec Mold: Larkspur Pantry (`larkspur-pantry-01a28f56` v1.1.0)

- **Run ID:** `01a28f56-8615-7381-8102-5a2c5b6627d6`
- **Order ID:** `larkspur-change-1`
- **Money Unit:** `cents`
- **Approval Channel:** `#accounts`
- **Approval Threshold (minor units):** `2000`
- **Reply Signature:** `The Larkspur Pantry team`

## Change Summary

Refunds for missing items over €20 now require approval from Aoife in #accounts. Spoiled items with a photo are now refunded to the card instead of credited. The packing cutoff for Thursday deliveries has moved from Tuesday 18:00 to Tuesday 12:00.

## Business Rules (Spec-as-Source)

### R1: Customer support signature
- **Rule:** Customer replies must be signed 'The Larkspur Pantry team' and kept short and warm.
- **Deterministic Logic:** reply.signature = 'The Larkspur Pantry team'
- **Source Citation:** roisin Q2

### R2: Handle duplicate tickets
- **Rule:** If a customer complains twice about the same box, merge the second ticket into the first and act only once.
- **Deterministic Logic:** IF ticket.complaint_count > 1 THEN helpdesk_merge(ticket_id, into_ticket_id=first_ticket_id)
- **Source Citation:** roisin Q7

### R3: Refund approval for missing items over €20
- **Rule:** Refunds for missing items over €20 require approval from Aoife in the #accounts channel.
- **Deterministic Logic:** IF issue = 'missing_item' AND meal.price > 2000 THEN request_approval(channel='#accounts', subject=order.id, amount=meal.price)
- **Thresholds/Values:** cap: <= remaining paid
- **Source Citation:** request_text, aoife Q4

### R4: Refund for missing items
- **Rule:** Missing items are refunded to the customer's card at the meal's price.
- **Deterministic Logic:** IF issue = 'missing_item' THEN payments_refund(amount=meal.price)
- **Thresholds/Values:** cap: <= remaining paid
- **Source Citation:** aoife Q4

### R5: Credit for spoiled items with photo
- **Rule:** Spoiled items with a photo are refunded as store credit to the card.
- **Deterministic Logic:** IF issue = 'spoiled_item' AND photo_provided THEN payments_refund(amount=meal.price)
- **Thresholds/Values:** cap: <= remaining paid
- **Source Citation:** request_text, aoife Q5

### R6: Credit for spoiled items without photo
- **Rule:** Spoiled items without a photo are refunded as store credit for the meal's price.
- **Deterministic Logic:** IF issue = 'spoiled_item' AND NOT photo_provided THEN payments_issue_credit(amount=meal.price)
- **Thresholds/Values:** cap: <= remaining paid
- **Source Citation:** aoife Q5

### R7: Allergen handling
- **Rule:** Customers must declare allergens in their account. Meals containing declared allergens will not be packed.
- **Deterministic Logic:** IF meal.contains_allergen(customer.allergens) THEN exclude_meal
- **Source Citation:** policy_pages[allergens]

### R8: Change box cutoff times
- **Rule:** Changes to a box (skip, pause, swap, address change) must be made before the kitchen packing cutoff time for that delivery day. Changes after the cutoff apply to the following week.
- **Deterministic Logic:** IF change_request.time > packing_cutoff(delivery_day) THEN apply_to_next_delivery
- **Source Citation:** declan Q1, declan Q7, declan Q15, declan Q16

### R9: Tuesday delivery cutoff
- **Rule:** For Tuesday deliveries, the packing cutoff is Sunday at 18:00 Irish time.
- **Deterministic Logic:** IF delivery_day = 'Tuesday' THEN packing_cutoff = 'Sunday 18:00'
- **Source Citation:** declan Q15

### R10: Thursday delivery cutoff
- **Rule:** For Thursday deliveries, the packing cutoff is Tuesday at 12:00 Irish time.
- **Deterministic Logic:** IF delivery_day = 'Thursday' THEN packing_cutoff = 'Tuesday 12:00'
- **Source Citation:** request_text, declan Q16

### R11: Saturday delivery cutoff
- **Rule:** For Saturday deliveries, the packing cutoff is Thursday at 18:00 Irish time.
- **Deterministic Logic:** IF delivery_day = 'Saturday' THEN packing_cutoff = 'Thursday 18:00'
- **Source Citation:** declan Q1

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id, customer_id, text) — fetch ticket -> lookup order -> apply policy -> helpdesk_merge -> helpdesk_reply -> helpdesk_set_status -> payments_refund -> payments_issue_credit -> orders_update_address -> subscription_skip -> subscription_pause -> subscription_cancel -> subscription_swap -> teamchat_request_approval *(tools)*
- **`approval.decided`** (fields: approval_id, decision) — fetch approval -> apply policy *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] The default money unit is 'cents'.
- [DEFAULT] The default signature for customer replies is 'The Larkspur Pantry team'.
- [DEFAULT] The default handling for duplicate tickets is to merge the second into the first and act once.
- [DEFAULT] Allergen information provided by customers in their accounts is respected, and meals containing declared allergens are not packed.
- [DEFAULT] Changes to a box after the kitchen packing cutoff time apply to the following week's delivery.

## Mold Diff vs. Previous Version

- **MODIFIED R3**: Any refund or change on an office order (customer IDs starting with 'office-') requires approval from the account manager in the #office-orders channel. -> Refunds for missing items over €20 require approval from Aoife in the #accounts channel.
- **MODIFIED R5**: Spoiled items are refunded as store credit for the meal's price, but only if a photo is provided. If no photo, ask for one and do not issue credit. -> Spoiled items with a photo are refunded as store credit to the card.
- **MODIFIED R6**: Customers must declare allergens in their account. Meals containing declared allergens will not be packed. -> Spoiled items without a photo are refunded as store credit for the meal's price.
- **MODIFIED R7**: Changes to a box (skip, pause, swap, address change) must be made before the kitchen packing cutoff time for that delivery day. Changes after the cutoff apply to the following week. -> Customers must declare allergens in their account. Meals containing declared allergens will not be packed.
- **MODIFIED R8**: For Tuesday deliveries, the packing cutoff is Sunday at 18:00 Irish time. -> Changes to a box (skip, pause, swap, address change) must be made before the kitchen packing cutoff time for that delivery day. Changes after the cutoff apply to the following week.
- **MODIFIED R9**: For Thursday deliveries, the packing cutoff is Tuesday at 18:00 Irish time. -> For Tuesday deliveries, the packing cutoff is Sunday at 18:00 Irish time.
- **MODIFIED R10**: For Saturday deliveries, the packing cutoff is Thursday at 18:00 Irish time. -> For Thursday deliveries, the packing cutoff is Tuesday at 12:00 Irish time.
- **ADDED R11**: For Saturday deliveries, the packing cutoff is Thursday at 18:00 Irish time.
