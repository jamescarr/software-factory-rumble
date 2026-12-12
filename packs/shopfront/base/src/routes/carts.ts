import { type Cart, priceCart } from "../cart.ts";
import { checkout } from "../checkout.ts";
import { HttpError, type Router, json } from "../http.ts";
import { totals } from "../pricing.ts";
import type { Services } from "../services.ts";
import { orderView } from "../views.ts";

export function mountCarts(router: Router, s: Services): void {
  const find = (id: string): Cart => {
    const cart = s.carts.get(id);
    if (!cart) throw new HttpError(404, "cart_not_found");
    return cart;
  };

  const view = (cart: Cart) => {
    const lines = priceCart(cart, s.catalog);
    const coupon = cart.couponCode === null ? null : (s.coupons.get(cart.couponCode) ?? null);
    return { id: cart.id, couponCode: cart.couponCode, lines, ...totals(lines, coupon) };
  };

  router.add("POST", "/carts", () => json(201, view(s.carts.create())));

  router.add("GET", "/carts/:id", ({ param }) => json(200, view(find(param("id")))));

  router.add("PUT", "/carts/:id/lines/:productId", async ({ param, body }) => {
    const cart = find(param("id"));
    const { quantity } = await body();
    if (typeof quantity !== "number") throw new HttpError(400, "invalid_quantity");
    const productId = param("productId");
    const product = s.catalog.get(productId);
    if (quantity > 0 && (!product || !product.visible)) throw new HttpError(404, "product_not_found");
    s.carts.setQuantity(cart, productId, quantity);
    return json(200, view(cart));
  });

  router.add("POST", "/carts/:id/coupon", async ({ param, body }) => {
    const cart = find(param("id"));
    const { code } = await body();
    const coupon = typeof code === "string" ? s.coupons.get(code) : undefined;
    if (!coupon) throw new HttpError(404, "coupon_not_found");
    s.carts.applyCoupon(cart, coupon.code);
    return json(200, view(cart));
  });

  router.add("POST", "/carts/:id/checkout", async ({ param, body }) => {
    const { customerId } = await body();
    if (typeof customerId !== "string" || customerId === "") throw new HttpError(400, "invalid_customer");
    const order = await checkout(s, param("id"), customerId);
    return json(201, orderView(s, order));
  });
}
