---
title: Percent coupons give the wrong total
tier: 2
kind: bug
---
Customers are getting bigger discounts than they should. Take a $20.00 cart with a 10% coupon. The discount should be $2.00, taken off the $20.00, and then tax is charged on what is left: $18.00 plus $1.80 tax makes $19.80. We are charging less than that, as if the percentage were being worked out on the price with tax already added.

Two more problems with coupons:

- A fixed coupon that is bigger than the cart makes the cart go negative. A $10.00 coupon on a $5.00 cart should simply make the cart free, not produce a negative total or negative tax.
- Coupons can have a minimum spend, and it is ignored. A coupon that needs at least $50.00 can be applied to a $49.99 cart. It should be refused with the documented conflict error and not stay on the cart. A cart at exactly the minimum is fine, and the minimum is measured on the cart's subtotal before the discount.
