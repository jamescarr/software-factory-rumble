import { HttpError, type Router, json } from "../http.ts";
import type { Services } from "../services.ts";
import { isCents } from "../validate.ts";

export function mountCoupons(router: Router, s: Services): void {
  router.add("POST", "/coupons", async ({ body }) => {
    const input = await body();
    const minSpendCents = input.minSpendCents ?? 0;
    const percentOk = input.kind !== "percent" || (isCents(input.value) && input.value >= 1 && input.value <= 100);
    if (
      typeof input.code !== "string" ||
      input.code === "" ||
      (input.kind !== "percent" && input.kind !== "fixed") ||
      !isCents(input.value) ||
      input.value < 1 ||
      !percentOk ||
      !isCents(minSpendCents)
    ) {
      throw new HttpError(400, "invalid_coupon");
    }
    const coupon = s.coupons.create({ code: input.code, kind: input.kind, value: input.value, minSpendCents });
    if (!coupon) throw new HttpError(409, "coupon_exists");
    return json(201, coupon);
  });
}
