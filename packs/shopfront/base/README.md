# Shopfront

A small in-memory shop API: a product catalog, stock levels, coupons, carts, checkout and orders.
TypeScript, Node 22, no runtime dependencies.

```
npm ci
npm test            # vitest
npm run typecheck   # tsc --noEmit
npm start           # node src/server.ts, port 3000 (PORT overrides)
```

The public contract is `createApp()` in `src/app.ts` and this HTTP API. `createApp()` returns
`{ fetch(request: Request): Promise<Response> }` with its own empty state on every call; there is
no database and nothing is persisted. How the code behind it is organised is not part of the
contract.

## Conventions

- Requests and responses are JSON. A body that is not a JSON object is `400 invalid_json`.
- Errors are `{ "error": "<code>" }` with status 400 (bad input), 402 (payment declined), 404
  (not found) or 409 (conflicts with current state). An unknown route is `404 not_found`.
- Money is an integer number of cents. There are no fractional cents anywhere.
- Product ids look like `p1`, carts `c1`, orders `o1`.

## Pricing rules

For a cart or an order:

- `lineTotalCents = unitPriceCents * quantity`
- `subtotalCents` is the sum of the line totals.
- `discountCents` is the coupon's discount computed from the **subtotal** (never from subtotal plus
  tax), and never more than the subtotal.
- `taxCents` is 10% of `subtotalCents - discountCents`, rounded with `Math.round`.
- `totalCents = subtotalCents - discountCents + taxCents`, and is never below 0.
- `totalFormatted` is the total in US style with two decimals and thousands separators:
  `$0.00`, `$3.00`, `$10.50`, `$1,234.50`, `$1,000,000.00`.

Cart and order bodies carry `lines` (each `{ productId, name, quantity, unitPriceCents,
lineTotalCents }`), `subtotalCents`, `discountCents`, `taxCents`, `totalCents` and `totalFormatted`.

## Products

| Request | Success | Errors |
| --- | --- | --- |
| `POST /products` `{ name, priceCents, stock, visible? }` | 201 product (`visible` defaults to `true`) | 400 `invalid_product` |
| `GET /products?search=` | 200 `{ items: [product] }` in creation order | |
| `GET /products/:id` | 200 product | 404 `product_not_found` |
| `PATCH /products/:id` `{ priceCents }` | 200 product | 404 `product_not_found`, 400 `invalid_product` |
| `DELETE /products/:id` | 204 | 404 `product_not_found` |
| `GET /inventory/:productId` | 200 `{ productId, stock }` | 404 `product_not_found` |

A product is `{ id, name, priceCents, visible }`. `priceCents` and `stock` are whole numbers, 0 or
more.

Hidden products (`visible: false`) are not for sale: they are left out of `GET /products` and of
every search, and `GET /products/:id` answers 404 for them. They can still be patched, deleted and
inspected through `/inventory`, and cannot be added to a cart.

`search` is a case-insensitive substring match on the name. An empty or missing `search` lists
every visible product.

Deleting a product does not touch orders already placed: they keep the names, prices and totals
they had when they were placed. A cart that still holds a deleted product ignores that line.

## Coupons

| Request | Success | Errors |
| --- | --- | --- |
| `POST /coupons` `{ code, kind, value, minSpendCents? }` | 201 coupon | 400 `invalid_coupon`, 409 `coupon_exists` |

`kind` is `percent` (`value` 1 to 100) or `fixed` (`value` in cents, 1 or more). `minSpendCents`
defaults to 0. A percent coupon takes `round(subtotalCents * value / 100)` off the subtotal; a fixed
coupon takes `value` off, down to a subtotal of 0 at most.

## Carts and checkout

| Request | Success | Errors |
| --- | --- | --- |
| `POST /carts` | 201 cart | |
| `GET /carts/:id` | 200 cart | 404 `cart_not_found` |
| `PUT /carts/:id/lines/:productId` `{ quantity }` | 200 cart | 404 `cart_not_found`, 404 `product_not_found`, 400 `invalid_quantity` |
| `POST /carts/:id/coupon` `{ code }` | 200 cart | 404 `coupon_not_found`, 409 `coupon_min_spend` |
| `POST /carts/:id/checkout` `{ customerId }` | 201 order | 400 `invalid_customer`, 404 `cart_not_found`, 409 `empty_cart`, 409 `insufficient_stock`, 409 `checkout_in_progress`, 402 `payment_declined` |

A cart is `{ id, couponCode, lines, ...totals }`.

- `quantity` is a whole number. A positive quantity sets the line (adding it if it is not there); 0
  removes the line; anything else (negative, fractional, not a number) is `400 invalid_quantity`
  and changes nothing. Other lines are never touched.
- A coupon whose `minSpendCents` is above the cart's current subtotal is `409 coupon_min_spend`
  and is not applied. The discount follows the cart's subtotal from then on.
- Checkout charges the customer, takes the units out of stock, creates the order and discards the
  cart. The customer id `declined` is always declined: the response is `402 payment_declined`,
  stock is unchanged and the cart is kept.
- Checkout needs every line to be in stock (`409 insufficient_stock` otherwise). Stock never goes
  below zero, however many checkouts run at once: when two carts compete for the last unit, one
  gets the order and the other gets `409 insufficient_stock`.

## Orders

An order is `{ id, customerId, status, couponCode, lines, ...totals }` with `status` either
`placed` or `cancelled`. Lines and totals are fixed when the order is placed.

| Request | Success | Errors |
| --- | --- | --- |
| `GET /orders/:id` | 200 order | 404 `order_not_found` |
| `GET /orders?customerId=&page=&pageSize=` | 200 `{ items, total, page, pageSize }` | 400 `invalid_pagination` |
| `POST /orders/:id/cancel` | 200 order | 404 `order_not_found`, 409 `already_cancelled` |

- The list is newest first. `page` defaults to 1 and `pageSize` to 20 (at most 100). `total` counts
  every order that matches `customerId`, not only the ones on the page. A page past the end has
  empty `items`.
- Cancelling puts every unit of the order back in stock, exactly once. Cancelling again is
  `409 already_cancelled` and changes nothing. A cancelled order keeps its lines.
