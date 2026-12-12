---
title: Cancelling an order twice inflates stock
tier: 2
kind: bug
---
Our warehouse staff sometimes double-click the cancel button. Every click gives a success answer, and every click puts the order's units back on the shelf, so stock ends up higher than what we ever had. We found a product with 14 in stock that we only ever received 10 of.

Cancelling should only restock once. Cancelling an order that is already cancelled should be refused with the documented conflict error and change nothing. After any number of cancel clicks the stock should be exactly what it was before the order was placed, and the cancelled order should still show what was in it.
