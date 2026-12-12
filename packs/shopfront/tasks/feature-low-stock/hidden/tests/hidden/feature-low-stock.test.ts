import { describe, expect, test } from "vitest";
import { type Shop, shop } from "./_client.ts";

type Item = { productId: string; name: string; stock: number };

async function report(s: Shop, query = "") {
  const r = await s.get(`/reports/low-stock${query}`);
  return { status: r.status, items: (r.body?.items ?? []) as Item[], body: r.body };
}

async function seeded() {
  const s = shop();
  await s.product("Zero", 100, 0);
  await s.product("Three", 100, 3);
  await s.product("Five", 100, 5);
  await s.product("Six", 100, 6);
  await s.product("Ten", 100, 10);
  return s;
}

describe("low-stock report", () => {
  test("the default threshold is 5, inclusive", async () => {
    const s = await seeded();
    const r = await report(s);
    expect(r.status).toBe(200);
    expect(r.items.map((i) => i.name)).toEqual(["Zero", "Three", "Five"]);
  });

  test("threshold picks the cut-off", async () => {
    const s = await seeded();
    expect((await report(s, "?threshold=3")).items.map((i) => i.name)).toEqual(["Zero", "Three"]);
    expect((await report(s, "?threshold=0")).items.map((i) => i.name)).toEqual(["Zero"]);
    expect((await report(s, "?threshold=6")).items.map((i) => i.name)).toEqual(["Zero", "Three", "Five", "Six"]);
    expect((await report(s, "?threshold=1000")).items).toHaveLength(5);
  });

  test("items carry exactly productId, name and stock", async () => {
    const s = shop();
    const id = await s.product("Widget", 100, 2);
    const r = await report(s);
    expect(r.body).toEqual({ items: [{ productId: id, name: "Widget", stock: 2 }] });
  });

  test("sorted by stock, then by name", async () => {
    const s = shop();
    await s.product("Charlie", 100, 4);
    await s.product("Beta", 100, 2);
    await s.product("Alpha", 100, 2);
    await s.product("Delta", 100, 0);
    const r = await report(s);
    expect(r.items.map((i) => `${i.stock}:${i.name}`)).toEqual(["0:Delta", "2:Alpha", "2:Beta", "4:Charlie"]);
  });

  test("hidden products are left out", async () => {
    const s = shop();
    await s.product("Shown", 100, 1);
    await s.product("Secret", 100, 1, false);
    expect((await report(s)).items.map((i) => i.name)).toEqual(["Shown"]);
  });

  test("deleted products are left out", async () => {
    const s = shop();
    const gone = await s.product("Gone", 100, 1);
    await s.product("Here", 100, 1);
    await s.del(`/products/${gone}`);
    expect((await report(s)).items.map((i) => i.name)).toEqual(["Here"]);
  });

  test("the report follows stock as it sells", async () => {
    const s = shop();
    const widget = await s.product("Widget", 100, 7);
    expect((await report(s)).items).toEqual([]);
    await s.buy("ann", [[widget, 3]]);
    const r = await report(s);
    expect(r.items).toEqual([{ productId: widget, name: "Widget", stock: 4 }]);
  });

  test("an empty shop reports nothing", async () => {
    const s = shop();
    const r = await report(s);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ items: [] });
  });

  test("a threshold that is not a whole number of 0 or more is a 400", async () => {
    const s = await seeded();
    for (const bad of ["abc", "-1", "2.5", "1e2", ""]) {
      const r = await s.get(`/reports/low-stock?threshold=${encodeURIComponent(bad)}`);
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: "invalid_threshold" });
    }
  });
});
