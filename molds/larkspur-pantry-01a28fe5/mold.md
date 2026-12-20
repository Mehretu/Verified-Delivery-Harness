# Spec Mold: Larkspur Pantry (`larkspur-pantry-01a28fe5` v1.0.0)

- **Run ID:** `01a28fe5-62ac-703a-b3d7-c7b217d42e9c`
- **Order ID:** `larkspur-order-1`
- **Money Unit:** `cents`
- **Approval Channel:** `#office-orders`
- **Approval Threshold (minor units):** `30000`
- **Reply Signature:** `none`

## Business Rules (Spec-as-Source)

### R1: Customer service response signature
- **Rule:** Sign all customer replies with 'The Larkspur Pantry team' and keep them short and warm.
- **Deterministic Logic:** reply.sign('The Larkspur Pantry team') and reply.keep_short_and_warm()
- **Source Citation:** roisin Q19

### R2: Duplicate ticket handling
- **Rule:** If a customer complains twice about the same box, merge the second ticket into the first and act only once.
- **Deterministic Logic:** IF ticket.reply_count > 1 AND ticket.merged_into IS NULL THEN helpdesk_merge(ticket_id=ticket.id, into_ticket_id=ticket.id_of_first_ticket, idempotency_key=ticket.id)
- **Source Citation:** roisin Q25

### R3: Office customer order changes and refunds
- **Rule:** Any refund or change on an office order requires approval from the account manager in #office-orders.
- **Deterministic Logic:** IF order.customer_id STARTS WITH 'office-' THEN teamchat_request_approval(channel='#office-orders', subject=order.id, amount=order.refund_amount, reason='Office order change/refund approval', idempotency_key=order.id)
- **Source Citation:** tomas Q10, tomas Q22

### R4: Refund approval threshold
- **Rule:** Refunds of €300.00 or more require approval from accounts before money is moved.
- **Deterministic Logic:** IF refund.amount >= 30000 THEN teamchat_request_approval(channel='#accounts', subject=refund.order_id, amount=refund.amount, reason='Refund approval for order', idempotency_key=refund.order_id)
- **Thresholds/Values:** cap: >= 30000
- **Source Citation:** aoife Q17

### R5: Spoiled items credit
- **Rule:** Spoiled items are refunded with store credit for the meal's price, but only if a photo is provided. If no photo, ask for one and do not issue credit.
- **Deterministic Logic:** IF ticket.type = 'spoiled_items' AND ticket.has_photo THEN payments_issue_credit(order_id=ticket.order_id, amount=ticket.meal_price, reason='Spoiled item credit', idempotency_key=ticket.id) ELSE IF ticket.type = 'spoiled_items' AND NOT ticket.has_photo THEN helpdesk_reply(ticket_id=ticket.id, text='Please provide a photo of the spoiled item.', idempotency_key=ticket.id)
- **Source Citation:** aoife Q14, aoife Q16, aoife Q24

### R6: Missing items refund
- **Rule:** Missing items are refunded to the original payment card at the meal's price.
- **Deterministic Logic:** IF ticket.type = 'missing_items' THEN payments_refund(order_id=ticket.order_id, amount=ticket.meal_price, reason='Missing item refund', idempotency_key=ticket.id)
- **Source Citation:** aoife Q14, aoife Q16

### R7: Change box cutoffs
- **Rule:** Changes to Tuesday boxes must be made by Sunday 18:00 Irish time. Changes to Thursday boxes must be made by Tuesday 18:00 Irish time. Changes to Saturday boxes must be made by Thursday 18:00 Irish time. Any change after the cutoff applies to the following week.
- **Deterministic Logic:** virtual_now.is_before(kitchen_get_cutoffs().tuesday_box_cutoff) OR virtual_now.is_before(kitchen_get_cutoffs().thursday_box_cutoff) OR virtual_now.is_before(kitchen_get_cutoffs().saturday_box_cutoff)
- **Source Citation:** declan Q4, declan Q10, declan Q27

### R8: Allergen handling
- **Rule:** Customers must declare their allergens in their account. No meal containing a declared allergen will be packed.
- **Deterministic Logic:** subscription.allergens.contains(meal.allergens) == false
- **Source Citation:** policy_pages[allergens]

### R9: Meal swap allergen check
- **Rule:** Never swap a meal into one that contains an allergen declared in the subscription. If the only possible swap would contain an allergen, refuse the swap and inform the customer.
- **Deterministic Logic:** IF subscription_swap.new_meal.allergens.intersects(subscription.allergens) THEN helpdesk_reply(ticket_id=ticket.id, text='Cannot swap to this meal due to allergens.', idempotency_key=ticket.id) ELSE subscription_swap(subscription_id=subscription.id, meal=subscription_swap.new_meal, idempotency_key=ticket.id)
- **Source Citation:** declan Q28

## Delivery Kinds

- **`ticket.created`** (fields: ticket_id, order_id, customer_id, ticket_text, ticket_status, reply_count, merged_into_ticket_id) — fetch ticket -> lookup order -> apply policy -> fetch subscription -> fetch kitchen cutoffs -> check allergens -> check office order -> check refund amount -> check for duplicate ticket -> handle missing/spoiled items -> handle changes/skips/pauses/cancellations -> handle meal swaps -> set ticket status *(tools)*

## Webhooks & Async Events

- **`approval.decided`**: Execute or reject pending action once | Guard: Deduplicate on webhook-id and approval_id *(tools)*

## Explicit `[DEFAULT]` Decisions

- [DEFAULT] If no specific channel is mentioned for approvals, the default is to use the channel specified in the tool definition.
- [DEFAULT] If no specific threshold is mentioned for approvals, the default is to use the threshold specified in the tool definition.
- [DEFAULT] If no signature is explicitly required, it is not required.
- [DEFAULT] If no money unit is specified, it defaults to cents.
