import { type Coupon, discountFor } from "./coupons.ts";
import { formatCents, taxOn } from "./money.ts";

export interface PricedLine {
  productId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface Totals {
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  totalFormatted: string;
}

/** Subtotal, discount, tax and total for a set of priced lines. */
export function totals(lines: PricedLine[], coupon: Coupon | null): Totals {
  const subtotalCents = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
  const grossCents = subtotalCents + taxOn(subtotalCents);
  const discountCents = coupon ? discountFor(coupon, grossCents) : 0;
  const taxCents = taxOn(subtotalCents - discountCents);
  const totalCents = subtotalCents - discountCents + taxCents;
  return { subtotalCents, discountCents, taxCents, totalCents, totalFormatted: formatCents(totalCents) };
}
