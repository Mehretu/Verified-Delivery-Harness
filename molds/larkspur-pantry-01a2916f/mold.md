# Spec Mold: Larkspur Pantry (`larkspur-pantry-01a2916f` v1.1.0)

- **Run ID:** `01a2916f-790d-70f9-a1c1-36d12ae8fa9f`
- **Order ID:** `larkspur-change-1`
- **Money Unit:** `cents`
- **Approval Channel:** `#accounts`
- **Approval Threshold (minor units):** `2000`
- **Reply Signature:** `none`

## Change Summary

The packing cutoff for Thursday boxes has been moved to Tuesday at 12:00. Refunds for missing items over €20 now require approval from Aoife in #accounts. Spoiled items with a photo are now refunded to the card instead of credited.

## Business Rules (Spec-as-Source)

### R1: Allergen declaration
- **Rule:** Customers must declare their allergens in their account settings. Meals containing declared allergens will not be packed.
- **Deterministic Logic:** IF subscription.allergens CONTAINS declared_allergen THEN refuse_swap
- **Source Citation:** policy_pages[allergens]

### R2: Meal swap allergen check
- **Rule:** A meal cannot be swapped into a subscription if it contains an allergen declared by the customer. If the only available swap options contain allergens, the swap should be refused and the customer informed.
- **Deterministic Logic:** IF subscription.allergens CONTAINS meal.allergens THEN refuse_swap
- **Source Citation:** qa[declan (kitchen-operations)]

### R3: Change box cutoff times
- **Rule:** Changes to a customer's box (skip, pause, swap, address change) must be made before the packing cutoff time for that delivery day. Changes made after the cutoff will apply to the following week's delivery. The 48-hour notice on the 'Changing your box' policy page is outdated.
- **Deterministic Logic:** change_time > packing_cutoff_time
- **Source Citation:** qa[declan (kitchen-operations)], qa[declan (kitchen-operations)], policy_pages[changes]

### R4: Tuesday box packing cutoff
- **Rule:** The packing cutoff for Tuesday boxes is Sunday at 18:00 Irish time.
- **Deterministic Logic:** delivery_day == Tuesday AND current_time > 2026-03-08T18:00:00Z
- **Source Citation:** qa[declan (kitchen-operations)]

### R5: Thursday box packing cutoff
- **Rule:** The packing cutoff for Thursday boxes is Tuesday at 12:00 Irish time.
- **Deterministic Logic:** delivery_day == Thursday AND current_time > 2026-03-10T12:00:00Z
- **Source Citation:** qa[declan (kitchen-operations)], request_text

### R6: Saturday box packing cutoff
- **Rule:** The packing cutoff for Saturday boxes is Thursday at 18:00 Irish time.
- **Deterministic Logic:** delivery_day == Saturday AND current_time > 2026-03-12T18:00:00Z
- **Source Citation:** qa[declan (kitchen-operations)]

### R7: Refund for missing items
- **Rule:** Missing items are refunded to the customer's card at the price of the meal.
- **Deterministic Logic:** item_status == missing
- **Thresholds/Values:** refund_amount = meal_price
- **Source Citation:** qa[aoife (accounts)], policy_pages[changes]

### R8: Refund for spoiled items (with photo)
- **Rule:** Spoiled items with a photo are refunded to the card at the meal's price.
- **Deterministic Logic:** item_status == spoiled AND photo_provided == true
- **Thresholds/Values:** refund_amount = meal_price
- **Source Citation:** qa[aoife (accounts)], request_text

### R9: Request photo for spoiled items
- **Rule:** If a customer reports spoiled items without a photo, request a photo before issuing any credit or refund.
- **Deterministic Logic:** item_status == spoiled AND photo_provided == false
- **Source Citation:** qa[aoife (accounts)]

### R10: Office customer approval for refunds/changes
- **Rule:** Any refund or change to an order for an office customer (customer IDs starting with 'office-') requires prior approval from the account manager in the #office-orders channel.
- **Deterministic Logic:** customer_id STARTS WITH 'office-'
- **Source Citation:** qa[tomas (account-manager)]

### R11: Merge duplicate tickets
- **Rule:** If a customer submits multiple tickets about the same issue, merge the subsequent tickets into the first one and only act on the merged ticket.
- **Deterministic Logic:** ticket.reply_count > 1 AND ticket.merged_into IS NULL
- **Source Citation:** qa[roisin (customer-care-lead)]

### R12: Ticket handling peak times
- **Rule:** Be aware that Sunday evenings are the busiest time for customer tickets, primarily related to Monday deliveries and subscriptions.
- **Deterministic Logic:** day == Sunday AND time >= 18:00:00Z
- **Source Citation:** qa[roisin (customer-care-lead)]

### R13: Refund for missing items over €20 requires approval
- **Rule:** Refunds for missing items exceeding €20 require approval from Aoife in the #accounts channel.
- **Deterministic Logic:** item_status == missing AND refund_amount > 2000
- **Thresholds/Values:** approval_required = true, approver = aoife, channel = #accounts
- **Source Citation:** request_text

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id) — fetch ticket -> lookup order -> apply policy *(tools)*
- **`approval.decided`** (fields: approval_id, decision) — fetch approval -> apply decision *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] No default money unit was specified, defaulting to cents.
- [DEFAULT] No default signature requirement was specified.

## Mold Diff vs. Previous Version

- **MODIFIED R5**: The packing cutoff for Thursday boxes is Tuesday at 18:00 Irish time. -> The packing cutoff for Thursday boxes is Tuesday at 12:00 Irish time.
- **MODIFIED R8**: Spoiled items are refunded as store credit for the meal's price, but only if the customer provides a photo as evidence. -> Spoiled items with a photo are refunded to the card at the meal's price.
- **ADDED R13**: Refunds for missing items exceeding €20 require approval from Aoife in the #accounts channel.
