export interface StockLine {
  productId: string;
  quantity: number;
}

export class Inventory {
  private readonly levels = new Map<string, number>();

  set(productId: string, stock: number): void {
    this.levels.set(productId, stock);
  }

  get(productId: string): number | undefined {
    return this.levels.get(productId);
  }

  /** True when every line can be served from current stock. */
  has(lines: StockLine[]): boolean {
    return lines.every((line) => (this.levels.get(line.productId) ?? 0) >= line.quantity);
  }

  /** Remove the lines from stock. Callers check `has` first. */
  take(lines: StockLine[]): void {
    for (const line of lines) {
      this.levels.set(line.productId, (this.levels.get(line.productId) ?? 0) - line.quantity);
    }
  }

  /** Put units back on the shelf; unknown products are ignored. */
  add(productId: string, quantity: number): void {
    const current = this.levels.get(productId);
    if (current !== undefined) this.levels.set(productId, current + quantity);
  }

  remove(productId: string): void {
    this.levels.delete(productId);
  }
}
