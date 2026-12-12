export class Payments {
  /** Resolves true when the charge went through. The customer id `declined` is always declined. */
  async charge(customerId: string, _amountCents: number): Promise<boolean> {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return customerId !== "declined";
  }
}
