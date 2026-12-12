import { Carts } from "./cart.ts";
import { Catalog } from "./catalog.ts";
import { Coupons } from "./coupons.ts";
import { Inventory } from "./inventory.ts";
import { Orders } from "./orders.ts";
import { Payments } from "./payments.ts";

export interface Services {
  catalog: Catalog;
  inventory: Inventory;
  coupons: Coupons;
  carts: Carts;
  orders: Orders;
  payments: Payments;
}

/** A fresh, empty set of services; nothing is shared between calls. */
export function createServices(): Services {
  const inventory = new Inventory();
  return {
    catalog: new Catalog(),
    inventory,
    coupons: new Coupons(),
    carts: new Carts(),
    orders: new Orders(inventory),
    payments: new Payments(),
  };
}
