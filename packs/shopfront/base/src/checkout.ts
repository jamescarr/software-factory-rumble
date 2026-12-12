import { priceCart } from "./cart.ts";
import { HttpError } from "./http.ts";
import type { Order } from "./orders.ts";
import { totals } from "./pricing.ts";
import type { Services } from "./services.ts";

/** Turn a cart into a paid order, or throw an HttpError (404, 409, 402) and change nothing. */
export async function checkout(s: Services, cartId: string, customerId: string): Promise<Order> {
  const cart = s.carts.get(cartId);
  if (!cart) throw new HttpError(404, "cart_not_found");
  if (cart.checkingOut) throw new HttpError(409, "checkout_in_progress");
  cart.checkingOut = true;
  try {
    const lines = priceCart(cart, s.catalog);
    if (lines.length === 0) throw new HttpError(409, "empty_cart");
    const coupon = cart.couponCode === null ? null : (s.coupons.get(cart.couponCode) ?? null);
    const priced = totals(lines, coupon);
    const wanted = lines.map(({ productId, quantity }) => ({ productId, quantity }));
    if (!s.inventory.has(wanted)) throw new HttpError(409, "insufficient_stock");
    const paid = await s.payments.charge(customerId, priced.totalCents);
    if (!paid) throw new HttpError(402, "payment_declined");
    s.inventory.take(wanted);
    const order = s.orders.place({ customerId, couponCode: cart.couponCode, lines, totals: priced });
    s.carts.remove(cart.id);
    return order;
  } finally {
    cart.checkingOut = false;
  }
}
