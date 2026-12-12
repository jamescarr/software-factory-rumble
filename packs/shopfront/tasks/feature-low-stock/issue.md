---
title: Low-stock report
tier: 4
kind: feature
---
We keep finding out about products running out when a customer complains. Please add a low-stock report.

**Endpoint.** `GET /reports/low-stock?threshold=N`. It answers `200` with `{ "items": [{ "productId", "name", "stock" }] }`.

**Contents.** Every visible product whose stock is at most `N`, inclusive. Hidden products and deleted products are left out. `threshold` is optional and defaults to 5.

**Order.** Sorted by stock, lowest first, and products with the same stock are sorted by name, ascending.

**Errors.** A `threshold` that is not a whole number of 0 or more (for example `abc`, `-1` or `2.5`) is `400` with `{ "error": "invalid_threshold" }`.

The report reads the live stock, so it changes as products sell, are cancelled, or are restocked. Document the endpoint in the README.
