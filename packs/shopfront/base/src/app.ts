import { Router } from "./http.ts";
import { mountCarts } from "./routes/carts.ts";
import { mountCatalog } from "./routes/catalog.ts";
import { mountCoupons } from "./routes/coupons.ts";
import { mountOrders } from "./routes/orders.ts";
import { createServices } from "./services.ts";

export interface App {
  fetch(req: Request): Promise<Response>;
}

/** A new shop with empty state. Every call is isolated from every other. */
export function createApp(): App {
  const services = createServices();
  const router = new Router();
  mountCatalog(router, services);
  mountCoupons(router, services);
  mountCarts(router, services);
  mountOrders(router, services);
  return { fetch: (req) => router.handle(req) };
}
