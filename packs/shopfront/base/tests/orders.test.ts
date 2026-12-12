import { describe, expect, test } from "vitest";
import { shop } from "./helpers.ts";

describe("checkout", () => {
  test("creates an order, takes stock and consumes the cart", async () => {
    const s = shop();
    const widget = await s.product("Widget", 1234, 5);
    const cart = await s.cart([[widget, 2]]);
    const r = await s.post(`/carts/${cart}/checkout`, { customerId: "ann" });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      id: "o1",
      customerId: "ann",
      status: "placed",
      subtotalCents: 2468,
      taxCents: 247,
      totalCents: 2715,
    });
    expect((await s.get(`/inventory/${widget}`)).body.stock).toBe(3);
    expect((await s.get(`/carts/${cart}`)).status).toBe(404);
    expect((await s.get("/orders/o1")).body).toEqual(r.body);
  });

  test("not enough stock is a 409 and changes nothing", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 1);
    const cart = await s.cart([[widget, 2]]);
    const r = await s.post(`/carts/${cart}/checkout`, { customerId: "ann" });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: "insufficient_stock" });
    expect((await s.get(`/inventory/${widget}`)).body.stock).toBe(1);
    expect((await s.get(`/carts/${cart}`)).status).toBe(200);
  });

  test("a declined payment is a 402 and keeps cart and stock", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 2);
    const cart = await s.cart([[widget, 1]]);
    const r = await s.post(`/carts/${cart}/checkout`, { customerId: "declined" });
    expect(r.status).toBe(402);
    expect(r.body).toEqual({ error: "payment_declined" });
    expect((await s.get(`/inventory/${widget}`)).body.stock).toBe(2);
    expect((await s.get(`/carts/${cart}`)).status).toBe(200);
  });

  test("empty carts, missing carts and missing customers", async () => {
    const s = shop();
    const cart = await s.cart();
    expect((await s.post(`/carts/${cart}/checkout`, { customerId: "ann" })).body).toEqual({ error: "empty_cart" });
    expect((await s.post("/carts/nope/checkout", { customerId: "ann" })).body).toEqual({ error: "cart_not_found" });
    expect((await s.post(`/carts/${cart}/checkout`, {})).body).toEqual({ error: "invalid_customer" });
  });

  test("a coupon applied to the cart is carried onto the order", async () => {
    const s = shop();
    const widget = await s.product("Widget", 1000, 5);
    await s.post("/coupons", { code: "SAVE5", kind: "fixed", value: 500 });
    const cart = await s.cart([[widget, 2]]);
    await s.post(`/carts/${cart}/coupon`, { code: "SAVE5" });
    const r = await s.post(`/carts/${cart}/checkout`, { customerId: "ann" });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ couponCode: "SAVE5", discountCents: 500, totalCents: 1650 });
  });
});

describe("orders", () => {
  test("the list is newest first with a default page", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 50);
    await s.order("ann", [[widget, 1]]);
    await s.order("bob", [[widget, 1]]);
    await s.order("ann", [[widget, 2]]);
    const r = await s.get("/orders");
    expect(r.status).toBe(200);
    expect(r.body.items.map((o: { id: string }) => o.id)).toEqual(["o3", "o2", "o1"]);
    expect(r.body).toMatchObject({ total: 3, page: 1, pageSize: 20 });
    const ann = await s.get("/orders?customerId=ann");
    expect(ann.body.items.map((o: { id: string }) => o.id)).toEqual(["o3", "o1"]);
  });

  test("bad paging is a 400", async () => {
    const s = shop();
    for (const q of ["page=0", "page=x", "pageSize=0", "pageSize=101"]) {
      expect((await s.get(`/orders?${q}`)).body).toEqual({ error: "invalid_pagination" });
    }
  });

  test("an unknown order is a 404", async () => {
    const s = shop();
    expect((await s.get("/orders/o9")).body).toEqual({ error: "order_not_found" });
    expect((await s.post("/orders/o9/cancel")).status).toBe(404);
  });

  test("cancelling puts the units back and marks the order", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 5);
    const placed = await s.order("ann", [[widget, 3]]);
    expect((await s.get(`/inventory/${widget}`)).body.stock).toBe(2);
    const r = await s.post(`/orders/${placed.body.id}/cancel`);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("cancelled");
    expect((await s.get(`/inventory/${widget}`)).body.stock).toBe(5);
  });
});
