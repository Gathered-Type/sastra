import { expect, it } from "vitest";

import { estimateBookShipping, reviewShippingEstimate, type ShippingSpecs } from "./shipping-estimate";

const specs: ShippingSpecs = {
  widthMm: 157,
  heightMm: 210,
  textPages: 192,
  copies: 800,
  textPaper: "105 g/m² uncoated",
  coverPaper: "280 gsm gloss",
  binding: "Perfect bound",
};
const rates = { currency: "USD", ratePerCbm: 246, handlingFee: 40 };

it("uses leaves, paper caliper, trim, and copies to price freight plus one handling fee", () => {
  // 96 leaves at 128.1 µm plus two 224 µm covers = 12.7456 mm before packing.
  const estimate = estimateBookShipping(specs, rates);
  expect(estimate?.thicknessMm).toBeCloseTo(12.7456);
  expect(estimate?.volumeCbm).toBeCloseTo(0.38660463744);
  expect(estimate).toMatchObject({ freightCents: 9510, handlingCents: 4000, totalCents: 13510 });
});

it("uses the supplied sheet thickness and accounts for hardcover boards and overhang", () => {
  const estimate = estimateBookShipping({ ...specs, textPages: 193, textPaper: "105 gsm, 160 µm", binding: "Case-bound" }, rates);
  expect(estimate?.thicknessMm).toBeCloseTo(21.52);
  expect(estimate?.volumeCbm).toBeCloseTo(0.6970620672, 8);
});

it("uses measured packed volume directly and rejects stale amounts and currency mismatches", () => {
  const incomplete = { ...specs, widthMm: 0, textPages: 0, copies: 0 };
  expect(estimateBookShipping(incomplete, rates)).toBeNull();
  const input = { specs: { ...incomplete, packedCbm: 1.4 }, expectedTotalCents: 38440 };
  expect(reviewShippingEstimate(input, rates, "USD")).toMatchObject({ amount: "384.40" });
  expect(reviewShippingEstimate(input, rates, "EUR")).toHaveProperty("error");
  expect(reviewShippingEstimate(input, { ...rates, handlingFee: 41 }, "USD")).toHaveProperty("error");
});
