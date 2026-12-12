---
title: Add returns for orders
tier: 4
kind: feature
---
Customers send things back and we have no way to record it. Please add returns.

**Endpoint.** `POST /orders/:id/returns` with a JSON body `{ "lines": [{ "productId": "p1", "quantity": 1 }] }`. On success it answers `201` with `{ "id", "orderId", "refundCents", "lines" }`: `id` is `r1`, `r2`, ... in the order returns are made, `orderId` is the order, `lines` echoes the returned lines, and `refundCents` is the refund for this return.

**Refund.** A return line refunds `quantity / purchased` of what the customer paid for that line, rounded to the nearest cent. What the customer paid for a line is its share of the order total: line total divided by the order subtotal, times the order total. That way the discount and the tax are both shared out in proportion. If a line is returned in several pieces, the refunds for the pieces must add up to exactly what returning the whole line at once would have refunded.

**Stock.** The returned units go back on the shelf.

**Limits.** Returning more units of a product than were bought, counting everything returned earlier, is `409` with `{ "error": "return_exceeds_purchased" }`; so is returning a product that is not on the order. Returning from a cancelled order is `409` with `{ "error": "order_cancelled" }`. A return that is refused records nothing and restocks nothing, even if only one of its lines was a problem. A body with no lines, or with a quantity that is not a whole number of at least 1, is `400` with `{ "error": "invalid_return" }`. An unknown order is `404` with `{ "error": "order_not_found" }`.

**Orders.** Order bodies, from `GET /orders/:id` and from the order list, gain `returns` (every return made against the order, oldest first, in the same shape the endpoint answers with) and `refundedCents` (the sum of their `refundCents`). For an order with no returns these are `[]` and `0`.

Document the endpoint in the README next to the other order endpoints.
