import { describe, expect, test } from "vitest";
import { shop } from "./helpers.ts";

describe("products", () => {
  test("create then fetch", async () => {
    const s = shop();
    const created = await s.post("/products", { name: "Widget", priceCents: 1999, stock: 4 });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ id: "p1", name: "Widget", priceCents: 1999, visible: true });
    expect((await s.get("/products/p1")).body).toEqual(created.body);
  });

  test("rejects malformed products", async () => {
    const s = shop();
    for (const bad of [
      { name: "", priceCents: 100, stock: 1 },
      { name: "A", priceCents: -1, stock: 1 },
      { name: "A", priceCents: 1.5, stock: 1 },
      { name: "A", priceCents: 100, stock: -2 },
      { name: "A", priceCents: 100 },
    ]) {
      const r = await s.post("/products", bad);
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: "invalid_product" });
    }
  });

  test("a body that is not JSON is a 400", async () => {
    const s = shop();
    expect((await s.post("/products", [1, 2])).body).toEqual({ error: "invalid_json" });
  });

  test("patching the price", async () => {
    const s = shop();
    const id = await s.product("Widget", 500, 1);
    const r = await s.patch(`/products/${id}`, { priceCents: 750 });
    expect(r.status).toBe(200);
    expect(r.body.priceCents).toBe(750);
    expect((await s.patch(`/products/${id}`, { priceCents: "free" })).status).toBe(400);
    expect((await s.patch("/products/nope", { priceCents: 1 })).status).toBe(404);
  });

  test("deleting removes the product and its stock", async () => {
    const s = shop();
    const id = await s.product("Widget", 500, 3);
    expect((await s.del(`/products/${id}`)).status).toBe(204);
    expect((await s.get(`/products/${id}`)).status).toBe(404);
    expect((await s.get(`/inventory/${id}`)).status).toBe(404);
    expect((await s.del(`/products/${id}`)).status).toBe(404);
  });

  test("listing keeps creation order and search matches a name prefix", async () => {
    const s = shop();
    await s.product("Widget", 100, 1);
    await s.product("Gadget", 100, 1);
    await s.product("Gizmo", 100, 1);
    const all = await s.get("/products");
    expect(all.body.items.map((p: { name: string }) => p.name)).toEqual(["Widget", "Gadget", "Gizmo"]);
    const found = await s.get("/products?search=Gi");
    expect(found.body.items.map((p: { name: string }) => p.name)).toEqual(["Gizmo"]);
  });

  test("inventory reports stock", async () => {
    const s = shop();
    const id = await s.product("Widget", 100, 7);
    expect((await s.get(`/inventory/${id}`)).body).toEqual({ productId: id, stock: 7 });
  });

  test("unknown routes are 404", async () => {
    const s = shop();
    const r = await s.get("/nothing-here");
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "not_found" });
  });
});

describe("coupons", () => {
  test("create, duplicate and invalid", async () => {
    const s = shop();
    const made = await s.post("/coupons", { code: "SAVE5", kind: "fixed", value: 500 });
    expect(made.status).toBe(201);
    expect(made.body).toEqual({ code: "SAVE5", kind: "fixed", value: 500, minSpendCents: 0 });
    expect((await s.post("/coupons", { code: "SAVE5", kind: "fixed", value: 500 })).body).toEqual({
      error: "coupon_exists",
    });
    for (const bad of [
      { code: "X", kind: "bogus", value: 1 },
      { code: "X", kind: "percent", value: 101 },
      { code: "X", kind: "fixed", value: 0 },
      { code: "", kind: "fixed", value: 5 },
    ]) {
      expect((await s.post("/coupons", bad)).body).toEqual({ error: "invalid_coupon" });
    }
  });
});
