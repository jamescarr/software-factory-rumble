import { describe, expect, test } from "vitest";
import { shop } from "./_client.ts";

// Order: 2 x A at 1000 and 1 x B at 500 -> subtotal 2500, tax 250, total 2750 (no coupon).
async function placed(coupon?: { code: string; value: number }) {
  const s = shop();
  const a = await s.product("A", 1000, 10);
  const b = await s.product("B", 500, 10);
  const cart = await s.cart([
    [a, 2],
    [b, 1],
  ]);
  if (coupon) {
    await s.post("/coupons", { code: coupon.code, kind: "fixed", value: coupon.value });
    await s.post(`/carts/${cart}/coupon`, { code: coupon.code });
  }
  const order = await s.post(`/carts/${cart}/checkout`, { customerId: "ann" });
  expect(order.status).toBe(201);
  return { s, a, b, orderId: order.body.id as string, total: order.body.totalCents as number };
}

describe("returns", () => {
  test("returning a whole line refunds its share of the total", async () => {
    const { s, a, orderId, total } = await placed();
    expect(total).toBe(2750);
    const r = await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 2 }] });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({
      id: "r1",
      orderId,
      refundCents: 2200,
      lines: [{ productId: a, quantity: 2 }],
    });
  });

  test("a partial return refunds in proportion", async () => {
    const { s, a, orderId } = await placed();
    const r = await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 1 }] });
    expect(r.status).toBe(201);
    expect(r.body.refundCents).toBe(1100);
  });

  test("several lines in one return add up", async () => {
    const { s, a, b, orderId } = await placed();
    const r = await s.post(`/orders/${orderId}/returns`, {
      lines: [
        { productId: a, quantity: 1 },
        { productId: b, quantity: 1 },
      ],
    });
    expect(r.body.refundCents).toBe(1100 + 550);
    expect(r.body.lines).toHaveLength(2);
  });

  test("the order discount is shared out in proportion", async () => {
    const { s, a, b, orderId, total } = await placed({ code: "OFF250", value: 250 });
    expect(total).toBe(2475);
    const first = await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: b, quantity: 1 }] });
    expect(first.body.refundCents).toBe(495);
    const second = await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 2 }] });
    expect(second.body.refundCents).toBe(1980);
    expect(first.body.refundCents + second.body.refundCents).toBe(total);
  });

  test("returned units go back on the shelf", async () => {
    const { s, a, b, orderId } = await placed();
    expect(await s.stock(a)).toBe(8);
    await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 1 }] });
    expect(await s.stock(a)).toBe(9);
    await s.post(`/orders/${orderId}/returns`, {
      lines: [
        { productId: a, quantity: 1 },
        { productId: b, quantity: 1 },
      ],
    });
    expect(await s.stock(a)).toBe(10);
    expect(await s.stock(b)).toBe(10);
  });

  test("returning more than was bought is refused, counting earlier returns", async () => {
    const { s, a, orderId } = await placed();
    const tooMany = await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 3 }] });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body).toEqual({ error: "return_exceeds_purchased" });
    expect((await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 1 }] })).status).toBe(201);
    const again = await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 2 }] });
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: "return_exceeds_purchased" });
    expect(await s.stock(a)).toBe(9);
    expect((await s.get(`/orders/${orderId}`)).body.returns).toHaveLength(1);
  });

  test("a product that is not on the order cannot be returned", async () => {
    const { s, orderId } = await placed();
    const other = await s.product("Other", 100, 1);
    const r = await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: other, quantity: 1 }] });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: "return_exceeds_purchased" });
  });

  test("a return that is partly too large records nothing", async () => {
    const { s, a, b, orderId } = await placed();
    const r = await s.post(`/orders/${orderId}/returns`, {
      lines: [
        { productId: a, quantity: 1 },
        { productId: b, quantity: 2 },
      ],
    });
    expect(r.status).toBe(409);
    expect(await s.stock(a)).toBe(8);
    expect((await s.get(`/orders/${orderId}`)).body.refundedCents).toBe(0);
  });

  test("a cancelled order cannot have returns", async () => {
    const { s, a, orderId } = await placed();
    await s.post(`/orders/${orderId}/cancel`);
    const r = await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 1 }] });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: "order_cancelled" });
  });

  test("the order lists its returns and what has been refunded", async () => {
    const { s, a, b, orderId } = await placed();
    const fresh = (await s.get(`/orders/${orderId}`)).body;
    expect(fresh.returns).toEqual([]);
    expect(fresh.refundedCents).toBe(0);
    await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: a, quantity: 1 }] });
    await s.post(`/orders/${orderId}/returns`, { lines: [{ productId: b, quantity: 1 }] });
    const order = (await s.get(`/orders/${orderId}`)).body;
    expect(order.returns.map((r: { id: string }) => r.id)).toEqual(["r1", "r2"]);
    expect(order.returns.map((r: { refundCents: number }) => r.refundCents)).toEqual([1100, 550]);
    expect(order.refundedCents).toBe(1650);
    expect(order.totalCents).toBe(2750);
    const list = (await s.get("/orders?customerId=ann")).body.items[0];
    expect(list.refundedCents).toBe(1650);
    expect(list.returns).toHaveLength(2);
  });

  test("returning a line in pieces refunds exactly what returning it at once would", async () => {
    const s = shop();
    const c = await s.product("C", 333, 10);
    const order = await s.buy("ann", [[c, 3]]);
    expect(order.body).toMatchObject({ subtotalCents: 999, taxCents: 100, totalCents: 1099 });
    const id = order.body.id as string;
    let refunded = 0;
    for (let i = 0; i < 3; i++) {
      const r = await s.post(`/orders/${id}/returns`, { lines: [{ productId: c, quantity: 1 }] });
      expect(r.status).toBe(201);
      refunded += r.body.refundCents;
    }
    expect(refunded).toBe(1099);
    expect((await s.get(`/orders/${id}`)).body.refundedCents).toBe(1099);
  });

  test("malformed returns are rejected", async () => {
    const { s, a, orderId } = await placed();
    for (const lines of [[], [{ productId: a, quantity: 0 }], [{ productId: a, quantity: -1 }], [{ productId: a, quantity: 1.5 }], "x"]) {
      const r = await s.post(`/orders/${orderId}/returns`, { lines });
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: "invalid_return" });
    }
    expect((await s.post(`/orders/${orderId}/returns`, {})).body).toEqual({ error: "invalid_return" });
  });

  test("an unknown order is a 404", async () => {
    const { s, a } = await placed();
    const r = await s.post("/orders/o404/returns", { lines: [{ productId: a, quantity: 1 }] });
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "order_not_found" });
  });
});
