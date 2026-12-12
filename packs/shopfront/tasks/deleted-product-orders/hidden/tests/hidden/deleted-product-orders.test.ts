import { describe, expect, test } from "vitest";
import { shop } from "./_client.ts";

async function orderWithTwoProducts() {
  const s = shop();
  const widget = await s.product("Widget", 1000, 10);
  const gadget = await s.product("Gadget", 250, 10);
  const placed = await s.buy("ann", [
    [widget, 2],
    [gadget, 4],
  ]);
  expect(placed.status).toBe(201);
  return { s, widget, gadget, order: placed.body };
}

describe("orders outlive their products", () => {
  test("fetching an order still works after a product is deleted", async () => {
    const { s, widget, order } = await orderWithTwoProducts();
    expect((await s.del(`/products/${widget}`)).status).toBe(204);
    const r = await s.get(`/orders/${order.id}`);
    expect(r.status).toBe(200);
    expect(r.body.totalCents).toBe(order.totalCents);
  });

  test("the order keeps the original names and prices", async () => {
    const { s, widget, gadget, order } = await orderWithTwoProducts();
    await s.del(`/products/${widget}`);
    const r = await s.get(`/orders/${order.id}`);
    expect(r.body.lines).toEqual([
      { productId: widget, name: "Widget", quantity: 2, unitPriceCents: 1000, lineTotalCents: 2000 },
      { productId: gadget, name: "Gadget", quantity: 4, unitPriceCents: 250, lineTotalCents: 1000 },
    ]);
    expect(r.body).toMatchObject({ subtotalCents: 3000, taxCents: 300, totalCents: 3300 });
  });

  test("the order list loads for a customer with a deleted product", async () => {
    const { s, widget, gadget, order } = await orderWithTwoProducts();
    await s.del(`/products/${widget}`);
    await s.del(`/products/${gadget}`);
    const r = await s.get("/orders?customerId=ann");
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toEqual(order);
  });

  test("a deleted product does not break other customers' history", async () => {
    const s = shop();
    const doomed = await s.product("Doomed", 100, 10);
    const kept = await s.product("Kept", 200, 10);
    await s.buy("ann", [[doomed, 1]]);
    await s.buy("bob", [[kept, 1]]);
    await s.del(`/products/${doomed}`);
    const bob = await s.get("/orders?customerId=bob");
    expect(bob.status).toBe(200);
    expect(bob.body.items[0].lines[0].name).toBe("Kept");
    expect((await s.get("/orders")).status).toBe(200);
  });

  test("a later price change does not alter past orders", async () => {
    const { s, widget, order } = await orderWithTwoProducts();
    await s.patch(`/products/${widget}`, { priceCents: 5000 });
    const r = await s.get(`/orders/${order.id}`);
    expect(r.body.lines[0]).toMatchObject({ productId: widget, unitPriceCents: 1000, lineTotalCents: 2000 });
    expect(r.body).toMatchObject({ subtotalCents: 3000, totalCents: 3300 });
    const list = await s.get("/orders?customerId=ann");
    expect(list.body.items[0].lines[0].unitPriceCents).toBe(1000);
  });

  test("new orders use the new price while old ones keep the old one", async () => {
    const { s, widget, order } = await orderWithTwoProducts();
    await s.patch(`/products/${widget}`, { priceCents: 1500 });
    const later = await s.buy("bob", [[widget, 1]]);
    expect(later.body.lines[0].unitPriceCents).toBe(1500);
    expect((await s.get(`/orders/${order.id}`)).body.lines[0].unitPriceCents).toBe(1000);
  });

  test("a cart holding a deleted product drops that line", async () => {
    const s = shop();
    const doomed = await s.product("Doomed", 1000, 10);
    const kept = await s.product("Kept", 200, 10);
    const cart = await s.cart([
      [doomed, 1],
      [kept, 2],
    ]);
    await s.del(`/products/${doomed}`);
    const r = await s.get(`/carts/${cart}`);
    expect(r.status).toBe(200);
    expect(r.body.lines.map((l: { productId: string }) => l.productId)).toEqual([kept]);
    expect(r.body).toMatchObject({ subtotalCents: 400, taxCents: 40, totalCents: 440 });
  });

  test("checking out such a cart buys only what still exists", async () => {
    const s = shop();
    const doomed = await s.product("Doomed", 1000, 10);
    const kept = await s.product("Kept", 200, 10);
    const cart = await s.cart([
      [doomed, 1],
      [kept, 2],
    ]);
    await s.del(`/products/${doomed}`);
    const r = await s.post(`/carts/${cart}/checkout`, { customerId: "ann" });
    expect(r.status).toBe(201);
    expect(r.body.lines).toHaveLength(1);
    expect(r.body.totalCents).toBe(440);
    expect(await s.stock(kept)).toBe(8);
  });

  test("a cart of only deleted products is an empty cart", async () => {
    const s = shop();
    const doomed = await s.product("Doomed", 1000, 10);
    const cart = await s.cart([[doomed, 1]]);
    await s.del(`/products/${doomed}`);
    expect((await s.get(`/carts/${cart}`)).body).toMatchObject({ lines: [], totalCents: 0 });
    const r = await s.post(`/carts/${cart}/checkout`, { customerId: "ann" });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: "empty_cart" });
  });
});
