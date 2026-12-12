import { beforeAll, describe, expect, test } from "vitest";
import { type Shop, shop } from "./_client.ts";

type Page = { status: number; body: { items: Array<{ id: string; customerId: string }>; total: number; page: number; pageSize: number } };

const ids = (page: Page) => page.body.items.map((o) => o.id);

let s: Shop;

// 25 orders, o1 oldest; customers alternate "odd" (o1, o3, ...: 13 orders) and "even" (12 orders).
beforeAll(async () => {
  s = shop();
  const widget = await s.product("Widget", 100, 1000);
  for (let n = 1; n <= 25; n++) {
    const r = await s.buy(n % 2 === 1 ? "odd" : "even", [[widget, 1]]);
    expect(r.status).toBe(201);
  }
});

describe("order list paging", () => {
  test("page 1 is the newest orders", async () => {
    const page = (await s.get("/orders?page=1&pageSize=10")) as Page;
    expect(page.status).toBe(200);
    expect(ids(page)).toEqual(["o25", "o24", "o23", "o22", "o21", "o20", "o19", "o18", "o17", "o16"]);
  });

  test("page 2 continues where page 1 stopped", async () => {
    const page = (await s.get("/orders?page=2&pageSize=10")) as Page;
    expect(ids(page)).toEqual(["o15", "o14", "o13", "o12", "o11", "o10", "o9", "o8", "o7", "o6"]);
  });

  test("the last page is partial", async () => {
    const page = (await s.get("/orders?page=3&pageSize=10")) as Page;
    expect(ids(page)).toEqual(["o5", "o4", "o3", "o2", "o1"]);
  });

  test("a page past the end is empty but still reports the total", async () => {
    const page = (await s.get("/orders?page=4&pageSize=10")) as Page;
    expect(page.status).toBe(200);
    expect(page.body.items).toEqual([]);
    expect(page.body.total).toBe(25);
    const far = (await s.get("/orders?page=99&pageSize=10")) as Page;
    expect(far.body.items).toEqual([]);
  });

  test("total counts every order, whatever the page", async () => {
    for (const page of [1, 2, 3]) {
      const r = (await s.get(`/orders?page=${page}&pageSize=10`)) as Page;
      expect(r.body.total).toBe(25);
      expect(r.body.page).toBe(page);
      expect(r.body.pageSize).toBe(10);
    }
  });

  test("the pages together list every order exactly once", async () => {
    const seen: string[] = [];
    for (const page of [1, 2, 3, 4]) seen.push(...ids((await s.get(`/orders?page=${page}&pageSize=7`)) as Page));
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
  });

  test("defaults are page 1 and 20 per page", async () => {
    const first = (await s.get("/orders")) as Page;
    expect(first.body).toMatchObject({ total: 25, page: 1, pageSize: 20 });
    expect(first.body.items).toHaveLength(20);
    const second = (await s.get("/orders?page=2")) as Page;
    expect(ids(second)).toEqual(["o5", "o4", "o3", "o2", "o1"]);
    expect(second.body.pageSize).toBe(20);
  });

  test("the customer filter pages within that customer's orders", async () => {
    const one = (await s.get("/orders?customerId=odd&page=1&pageSize=5")) as Page;
    expect(ids(one)).toEqual(["o25", "o23", "o21", "o19", "o17"]);
    expect(one.body.total).toBe(13);
    const three = (await s.get("/orders?customerId=odd&page=3&pageSize=5")) as Page;
    expect(ids(three)).toEqual(["o5", "o3", "o1"]);
    expect(three.body.total).toBe(13);
    const even = (await s.get("/orders?customerId=even&page=2&pageSize=10")) as Page;
    expect(ids(even)).toEqual(["o4", "o2"]);
    expect(even.body.total).toBe(12);
  });

  test("an unknown customer has no orders", async () => {
    const page = (await s.get("/orders?customerId=nobody")) as Page;
    expect(page.body.items).toEqual([]);
    expect(page.body.total).toBe(0);
  });
});
