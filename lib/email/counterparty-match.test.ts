import { describe, expect, it } from "vitest";

import { resolveFundingPartnerDirectoryMatch } from "./counterparty-match";

const organizations = [
  { id: "partner-1", name: "Example Model School" },
  { id: "partner-2", name: "Another Partner" },
];

const contacts = [
  {
    id: "contact-1",
    partnerId: "partner-1",
    email: "registrar@maps.example.test",
  },
];

describe("resolveFundingPartnerDirectoryMatch", () => {
  it("shows a new contact on an explicitly matched existing partner", () => {
    expect(
      resolveFundingPartnerDirectoryMatch(
        {
          name: "Sample Layout Studio",
          email: "workshop@regional-maps.example.test",
          existingId: "partner-1",
        },
        organizations,
        contacts
      )
    ).toEqual({
      organizationId: "partner-1",
      organizationName: "Example Model School",
      contactId: null,
      organizationAction: "existing",
      contactAction: "create",
    });
  });

  it("reuses both the organization and contact when the email exists", () => {
    const result = resolveFundingPartnerDirectoryMatch(
      {
        name: "Different AI label",
        email: "REGISTRAR@maps.example.test",
        existingId: null,
      },
      organizations,
      contacts
    );

    expect(result.organizationId).toBe("partner-1");
    expect(result.contactId).toBe("contact-1");
    expect(result.organizationAction).toBe("existing");
    expect(result.contactAction).toBe("existing");
  });

  it("uses normalized organization names for older pending suggestions", () => {
    const result = resolveFundingPartnerDirectoryMatch(
      {
        name: "Example-Model School",
        email: "desk@exhibits.example.test",
        existingId: null,
      },
      organizations,
      contacts
    );

    expect(result.organizationId).toBe("partner-1");
    expect(result.organizationAction).toBe("existing");
    expect(result.contactAction).toBe("create");
  });

  it("describes a new organization and contact when neither exists", () => {
    expect(
      resolveFundingPartnerDirectoryMatch(
        {
          name: "Example New Fund",
          email: "person@foundation.example.org",
          existingId: null,
        },
        organizations,
        contacts
      )
    ).toMatchObject({
      organizationId: null,
      organizationName: "Example New Fund",
      contactId: null,
      organizationAction: "create",
      contactAction: "create",
    });
  });
});
