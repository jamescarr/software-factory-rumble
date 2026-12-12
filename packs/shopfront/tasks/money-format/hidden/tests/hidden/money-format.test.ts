import { describe, expect, test } from "vitest";
import { shop } from "./_client.ts";

// Total = subtotal + 10% tax rounded: 964 -> 1060, 273 -> 300, 112227 -> 123450, 90909091 -> 100000000.
async function cartTotal(priceCents: number) {
  const s = shop();
  const id = await s.product("Item", priceCents, 1);
  const cart = await s.cart([[id, 1]]);
  return { s, id, cart, body: (await s.get(`/carts/${cart}`)).body };
}

describe("totalFormatted", () => {
  test("pads a single decimal to two", async () => {
    const { body } = await cartTotal(964);
    expect(body.totalCents).toBe(1060);
    expect(body.totalFormatted).toBe("$10.60");
  });

  test("shows .00 for whole dollars", async () => {
    const { body } = await cartTotal(273);
    expect(body.totalCents).toBe(300);
    expect(body.totalFormatted).toBe("$3.00");
  });

  test("an empty cart is $0.00", async () => {
    const s = shop();
    const cart = await s.cart();
    expect((await s.get(`/carts/${cart}`)).body.totalFormatted).toBe("$0.00");
  });

  test("amounts under a dollar keep their leading zero", async () => {
    const half = await cartTotal(45);
    expect(half.body.totalCents).toBe(50);
    expect(half.body.totalFormatted).toBe("$0.50");
    const small = await cartTotal(6);
    expect(small.body.totalCents).toBe(7);
    expect(small.body.totalFormatted).toBe("$0.07");
  });

  test("thousands are separated with commas", async () => {
    const { body } = await cartTotal(112227);
    expect(body.totalCents).toBe(123450);
    expect(body.totalFormatted).toBe("$1,234.50");
  });

  test("millions get two separators", async () => {
    const { body } = await cartTotal(90909091);
    expect(body.totalCents).toBe(100000000);
    expect(body.totalFormatted).toBe("$1,000,000.00");
  });

  test("orders are formatted the same way", async () => {
    const { s, id } = await cartTotal(964);
    const placed = await s.buy("ann", [[id, 1]]);
    expect(placed.status).toBe(201);
    expect(placed.body.totalFormatted).toBe("$10.60");
    expect((await s.get(`/orders/${placed.body.id}`)).body.totalFormatted).toBe("$10.60");
  });

  test("a large order is formatted with separators", async () => {
    const s = shop();
    const id = await s.product("Yacht", 112227, 1);
    const placed = await s.buy("ann", [[id, 1]]);
    expect(placed.body.totalFormatted).toBe("$1,234.50");
  });

  test("the cents field is untouched by formatting", async () => {
    const { body } = await cartTotal(112227);
    expect(Number.isInteger(body.totalCents)).toBe(true);
    expect(body.subtotalCents).toBe(112227);
    expect(body.taxCents).toBe(11223);
  });
});
