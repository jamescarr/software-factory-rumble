import { describe, expect, test } from "vitest";
import { shop } from "./_client.ts";

async function cartWith(subtotalCents: number, quantity = 1) {
  const s = shop();
  const product = await s.product("Item", subtotalCents / quantity, 50);
  const cart = await s.cart([[product, quantity]]);
  return { s, product, cart };
}

describe("coupon amounts", () => {
  test("a percent coupon is taken from the subtotal, then tax is charged on the rest", async () => {
    const { s, cart } = await cartWith(2000, 2);
    await s.post("/coupons", { code: "TEN", kind: "percent", value: 10 });
    const r = await s.post(`/carts/${cart}/coupon`, { code: "TEN" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      couponCode: "TEN",
      subtotalCents: 2000,
      discountCents: 200,
      taxCents: 180,
      totalCents: 1980,
    });
  });

  test("percent discounts are rounded to the nearest cent", async () => {
    const { s, cart } = await cartWith(1999);
    await s.post("/coupons", { code: "FIFTEEN", kind: "percent", value: 15 });
    const r = await s.post(`/carts/${cart}/coupon`, { code: "FIFTEEN" });
    expect(r.body).toMatchObject({ discountCents: 300, taxCents: 170, totalCents: 1869 });
  });

  test("a fixed coupon larger than the subtotal cannot push the total below zero", async () => {
    const { s, cart } = await cartWith(500);
    await s.post("/coupons", { code: "BIG", kind: "fixed", value: 1000 });
    const r = await s.post(`/carts/${cart}/coupon`, { code: "BIG" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ subtotalCents: 500, discountCents: 500, taxCents: 0, totalCents: 0 });
  });

  test("a coupon equal to the subtotal leaves nothing to pay", async () => {
    const { s, cart } = await cartWith(700);
    await s.post("/coupons", { code: "EXACT", kind: "fixed", value: 700 });
    await s.post("/coupons", { code: "ALL", kind: "percent", value: 100 });
    expect((await s.post(`/carts/${cart}/coupon`, { code: "EXACT" })).body).toMatchObject({ discountCents: 700, totalCents: 0 });
    expect((await s.post(`/carts/${cart}/coupon`, { code: "ALL" })).body).toMatchObject({ discountCents: 700, totalCents: 0 });
  });

  test("a fixed coupon smaller than the subtotal is applied in full", async () => {
    const { s, cart } = await cartWith(1000);
    await s.post("/coupons", { code: "TWO", kind: "fixed", value: 200 });
    const r = await s.post(`/carts/${cart}/coupon`, { code: "TWO" });
    expect(r.body).toMatchObject({ discountCents: 200, taxCents: 80, totalCents: 880 });
  });

  test("the discount follows the cart when quantities change", async () => {
    const { s, product, cart } = await cartWith(1000);
    await s.post("/coupons", { code: "HALF", kind: "percent", value: 50 });
    await s.post(`/carts/${cart}/coupon`, { code: "HALF" });
    const r = await s.put(`/carts/${cart}/lines/${product}`, { quantity: 4 });
    expect(r.body).toMatchObject({ subtotalCents: 4000, discountCents: 2000, taxCents: 200, totalCents: 2200 });
  });

  test("an order keeps the discounted totals", async () => {
    const { s, cart } = await cartWith(2000, 2);
    await s.post("/coupons", { code: "TEN", kind: "percent", value: 10 });
    await s.post(`/carts/${cart}/coupon`, { code: "TEN" });
    const placed = await s.post(`/carts/${cart}/checkout`, { customerId: "ann" });
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({ couponCode: "TEN", discountCents: 200, taxCents: 180, totalCents: 1980 });
    expect((await s.get(`/orders/${placed.body.id}`)).body.totalCents).toBe(1980);
  });
});

describe("minimum spend", () => {
  test("a cart below the minimum is refused and keeps no coupon", async () => {
    const { s, cart } = await cartWith(4999);
    await s.post("/coupons", { code: "BIGSPEND", kind: "fixed", value: 500, minSpendCents: 5000 });
    const r = await s.post(`/carts/${cart}/coupon`, { code: "BIGSPEND" });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: "coupon_min_spend" });
    const after = (await s.get(`/carts/${cart}`)).body;
    expect(after.couponCode).toBeNull();
    expect(after.discountCents).toBe(0);
  });

  test("a cart exactly at the minimum is accepted", async () => {
    const { s, cart } = await cartWith(5000);
    await s.post("/coupons", { code: "BIGSPEND", kind: "fixed", value: 500, minSpendCents: 5000 });
    const r = await s.post(`/carts/${cart}/coupon`, { code: "BIGSPEND" });
    expect(r.status).toBe(200);
    expect(r.body.discountCents).toBe(500);
  });

  test("the minimum is checked against the subtotal before the discount", async () => {
    const { s, cart } = await cartWith(6000, 2);
    await s.post("/coupons", { code: "HALF", kind: "percent", value: 50, minSpendCents: 6000 });
    const r = await s.post(`/carts/${cart}/coupon`, { code: "HALF" });
    expect(r.status).toBe(200);
    expect(r.body.discountCents).toBe(3000);
  });

  test("an unknown code is a 404", async () => {
    const { s, cart } = await cartWith(1000);
    const r = await s.post(`/carts/${cart}/coupon`, { code: "NOPE" });
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "coupon_not_found" });
  });
});
