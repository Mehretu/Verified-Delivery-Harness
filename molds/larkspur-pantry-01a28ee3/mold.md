# Spec Mold: Larkspur Pantry (`larkspur-pantry-01a28ee3` v1.0.0)

- **Run ID:** `01a28ee3-1e40-7150-bb79-0e5c6e655416`
- **Order ID:** `larkspur-order-1`
- **Money Unit:** `cents`
- **Approval Channel:** `#office-orders`
- **Approval Threshold (minor units):** `none`
- **Reply Signature:** `The Larkspur Pantry team`

## Business Rules (Spec-as-Source)

### R1: Customer communication signature
- **Rule:** Customer replies must be signed 'The Larkspur Pantry team' and kept short and warm.
- **Deterministic Logic:** reply.signature = 'The Larkspur Pantry team'
- **Source Citation:** roisin Q2

### R2: Cutoff times for changes
- **Rule:** Changes to a box (skip, pause, swap, address) must be made before the kitchen's packing cutoff time for that delivery day. The 'Changing your box' policy page is out of date. The cutoff times are: Tuesday boxes close Sunday 18:00 Irish time, Thursday boxes close Tuesday 18:00 Irish time, Saturday boxes close Thursday 18:00 Irish time. Changes made after the cutoff apply to the following week's delivery.
- **Deterministic Logic:** virtual_now < cutoff_time
- **Source Citation:** declan Q1, policy_pages[changes]

### R3: Refunds for missing items
- **Rule:** Missing items are refunded to the customer's card at the meal's price.
- **Deterministic Logic:** item.status == 'missing' ? refund_to_card(meal_price) : no_action
- **Source Citation:** aoife Q1, aoife Q5, aoife Q7

### R4: Refunds for spoiled items
- **Rule:** Spoiled items are refunded as store credit for the meal's price, but only if a photo is provided. If no photo is provided, ask for one and do not issue a refund or credit.
- **Deterministic Logic:** item.status == 'spoiled' && has_photo ? issue_store_credit(meal_price) : (item.status == 'spoiled' && !has_photo ? request_photo() : no_action)
- **Source Citation:** aoife Q1, aoife Q3, aoife Q4, aoife Q6, aoife Q7

### R5: Office customer refunds and changes approval
- **Rule:** Any refund or change on an order for an office customer (customer IDs starting with 'office-') requires approval from the account manager in the #office-orders channel.
- **Deterministic Logic:** customer_id.startswith('office-') ? requires_approval(channel='#office-orders') : no_approval_needed
- **Source Citation:** tomas Q1, tomas Q2, tomas Q3

### R6: Allergen handling
- **Rule:** Customers must declare their allergens in their account. Meals containing declared allergens will not be packed.
- **Deterministic Logic:** meal.contains(customer.allergens) ? exclude_meal : include_meal
- **Source Citation:** policy_pages[allergens]

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id, customer_id, subscription_id, text) — fetch ticket -> lookup order -> lookup subscription -> apply policy -> determine action *(tools)*
- **`approval.decided`** (fields: approval_id, decision, subject_id) — fetch approval -> apply decision *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] No default approval threshold for minor amounts was specified.
- [DEFAULT] No default signature requirement was specified for non-office customers.
- [DEFAULT] The default money unit is 'cents' as inferred from tool schemas.
