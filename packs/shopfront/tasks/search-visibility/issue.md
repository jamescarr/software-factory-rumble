---
title: Search misses products and shows hidden ones
tier: 2
kind: bug
---
Two things are wrong with finding products.

First, search only finds a product when the text is exactly the start of its name in exactly the same capitalisation. Searching for "widget" does not find "Widget", and searching for "gadget" does not find "Super Gadget". Search should be case-insensitive and match anywhere in the name.

Second, products we have marked as hidden still show up. They appear in the product list and in search results, and anyone who knows the id can open one directly. Hidden products should not appear in the list or in search, and asking for one by id should say it does not exist. An empty search should list every visible product. We still need to be able to manage hidden products, so editing, deleting and checking stock on them must keep working.
