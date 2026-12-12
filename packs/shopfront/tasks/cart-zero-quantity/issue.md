---
title: Setting quantity to 0 leaves an empty line in the cart
tier: 1
kind: bug
---
When a customer sets an item's quantity to 0 in their cart, the item does not go away. It stays in the cart as a line with quantity 0, so the cart page shows "Widget x 0". I would expect setting the quantity to 0 to take the item out of the cart, with the cart totals updating to match and every other line left as it was.

While looking at this I found that a cart will also accept a quantity of -3 or 1.5. Quantities are whole numbers, so anything else should be rejected as a bad request, and the cart should stay exactly as it was.
