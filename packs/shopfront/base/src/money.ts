const TAX_PERCENT = 10;

/** Sales tax on an amount in cents, rounded to the nearest cent. */
export function taxOn(amountCents: number): number {
  return Math.round((amountCents * TAX_PERCENT) / 100);
}

/** An amount in dollars for display. */
export function formatCents(cents: number): string {
  return `$${cents / 100}`;
}
