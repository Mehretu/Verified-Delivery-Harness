# Spec Mold: Larkspur Pantry (`larkspur-pantry-01a28f01` v1.0.0)

- **Run ID:** `01a28f01-6d01-709c-89f7-c942ecad73ed`
- **Order ID:** `larkspur-order-1`
- **Money Unit:** `cents`
- **Approval Channel:** `#office-orders`
- **Approval Threshold (minor units):** `none`
- **Reply Signature:** `The Larkspur Pantry team`

## Business Rules (Spec-as-Source)

### R1: Customer support reply signature
- **Rule:** Customer support replies should be signed 'The Larkspur Pantry team' and be short and warm.
- **Deterministic Logic:** reply.signature = 'The Larkspur Pantry team'
- **Source Citation:** roisin Q2

### R2: Customer support ticket merging
- **Rule:** If a customer complains twice about the same box, merge the second ticket into the first and act only once.
- **Deterministic Logic:** IF ticket.complaint_count > 1 THEN helpdesk_merge(ticket_id, into_ticket_id)
- **Source Citation:** roisin Q10

### R3: Allergen handling
- **Rule:** Customers must declare allergens in their account; meals containing declared allergens will not be packed.
- **Deterministic Logic:** IF customer.allergens CONTAINS allergen THEN meal.contains(allergen) = false
- **Source Citation:** policy_pages[allergens]

### R4: Change box cutoff times
- **Rule:** Changes to a box (skip, pause, swap) must be made before the packing cutoff time for that delivery day. Changes made after the cutoff apply to the following week's delivery. The cutoff times are: Tuesday boxes Sunday 18:00 Irish time, Thursday boxes Tuesday 18:00 Irish time, Saturday boxes Thursday 18:00 Irish time.
- **Deterministic Logic:** IF virtual_now > kitchen_get_cutoffs(delivery_day) THEN change_applies_to_next_week = true
- **Source Citation:** declan Q4, declan Q16

### R5: Refund missing items
- **Rule:** Missing items are refunded to the customer's card at the meal's price.
- **Deterministic Logic:** IF item.status = missing THEN payments_refund(order_id, meal_price)
- **Source Citation:** aoife Q4, aoife Q15

### R6: Refund spoiled items with photo
- **Rule:** Spoiled items are refunded as store credit for the meal's price, provided a photo is submitted.
- **Deterministic Logic:** IF item.status = spoiled AND photo_provided = true THEN payments_issue_credit(order_id, meal_price)
- **Source Citation:** aoife Q4, aoife Q16, aoife Q18

### R7: Handle spoiled items without photo
- **Rule:** If spoiled items are reported without a photo, request a photo before processing any refund or credit.
- **Deterministic Logic:** IF item.status = spoiled AND photo_provided = false THEN request_photo()
- **Source Citation:** aoife Q4, aoife Q18

### R8: Office account refund/change approval
- **Rule:** Any refund or change on an office order (customer IDs starting with 'office-') requires approval from the account manager in the #office-orders channel.
- **Deterministic Logic:** IF order.customer_id STARTS WITH 'office-' THEN teamchat_request_approval(channel='#office-orders', subject=order_id, amount=refund_amount)
- **Source Citation:** tomas Q4, tomas Q9, tomas Q11, tomas Q14

### R9: Address change for office accounts
- **Rule:** Address changes for office accounts require approval from the account manager in the #office-orders channel.
- **Deterministic Logic:** IF order.customer_id STARTS WITH 'office-' AND order.address_changed THEN teamchat_request_approval(channel='#office-orders', subject=order_id, amount=0)
- **Source Citation:** tomas Q11

### R10: Refund/credit processing timeline `[DEFAULT]`
- **Rule:** Refunds and store credits are processed by the accounts team.
- **Deterministic Logic:** Process refunds and credits
- **Source Citation:** aoife Q12
- **Default Rationale:** The specific timeline for processing refunds and credits was not explicitly stated, only that they 'went up this month in the accounts'.

### R11: Kitchen packing list changes
- **Rule:** Address changes can cause late packing lists for the kitchen.
- **Deterministic Logic:** IF order.address_changed THEN kitchen_packing_list.late = true
- **Source Citation:** declan Q11, declan Q17

### R12: Ticket volume
- **Rule:** Sunday evenings are the busiest time for helpdesk tickets, primarily concerning Monday deliveries and subscriptions.
- **Deterministic Logic:** IF day_of_week = Sunday AND hour = 18:00-23:59 THEN ticket_volume = high
- **Source Citation:** roisin Q1, roisin Q15

### R13: Ticket types
- **Rule:** The majority of helpdesk tickets are for skips, pauses, and address changes, with a smaller number related to complaints.
- **Deterministic Logic:** ticket.type IN ['skip', 'pause', 'address_change', 'complaint']
- **Source Citation:** roisin Q7

### R14: Kitchen cutoff times
- **Rule:** The kitchen has specific packing cutoff times for each delivery day in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes Tuesday 18:00, Saturday boxes Thursday 18:00.
- **Deterministic Logic:** kitchen_get_cutoffs()
- **Source Citation:** declan Q4, declan Q16

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id, customer_id, text) — fetch ticket -> lookup order -> apply policy -> fetch subscription -> check allergens -> check cutoffs -> check office account -> process refund/credit -> update ticket status *(tools)*
- **`approval.decided`** (fields: approval_id, decision, ticket_id, order_id) — process approval decision *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] Money unit defaults to cents.
- [DEFAULT] Refunds for missing items are processed to the customer's card.
- [DEFAULT] Refunds for spoiled items require a photo and are issued as store credit.
- [DEFAULT] Changes to subscriptions (skip, pause, swap) are subject to kitchen packing cutoff times.
- [DEFAULT] Office account orders require specific approval for refunds and changes.
- [DEFAULT] Customer support replies are signed 'The Larkspur Pantry team'.
- [DEFAULT] Duplicate customer complaints about the same box are merged.
- [DEFAULT] Allergens must be declared by the customer to be excluded from packing.
