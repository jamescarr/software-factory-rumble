import { describe, expect, test } from "vitest";
import { shop } from "./helpers.ts";

describe("carts", () => {
  test("an empty cart totals zero", async () => {
    const s = shop();
    const r = await s.post("/carts");
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ lines: [], subtotalCents: 0, discountCents: 0, taxCents: 0, totalCents: 0 });
    expect((await s.get("/carts/nope")).status).toBe(404);
  });

  test("adding lines prices them with 10% tax", async () => {
    const s = shop();
    const widget = await s.product("Widget", 1234, 10);
    const gadget = await s.product("Gadget", 500, 10);
    const id = await s.cart();
    await s.put(`/carts/${id}/lines/${widget}`, { quantity: 1 });
    const r = await s.put(`/carts/${id}/lines/${gadget}`, { quantity: 2 });
    expect(r.status).toBe(200);
    expect(r.body.lines).toEqual([
      { productId: widget, name: "Widget", quantity: 1, unitPriceCents: 1234, lineTotalCents: 1234 },
      { productId: gadget, name: "Gadget", quantity: 2, unitPriceCents: 500, lineTotalCents: 1000 },
    ]);
    expect(r.body).toMatchObject({ subtotalCents: 2234, discountCents: 0, taxCents: 223, totalCents: 2457 });
  });

  test("setting a quantity again replaces it", async () => {
    const s = shop();
    const widget = await s.product("Widget", 1234, 10);
    const id = await s.cart([[widget, 3]]);
    const r = await s.put(`/carts/${id}/lines/${widget}`, { quantity: 5 });
    expect(r.body.lines).toHaveLength(1);
    expect(r.body.lines[0].quantity).toBe(5);
  });

  test("totalFormatted shows cents", async () => {
    const s = shop();
    const widget = await s.product("Widget", 1234, 10);
    const id = await s.cart([[widget, 1]]);
    expect((await s.get(`/carts/${id}`)).body.totalFormatted).toBe("$13.57");
  });

  test("unknown and hidden products cannot be added", async () => {
    const s = shop();
    const hidden = await s.product("Secret", 100, 1, false);
    const id = await s.cart();
    expect((await s.put(`/carts/${id}/lines/nope`, { quantity: 1 })).body).toEqual({ error: "product_not_found" });
    expect((await s.put(`/carts/${id}/lines/${hidden}`, { quantity: 1 })).body).toEqual({ error: "product_not_found" });
    expect((await s.put("/carts/nope/lines/p1", { quantity: 1 })).body).toEqual({ error: "cart_not_found" });
  });

  test("a non-numeric quantity is rejected", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 5);
    const id = await s.cart();
    const r = await s.put(`/carts/${id}/lines/${widget}`, { quantity: "two" });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: "invalid_quantity" });
  });
});

describe("coupons on carts", () => {
  test("a fixed coupon comes off the subtotal before tax", async () => {
    const s = shop();
    const widget = await s.product("Widget", 1000, 10);
    await s.post("/coupons", { code: "SAVE5", kind: "fixed", value: 500 });
    const id = await s.cart([[widget, 2]]);
    const r = await s.post(`/carts/${id}/coupon`, { code: "SAVE5" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      couponCode: "SAVE5",
      subtotalCents: 2000,
      discountCents: 500,
      taxCents: 150,
      totalCents: 1650,
    });
  });

  test("an unknown code is a 404", async () => {
    const s = shop();
    const id = await s.cart();
    const r = await s.post(`/carts/${id}/coupon`, { code: "NOPE" });
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "coupon_not_found" });
  });
});
