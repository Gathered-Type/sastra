import { describe, expect, it } from "vitest";

import {
  budgetPartnerFromExtraction,
  hasInboundAgreementFunding,
} from "@/lib/imports/partner";
import type { ImportExtraction } from "@/lib/imports/types";

const base: ImportExtraction = {
  documentKind: "agreement",
  invoice: null,
  agreementType: "mou_only",
  partnerOrg: "Example Gear Gallery",
  contactName: "Example Coordinator",
  contactEmail: "access@example.test",
  contactPhone: null,
  signedDate: null,
  documentTitle: null,
  agreementTotalAmount: null,
  mouPaymentSchedule: [],
  paymentProjectIndex: null,
  projects: [],
};

describe("budgetPartnerFromExtraction", () => {
  it("uses MoU partner data for budget sponsor fields", () => {
    expect(budgetPartnerFromExtraction(base)).toEqual({
      partnerName: "Example Gear Gallery",
      partnerContactFirstName: "Example",
      partnerContactLastName: "Coordinator",
      partnerContactEmail: "access@example.test",
      partnerContact: null,
    });
  });

  it("leaves budget sponsor fields blank for unfunded license-only imports", () => {
    expect(
      budgetPartnerFromExtraction({
        ...base,
        agreementType: "license_only",
        partnerOrg: "Example Button Licensing",
        contactName: "Sample Rights Contact",
        contactEmail: "permissions@example.test",
      })
    ).toEqual({
      partnerName: null,
      partnerContactFirstName: null,
      partnerContactLastName: null,
      partnerContactEmail: null,
      partnerContact: null,
    });
  });

  it("keeps contact names structured for MoU imports without email", () => {
    expect(
      budgetPartnerFromExtraction({
        ...base,
        contactEmail: null,
      })
    ).toEqual({
      partnerName: "Example Gear Gallery",
      partnerContactFirstName: "Example",
      partnerContactLastName: "Coordinator",
      partnerContactEmail: null,
      partnerContact: null,
    });
  });

  it("uses the grant contact when the license contains an inbound commission", () => {
    const extraction: ImportExtraction = {
      ...base,
      agreementType: "license_only",
      partnerOrg: "Inkfern Radio Workshop",
      contactName: "Rina Vell",
      contactEmail: "studio@example.test",
      agreementTotalAmount: 1960.75,
      mouPaymentSchedule: [
        {
          trigger: "custom",
          amount: 1960.75,
          dueDate: "2038-10-06",
          notes: "Pay on delivery of the radio cue sheet",
        },
      ],
    };

    expect(hasInboundAgreementFunding(extraction)).toBe(true);
    expect(budgetPartnerFromExtraction(extraction)).toMatchObject({
      partnerName: "Inkfern Radio Workshop",
      partnerContactFirstName: "Rina",
      partnerContactLastName: "Vell",
      partnerContactEmail: "studio@example.test",
    });
  });
});
