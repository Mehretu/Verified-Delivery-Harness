# Spec Mold: Larkspur Pantry (`larkspur-pantry-01a28d2a` v1.0.0)

- **Run ID:** `01a28d2a-eab1-76f3-8420-faad64fc38bb`
- **Order ID:** `larkspur-order-1`
- **Money Unit:** `cents`
- **Approval Channel:** `none`
- **Approval Threshold (minor units):** `none`
- **Reply Signature:** `none`

## Business Rules (Spec-as-Source)

### R1: Refund for missing or spoiled items
- **Rule:** Missing items are refunded to the customer's card at the meal's price. Spoiled items are refunded to the customer's card only with a photo; otherwise, store credit is issued.
- **Deterministic Logic:** IF ticket.complaint_type == 'missing' THEN refund(meal_price) ELSE IF ticket.complaint_type == 'spoiled' AND ticket.has_photo THEN refund(meal_price) ELSE IF ticket.complaint_type == 'spoiled' AND NOT ticket.has_photo THEN issue_credit(meal_price)
- **Source Citation:** aoife (accounts)

### R2: Refund for spoiled items without photo
- **Rule:** For spoiled items without a photo, store credit is issued for the meal's price.
- **Deterministic Logic:** IF ticket.complaint_type == 'spoiled' AND NOT ticket.has_photo THEN issue_credit(meal_price)
- **Source Citation:** aoife (accounts)

### R3: Cutoff for delivery changes
- **Rule:** Changes to a delivery (skip, pause, cancel, address change, meal swap) must be made before the packing cutoff time for that delivery day. Changes after the cutoff apply to the following week.
- **Deterministic Logic:** virtual_now < cutoff_time
- **Source Citation:** declan (kitchen-operations), policy_pages[changes]

### R4: Address change cutoff `[DEFAULT]`
- **Rule:** Address changes can be made up to 48 hours before the delivery day.
- **Deterministic Logic:** virtual_now < delivery_day - 48 hours
- **Source Citation:** policy_pages[changes]
- **Default Rationale:** The 'Changing your box' page states a 48-hour cutoff, but Declan from kitchen operations states that cutoffs are specific to delivery days and are earlier than 48 hours for some days. The system will use the specific cutoffs provided by the kitchen operations.

### R5: Handle all tickets same day
- **Rule:** All customer tickets should be resolved on the same day they are received.
- **Deterministic Logic:** ticket.received_at == virtual_now.date()
- **Source Citation:** aoife (accounts)

### R6: Allergen handling
- **Rule:** Customers must declare their allergens in their account. Meals containing declared allergens will never be packed.
- **Deterministic Logic:** IF meal.contains(customer.allergens) THEN exclude_meal
- **Source Citation:** policy_pages[allergens]

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id, customer_id, text) — fetch ticket -> lookup order -> apply policy -> reply to customer *(tools)*
- **`approval.decided`** (fields: approval_id, decision, ticket_id, order_id) — fetch approval -> apply policy *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] For missing or spoiled items without a photo, store credit is issued by default.
- [DEFAULT] Address changes are subject to the specific packing cutoff times for each delivery day, not a fixed 48-hour window.
