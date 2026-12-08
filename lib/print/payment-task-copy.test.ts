import { describe, expect, it } from "vitest";

import { isGeneratedPrinterPaymentTaskDescription, isGeneratedPrinterPaymentTaskTitle, printerPaymentTaskDescription } from "./payment-task-copy";

describe("printer payment task copy", () => {
  const payment = {
    kind: "deposit",
    amount: "913.28",
    currency: "USD",
    runTitle: "The Example Flower Manual",
    invoiceNumber: "EXAMPLE-17",
  };

  it("recognizes generated copy but preserves a person's task notes", () => {
    expect(isGeneratedPrinterPaymentTaskTitle(payment, "Coordinate deposit payment — $913.28")).toBe(true);
    expect(isGeneratedPrinterPaymentTaskTitle(payment, "Call the printer — $913.28")).toBe(false);
    const legacy = "Invoice EXAMPLE-17 is ready on the Print tab for The Example Flower Manual. Ensure the wire request is sent and the printer payment is confirmed. This task follows the payment through requested and paid status.";
    expect(isGeneratedPrinterPaymentTaskDescription(payment, legacy)).toBe(true);
    expect(isGeneratedPrinterPaymentTaskDescription(
      payment,
      printerPaymentTaskDescription(payment, "requested")
    )).toBe(true);
    expect(isGeneratedPrinterPaymentTaskDescription(
      payment,
      `${legacy} Check the sample cover next week.`
    )).toBe(false);
  });
});
