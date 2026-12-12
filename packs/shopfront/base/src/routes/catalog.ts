import { HttpError, type Router, json, noContent } from "../http.ts";
import type { Product } from "../catalog.ts";
import type { Services } from "../services.ts";
import { isCents, isCount } from "../validate.ts";

const view = (product: Product) => ({
  id: product.id,
  name: product.name,
  priceCents: product.priceCents,
  visible: product.visible,
});

export function mountCatalog(router: Router, s: Services): void {
  router.add("POST", "/products", async ({ body }) => {
    const input = await body();
    const visible = input.visible ?? true;
    if (
      typeof input.name !== "string" ||
      input.name.trim() === "" ||
      !isCents(input.priceCents) ||
      !isCount(input.stock) ||
      typeof visible !== "boolean"
    ) {
      throw new HttpError(400, "invalid_product");
    }
    const product = s.catalog.create({ name: input.name.trim(), priceCents: input.priceCents, visible });
    s.inventory.set(product.id, input.stock);
    return json(201, view(product));
  });

  router.add("GET", "/products", ({ query }) => {
    return json(200, { items: s.catalog.list(query.get("search") ?? "").map(view) });
  });

  router.add("GET", "/products/:id", ({ param }) => {
    const product = s.catalog.get(param("id"));
    if (!product) throw new HttpError(404, "product_not_found");
    return json(200, view(product));
  });

  router.add("PATCH", "/products/:id", async ({ param, body }) => {
    const product = s.catalog.get(param("id"));
    if (!product) throw new HttpError(404, "product_not_found");
    const input = await body();
    if (!isCents(input.priceCents)) throw new HttpError(400, "invalid_product");
    return json(200, view(s.catalog.setPrice(product.id, input.priceCents) as Product));
  });

  router.add("DELETE", "/products/:id", ({ param }) => {
    const id = param("id");
    if (!s.catalog.remove(id)) throw new HttpError(404, "product_not_found");
    s.inventory.remove(id);
    return noContent();
  });

  router.add("GET", "/inventory/:productId", ({ param }) => {
    const productId = param("productId");
    const stock = s.catalog.get(productId) ? s.inventory.get(productId) : undefined;
    if (stock === undefined) throw new HttpError(404, "product_not_found");
    return json(200, { productId, stock });
  });
}
