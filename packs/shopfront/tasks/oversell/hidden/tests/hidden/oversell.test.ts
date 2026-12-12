import { describe, expect, test } from "vitest";
import { type Shop, shop } from "./_client.ts";

async function carts(s: Shop, product: string, count: number, quantity = 1) {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push(await s.cart([[product, quantity]]));
  return ids;
}

describe("concurrent checkouts", () => {
  test("two checkouts for the last unit: exactly one wins", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 1);
    const [a, b] = await carts(s, widget, 2);
    const results = await Promise.all([
      s.post(`/carts/${a}/checkout`, { customerId: "ann" }),
      s.post(`/carts/${b}/checkout`, { customerId: "bob" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)?.body).toEqual({ error: "insufficient_stock" });
    expect(await s.stock(widget)).toBe(0);
  });

  test("ten carts, three units: three orders and stock never negative", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 3);
    const ids = await carts(s, widget, 10);
    const results = await Promise.all(ids.map((id, i) => s.post(`/carts/${id}/checkout`, { customerId: `c${i}` })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
    expect(await s.stock(widget)).toBe(0);
    expect((await s.get("/orders?pageSize=100")).body.total).toBe(3);
  });

  test("larger carts compete for the same stock", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 5);
    const ids = await carts(s, widget, 4, 2);
    const results = await Promise.all(ids.map((id) => s.post(`/carts/${id}/checkout`, { customerId: "ann" })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(await s.stock(widget)).toBe(1);
  });

  test("stock left after the rush equals stock minus units sold", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 20);
    const ids = await carts(s, widget, 8, 3);
    const results = await Promise.all(ids.map((id) => s.post(`/carts/${id}/checkout`, { customerId: "ann" })));
    const sold = results.filter((r) => r.status === 201).length * 3;
    expect(sold).toBe(18);
    expect(await s.stock(widget)).toBe(20 - sold);
  });

  test("a declined payment leaves stock unchanged", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 5);
    const cart = await s.cart([[widget, 2]]);
    const r = await s.post(`/carts/${cart}/checkout`, { customerId: "declined" });
    expect(r.status).toBe(402);
    expect(r.body).toEqual({ error: "payment_declined" });
    expect(await s.stock(widget)).toBe(5);
  });

  test("units held by a declined payment come back for the next buyer", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 1);
    const [declined, buyer] = await carts(s, widget, 2);
    const first = await s.post(`/carts/${declined}/checkout`, { customerId: "declined" });
    expect(first.status).toBe(402);
    const second = await s.post(`/carts/${buyer}/checkout`, { customerId: "bob" });
    expect(second.status).toBe(201);
    expect(await s.stock(widget)).toBe(0);
  });

  test("a cart that is short on one line buys nothing", async () => {
    const s = shop();
    const plenty = await s.product("Plenty", 100, 10);
    const scarce = await s.product("Scarce", 100, 1);
    const cart = await s.cart([
      [plenty, 2],
      [scarce, 2],
    ]);
    const r = await s.post(`/carts/${cart}/checkout`, { customerId: "ann" });
    expect(r.status).toBe(409);
    expect(await s.stock(plenty)).toBe(10);
    expect(await s.stock(scarce)).toBe(1);
  });

  test("a sold-out product stays sold out", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 1);
    const [a, b, c] = await carts(s, widget, 3);
    await Promise.all([
      s.post(`/carts/${a}/checkout`, { customerId: "ann" }),
      s.post(`/carts/${b}/checkout`, { customerId: "bob" }),
    ]);
    const late = await s.post(`/carts/${c}/checkout`, { customerId: "cy" });
    expect(late.status).toBe(409);
    expect(await s.stock(widget)).toBe(0);
  });
});
