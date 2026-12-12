import { HttpError } from "./http.ts";
import type { Inventory } from "./inventory.ts";
import type { PricedLine, Totals } from "./pricing.ts";

export type OrderStatus = "placed" | "cancelled";

export interface StoredLine {
  productId: string;
  quantity: number;
  lineTotalCents: number;
}

export interface Order {
  id: string;
  customerId: string;
  status: OrderStatus;
  couponCode: string | null;
  lines: StoredLine[];
  totals: Totals;
}

export interface PlaceInput {
  customerId: string;
  couponCode: string | null;
  lines: PricedLine[];
  totals: Totals;
}

export class Orders {
  private readonly byId = new Map<string, Order>();
  private readonly inventory: Inventory;
  private nextId = 1;

  constructor(inventory: Inventory) {
    this.inventory = inventory;
  }

  /** Record a paid order. */
  place(input: PlaceInput): Order {
    const order: Order = {
      id: `o${this.nextId++}`,
      status: "placed",
      customerId: input.customerId,
      couponCode: input.couponCode,
      lines: input.lines.map(({ productId, quantity, lineTotalCents }) => ({ productId, quantity, lineTotalCents })),
      totals: input.totals,
    };
    this.byId.set(order.id, order);
    return order;
  }

  get(id: string): Order | undefined {
    return this.byId.get(id);
  }

  /** Newest first, optionally for one customer. */
  list(filter: { customerId?: string; page: number; pageSize: number }): { items: Order[]; total: number } {
    const matches = [...this.byId.values()]
      .reverse()
      .filter((order) => filter.customerId === undefined || order.customerId === filter.customerId);
    const items = matches.slice(0, filter.pageSize);
    return { items, total: items.length };
  }

  /** Cancel an order and put its units back on the shelf. A cancelled order stays on record. */
  cancel(id: string): Order | undefined {
    const order = this.byId.get(id);
    if (!order) return undefined;
    order.status = "cancelled";
    for (const line of order.lines) this.inventory.add(line.productId, line.quantity);
    return order;
  }
}
