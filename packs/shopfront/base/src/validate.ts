/** A non-negative whole number of cents. */
export function isCents(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** A non-negative whole count (stock, quantities). */
export function isCount(value: unknown): value is number {
  return isCents(value);
}
