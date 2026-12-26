import assert from "node:assert/strict";
import { test } from "node:test";
import { quoteComponentPricing, quoteDeliveredUnitCents } from "../arc-segmented-control/src/quote-price-audit.ts";

const audit = {
  cabinetCents: 12345, cabinetDiscountedCents: 9876, factor: 0.8,
  attachments: [
    { id: "eligible", amountCents: 105, discountedCents: 84, discountable: true },
    { id: "fixed", amountCents: 101, discountedCents: 101, discountable: false },
  ],
};

test("line discount uses rounded components, leaves fixed parts and freight intact", () => {
  const before = structuredClone(audit);
  const price = quoteComponentPricing(audit, undefined, 0.9);
  assert.equal(price.cabinetDiscountedCents, 11111);
  assert.equal(price.finalUnitCents, 11111 + 95 + 101);
  assert.equal(quoteDeliveredUnitCents(price.finalUnitCents, 2, price.finalUnitCents * 2, 100), price.finalUnitCents + 50);
  assert.deepEqual(audit, before);
  assert.equal(quoteComponentPricing(audit).finalUnitCents, 9876 + 84 + 101);
});

test("price overrides and discounts compose without discounting twice", () => {
  const adjusted = { cabinet: 4000, "attachment:eligible": 600, "attachment:fixed": 200 };
  assert.equal(quoteComponentPricing(audit, adjusted, 0).finalUnitCents, 200);
  assert.equal(quoteComponentPricing(audit, adjusted, 0.95).finalUnitCents, 4570);
  assert.equal(quoteComponentPricing(audit, adjusted, 1).finalUnitCents, 4800);
});
