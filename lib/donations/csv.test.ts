import { describe, expect, it } from "vitest";

import {
  donationRowFingerprint,
  findSensitiveDonationHeaders,
  parseCsvRows,
  parseDonationCsv,
  SensitiveDonationColumnsError,
} from "./csv";

describe("donation CSV parsing", () => {
  it("preserves quoted commas and newlines", () => {
    expect(parseCsvRows('Donor,Notes\r\n"Example, Inc.","Line one\nLine two"\r\n')).toEqual([
      ["Donor", "Notes"],
      ["Example, Inc.", "Line one\nLine two"],
    ]);
  });

  it("separates successful donations from failed attempts", () => {
    const parsed = parseDonationCsv(
      [
        "Campaign External Id,Donor,Campaign,Recurring,Amount,Payment,Status,Date/Time,Notes",
        'EXAMPLE-42,Example Button Fund,Example marsh program,,7600,,Success,9/18/2031 0:00,"Sample bird survey kit"',
        "EXAMPLE-42,Example Donor,Example marsh program,,6150,card,Failed,11/9/2031 16:42,",
      ].join("\n")
    );
    expect(parsed.rowCount).toBe(2);
    expect(parsed.failedRows).toBe(1);
    expect(parsed.successfulRows).toHaveLength(1);
    expect(parsed.successfulRows[0]).toMatchObject({
      donor: "Example Button Fund",
      donorKey: "example button fund",
      amountCents: 760_000,
      donationDate: "2031-09-18",
    });
    expect(parsed.successfulAmount).toBe(7600);
  });

  it("makes equivalent row formatting idempotent", () => {
    const first = donationRowFingerprint({
      campaignExternalId: "EXAMPLE-42",
      donor: "Example Button Fund",
      campaign: "Example marsh program",
      recurring: null,
      amountCents: 760_000,
      paymentMethod: null,
      sourceStatus: "Success",
      sourceDateTime: "9/18/2031 0:00",
      notes: "Sample bird survey kit",
    });
    const second = donationRowFingerprint({
      campaignExternalId: "EXAMPLE-42",
      donor: "  EXAMPLE  button fund ",
      campaign: "example marsh program",
      recurring: "",
      amountCents: 760_000,
      paymentMethod: "",
      sourceStatus: "success",
      sourceDateTime: "9/18/2031   0:00",
      notes: "sample bird survey kit",
    });
    expect(second).toBe(first);
  });

  it("rejects a successful row with no useful date", () => {
    expect(() =>
      parseDonationCsv(
        "Donor,Amount,Status,Date/Time\nExample,100,Success,soon"
      )
    ).toThrow("Row 2 has an invalid date.");
  });

  it("keeps successful refunds as negative ledger adjustments", () => {
    const parsed = parseDonationCsv(
      "Donor,Amount,Status,Date/Time\nExample,-2000,Success,6/22/2037 8:15"
    );
    expect(parsed.successfulRows[0].amountCents).toBe(-200_000);
    expect(parsed.successfulAmount).toBe(-2_000);
  });

  it("rejects payment credentials and sensitive identity columns", () => {
    const csv = [
      "Donor,Amount,Status,Date/Time,Credit Card Number,CVV,Routing Number,SSN",
      "Example,100,Success,6/22/2037 8:15,4111111111111111,123,000000000,000000000",
    ].join("\n");

    expect(findSensitiveDonationHeaders(csv)).toEqual([
      "Credit Card Number",
      "CVV",
      "Routing Number",
      "SSN",
    ]);
    expect(() => parseDonationCsv(csv)).toThrow(SensitiveDonationColumnsError);
  });

  it("allows non-sensitive payment labels used by the giving export", () => {
    const parsed = parseDonationCsv(
      "Donor,Amount,Payment,Status,Date/Time\nExample,100,ACH,Success,6/22/2037 8:15"
    );

    expect(parsed.successfulRows[0].paymentMethod).toBe("ACH");
  });
});
