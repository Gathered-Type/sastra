import { describe, expect, it } from "vitest";
import { defaultInvoiceOwner, fundingTotalsReconcile } from "./funding-review";
import { normalizeExtraction, fillMouPaymentAmounts } from "@/lib/imports/schema";

describe("reviewed funding", () => {
  it("reconciles a three-stage commission while retaining the stated exact cents", () => {
    const total = 4268.56;
    const projects = [
      { title: "Rainfall Archive Catalog", totalAmount: 1701.28 },
      { title: "Seed Packet Captions", totalAmount: 649.35 },
      { title: "Wetland Map Inserts", totalAmount: 1917.93 },
    ];
    const schedule = [
      { trigger: "on_signing", amount: 1220.06 },
      { trigger: "custom", amount: 2059.37, dueDate: "2037-06-19" },
      { trigger: "on_completion", amount: 989.13, deliveryRequirements: ["EPUB packet", "TIFF stencils"],
        sourceClause: "Archive transfer appendix" },
    ];
    const extraction = fillMouPaymentAmounts(normalizeExtraction({
      agreementTotalAmount: total, projects, mouPaymentSchedule: schedule,
    }));
    const projectAmounts = projects.map(({ totalAmount }) => totalAmount);
    const amounts = extraction.mouPaymentSchedule.map(({ amount }) => amount);
    expect(amounts).toEqual([1220.06, 2059.37, 989.13]);
    expect(extraction.mouPaymentSchedule[2].deliveryRequirements)
      .toEqual(["EPUB packet", "TIFF stencils"]);
    expect(fundingTotalsReconcile(total, projectAmounts, [1220.06, 2059.37, 989.13])).toBe(true);
    expect(fundingTotalsReconcile(total, projectAmounts, [1220.06, 2059.37, 989.14])).toBe(false);
    expect(fundingTotalsReconcile(total, [1701.28, 649.34, 1917.93], [1220.06, 2059.37, 989.13]))
      .toBe(false);
  });
  it("defaults to a single eligible creator and requires review otherwise", () => {
    expect(defaultInvoiceOwner([{ id: "a", eligible: true }, { id: "a", eligible: true }])).toBe("a");
    expect(defaultInvoiceOwner([{ id: "a", eligible: true }, { id: "b", eligible: true }])).toBeNull();
    expect(defaultInvoiceOwner([{ id: "a", eligible: false }])).toBeNull();
    expect(defaultInvoiceOwner([{ id: null, eligible: false }])).toBeNull();
    expect(defaultInvoiceOwner([])).toBeNull();
  });
});
