---
title: Order list page 2 shows the same orders as page 1
tier: 1
kind: bug
---
When I ask for the second page of the order list I get exactly the same orders as the first page, however many orders there are. The `total` that comes back is also wrong: it is just the number of orders on the page, not the number of orders there are.

Filtering by customer has the same problem. What I expect: the list is newest first, each page carries on where the previous one stopped, the last page can be shorter than the page size, a page beyond the end is empty, and `total` is the number of all orders that match (the whole list, or that customer's orders when filtered), whichever page I am on.
