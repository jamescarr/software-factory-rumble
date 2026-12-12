import { describe, expect, test } from "vitest";
import { type Shop, shop } from "./_client.ts";

const names = (r: { body: { items: Array<{ name: string }> } }) => r.body.items.map((p) => p.name);

async function stocked() {
  const s = shop();
  await s.product("Widget", 100, 1);
  await s.product("Gadget", 100, 1);
  await s.product("Blue Gizmo", 100, 1);
  await s.product("Secret Widget", 100, 1, false);
  return s;
}

async function search(s: Shop, term: string) {
  return s.get(`/products?search=${encodeURIComponent(term)}`);
}

describe("product search", () => {
  test("matching ignores case", async () => {
    const s = await stocked();
    expect(names(await search(s, "WIDGET"))).toEqual(["Widget"]);
    expect(names(await search(s, "gadget"))).toEqual(["Gadget"]);
  });

  test("matching is a substring match, not a prefix match", async () => {
    const s = await stocked();
    expect(names(await search(s, "dget"))).toEqual(["Widget", "Gadget"]);
    expect(names(await search(s, "gizmo"))).toEqual(["Blue Gizmo"]);
  });

  test("hidden products are left out of search results", async () => {
    const s = await stocked();
    expect(names(await search(s, "secret"))).toEqual([]);
    expect(names(await search(s, "widget"))).toEqual(["Widget"]);
  });

  test("hidden products are left out of the plain list", async () => {
    const s = await stocked();
    expect(names(await s.get("/products"))).toEqual(["Widget", "Gadget", "Blue Gizmo"]);
  });

  test("an empty search lists every visible product", async () => {
    const s = await stocked();
    expect(names(await search(s, ""))).toEqual(["Widget", "Gadget", "Blue Gizmo"]);
  });

  test("a search with no match is an empty list", async () => {
    const s = await stocked();
    const r = await search(s, "zzz");
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([]);
  });

  test("fetching a hidden product by id is a 404", async () => {
    const s = shop();
    const hidden = await s.product("Secret", 100, 1, false);
    const r = await s.get(`/products/${hidden}`);
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "product_not_found" });
  });

  test("a visible product is still fetched by id", async () => {
    const s = shop();
    const id = await s.product("Widget", 100, 1);
    const r = await s.get(`/products/${id}`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id, name: "Widget", priceCents: 100, visible: true });
  });

  test("hidden products can still be managed", async () => {
    const s = shop();
    const hidden = await s.product("Secret", 100, 4, false);
    expect(await s.stock(hidden)).toBe(4);
    expect((await s.patch(`/products/${hidden}`, { priceCents: 150 })).body.priceCents).toBe(150);
    expect((await s.del(`/products/${hidden}`)).status).toBe(204);
  });
});
