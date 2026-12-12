import { createApp } from "../../src/app.ts";

export interface Reply {
  status: number;
  body: any;
}

/** A fresh app plus a small JSON client. Speaks HTTP only; knows nothing about the code behind it. */
export function shop() {
  const app = createApp();

  async function call(method: string, path: string, body?: unknown): Promise<Reply> {
    const res = await app.fetch(
      new Request(`http://shop.test${path}`, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    const text = await res.text();
    return { status: res.status, body: text === "" ? null : JSON.parse(text) };
  }

  const client = {
    get: (path: string) => call("GET", path),
    post: (path: string, body?: unknown) => call("POST", path, body),
    put: (path: string, body: unknown) => call("PUT", path, body),
    patch: (path: string, body: unknown) => call("PATCH", path, body),
    del: (path: string) => call("DELETE", path),

    async product(name: string, priceCents: number, stock: number, visible = true): Promise<string> {
      const r = await call("POST", "/products", { name, priceCents, stock, visible });
      return r.body.id as string;
    },

    async cart(lines: Array<[string, number]> = []): Promise<string> {
      const r = await call("POST", "/carts");
      const id = r.body.id as string;
      for (const [productId, quantity] of lines) await call("PUT", `/carts/${id}/lines/${productId}`, { quantity });
      return id;
    },

    /** Build a cart from `lines` and check it out. */
    async buy(customerId: string, lines: Array<[string, number]>): Promise<Reply> {
      const id = await client.cart(lines);
      return call("POST", `/carts/${id}/checkout`, { customerId });
    },

    async stock(productId: string): Promise<number> {
      return (await call("GET", `/inventory/${productId}`)).body.stock as number;
    },
  };
  return client;
}

export type Shop = ReturnType<typeof shop>;
