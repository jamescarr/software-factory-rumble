import { describe, expect, test } from "vitest";
import { shop } from "./_client.ts";

async function twoLineCart() {
  const s = shop();
  const widget = await s.product("Widget", 1000, 20);
  const gadget = await s.product("Gadget", 250, 20);
  const cart = await s.cart([
    [widget, 2],
    [gadget, 3],
  ]);
  return { s, widget, gadget, cart };
}

describe("cart quantities", () => {
  test("quantity 0 removes the line and the totals follow", async () => {
    const { s, widget, gadget, cart } = await twoLineCart();
    const r = await s.put(`/carts/${cart}/lines/${widget}`, { quantity: 0 });
    expect(r.status).toBe(200);
    expect(r.body.lines.map((l: { productId: string }) => l.productId)).toEqual([gadget]);
    expect(r.body).toMatchObject({ subtotalCents: 750, taxCents: 75, totalCents: 825 });
    expect((await s.get(`/carts/${cart}`)).body.lines).toHaveLength(1);
  });

  test("other lines are left exactly as they were", async () => {
    const { s, widget, gadget, cart } = await twoLineCart();
    const r = await s.put(`/carts/${cart}/lines/${gadget}`, { quantity: 0 });
    expect(r.body.lines).toEqual([
      { productId: widget, name: "Widget", quantity: 2, unitPriceCents: 1000, lineTotalCents: 2000 },
    ]);
  });

  test("removing every line leaves an empty cart", async () => {
    const { s, widget, gadget, cart } = await twoLineCart();
    await s.put(`/carts/${cart}/lines/${widget}`, { quantity: 0 });
    const r = await s.put(`/carts/${cart}/lines/${gadget}`, { quantity: 0 });
    expect(r.body).toMatchObject({ lines: [], subtotalCents: 0, discountCents: 0, taxCents: 0, totalCents: 0 });
  });

  test("zero for a product that is not in the cart changes nothing", async () => {
    const { s, cart } = await twoLineCart();
    const other = await s.product("Other", 100, 5);
    const before = (await s.get(`/carts/${cart}`)).body;
    const r = await s.put(`/carts/${cart}/lines/${other}`, { quantity: 0 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual(before);
  });

  test("a removed product can be added again", async () => {
    const { s, widget, cart } = await twoLineCart();
    await s.put(`/carts/${cart}/lines/${widget}`, { quantity: 0 });
    const r = await s.put(`/carts/${cart}/lines/${widget}`, { quantity: 4 });
    const lines = r.body.lines.filter((l: { productId: string }) => l.productId === widget);
    expect(lines).toHaveLength(1);
    expect(lines[0].quantity).toBe(4);
  });

  test("a negative quantity is rejected and changes nothing", async () => {
    const { s, widget, cart } = await twoLineCart();
    const before = (await s.get(`/carts/${cart}`)).body;
    const r = await s.put(`/carts/${cart}/lines/${widget}`, { quantity: -1 });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: "invalid_quantity" });
    expect((await s.get(`/carts/${cart}`)).body).toEqual(before);
  });

  test("a fractional quantity is rejected and changes nothing", async () => {
    const { s, widget, cart } = await twoLineCart();
    const before = (await s.get(`/carts/${cart}`)).body;
    const r = await s.put(`/carts/${cart}/lines/${widget}`, { quantity: 1.5 });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: "invalid_quantity" });
    expect((await s.get(`/carts/${cart}`)).body).toEqual(before);
  });

  test("a quantity that is not a number is rejected", async () => {
    const { s, widget, cart } = await twoLineCart();
    for (const quantity of ["2", null, true, [1]]) {
      const r = await s.put(`/carts/${cart}/lines/${widget}`, { quantity });
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: "invalid_quantity" });
    }
    expect((await s.put(`/carts/${cart}/lines/${widget}`, {})).body).toEqual({ error: "invalid_quantity" });
  });

  test("a negative quantity does not create a line for a new product", async () => {
    const { s, cart } = await twoLineCart();
    const other = await s.product("Other", 100, 5);
    const r = await s.put(`/carts/${cart}/lines/${other}`, { quantity: -3 });
    expect(r.status).toBe(400);
    expect((await s.get(`/carts/${cart}`)).body.lines).toHaveLength(2);
  });
});
