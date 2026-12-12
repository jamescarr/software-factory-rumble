import type { Catalog } from "./catalog.ts";
import type { PricedLine } from "./pricing.ts";

export interface CartLine {
  productId: string;
  quantity: number;
}

export interface Cart {
  id: string;
  lines: CartLine[];
  couponCode: string | null;
  /** True while a checkout for this cart is waiting on payment. */
  checkingOut: boolean;
}

export class Carts {
  private readonly byId = new Map<string, Cart>();
  private nextId = 1;

  create(): Cart {
    const cart: Cart = { id: `c${this.nextId++}`, lines: [], couponCode: null, checkingOut: false };
    this.byId.set(cart.id, cart);
    return cart;
  }

  get(id: string): Cart | undefined {
    return this.byId.get(id);
  }

  remove(id: string): void {
    this.byId.delete(id);
  }

  /** Set the quantity of one product. */
  setQuantity(cart: Cart, productId: string, quantity: number): void {
    const line = cart.lines.find((l) => l.productId === productId);
    if (line) line.quantity = quantity;
    else cart.lines.push({ productId, quantity });
  }

  /** Attach a coupon code; the cart's prices pick it up on the next read. */
  applyCoupon(cart: Cart, code: string): void {
    cart.couponCode = code;
  }
}

/** The cart's lines priced from the live catalog. */
export function priceCart(cart: Cart, catalog: Catalog): PricedLine[] {
  const priced: PricedLine[] = [];
  for (const line of cart.lines) {
    const product = catalog.get(line.productId)!;
    priced.push({
      productId: line.productId,
      name: product.name,
      quantity: line.quantity,
      unitPriceCents: product.priceCents,
      lineTotalCents: product.priceCents * line.quantity,
    });
  }
  return priced;
}
