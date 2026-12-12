---
title: Cart total shows as $10.6
tier: 1
kind: bug
---
The storefront shows prices that do not look like prices. A cart that comes to ten dollars and sixty cents shows "$10.6". A cart that comes to exactly three dollars shows "$3", an empty cart shows "$0", and a big one shows "$1234.5" with no thousands separator.

Totals should read like normal US prices, with two decimals and commas between thousands: $10.60, $3.00, $0.00, $0.50, $1,234.50, $1,000,000.00. The same goes for the total on an order once the customer has checked out.
