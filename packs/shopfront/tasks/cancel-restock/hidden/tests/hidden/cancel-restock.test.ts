import { describe, expect, test } from "vitest";
import { shop } from "./_client.ts";

async function placed(quantity = 3, stock = 10) {
  const s = shop();
  const widget = await s.product("Widget", 500, stock);
  const order = await s.buy("ann", [[widget, quantity]]);
  expect(order.status).toBe(201);
  return { s, widget, orderId: order.body.id as string, stock, quantity };
}

describe("cancelling an order", () => {
  test("the first cancel marks the order and restocks it", async () => {
    const { s, widget, orderId, stock, quantity } = await placed();
    expect(await s.stock(widget)).toBe(stock - quantity);
    const r = await s.post(`/orders/${orderId}/cancel`);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("cancelled");
    expect(await s.stock(widget)).toBe(stock);
  });

  test("a second cancel is refused", async () => {
    const { s, orderId } = await placed();
    await s.post(`/orders/${orderId}/cancel`);
    const r = await s.post(`/orders/${orderId}/cancel`);
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: "already_cancelled" });
  });

  test("a second cancel does not restock again", async () => {
    const { s, widget, orderId, stock } = await placed();
    await s.post(`/orders/${orderId}/cancel`);
    await s.post(`/orders/${orderId}/cancel`);
    expect(await s.stock(widget)).toBe(stock);
  });

  test("stock equals the pre-order level after any number of cancels", async () => {
    const { s, widget, orderId, stock } = await placed(4, 9);
    for (let i = 0; i < 6; i++) await s.post(`/orders/${orderId}/cancel`);
    expect(await s.stock(widget)).toBe(stock);
  });

  test("a cancelled order keeps its lines and totals", async () => {
    const { s, widget, orderId } = await placed();
    const before = (await s.get(`/orders/${orderId}`)).body;
    await s.post(`/orders/${orderId}/cancel`);
    await s.post(`/orders/${orderId}/cancel`);
    const after = (await s.get(`/orders/${orderId}`)).body;
    expect(after.status).toBe("cancelled");
    expect(after.lines).toEqual(before.lines);
    expect(after.lines[0]).toMatchObject({ productId: widget, quantity: 3 });
    expect(after.totalCents).toBe(before.totalCents);
  });

  test("cancelling one order leaves other orders' units alone", async () => {
    const s = shop();
    const widget = await s.product("Widget", 500, 10);
    const first = await s.buy("ann", [[widget, 2]]);
    const second = await s.buy("bob", [[widget, 3]]);
    expect(await s.stock(widget)).toBe(5);
    await s.post(`/orders/${first.body.id}/cancel`);
    await s.post(`/orders/${first.body.id}/cancel`);
    expect(await s.stock(widget)).toBe(7);
    expect((await s.get(`/orders/${second.body.id}`)).body.status).toBe("placed");
  });

  test("every product on the order is restocked exactly once", async () => {
    const s = shop();
    const a = await s.product("A", 100, 5);
    const b = await s.product("B", 100, 5);
    const order = await s.buy("ann", [
      [a, 2],
      [b, 1],
    ]);
    await s.post(`/orders/${order.body.id}/cancel`);
    await s.post(`/orders/${order.body.id}/cancel`);
    expect(await s.stock(a)).toBe(5);
    expect(await s.stock(b)).toBe(5);
  });

  test("an unknown order is a 404", async () => {
    const s = shop();
    const r = await s.post("/orders/o404/cancel");
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "order_not_found" });
  });
});
