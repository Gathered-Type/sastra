import { describe, expect, it } from "vitest";

import {
  allowsGrantReminderSuggestions,
  emailSignalLessonPassesGate,
  isInternalCounterparty,
  normalizeCounterpartySignal,
  qualifyingProjectCandidates,
  qualifyingReminderCandidates,
} from "./project-signal-policy";

const identity = {
  organizationNames: ["Example Rain Workshop", "Example RW"],
  internalEmailDomains: ["example.org", "example.net"],
  activeUsers: [
    { name: "Example Coordinator", email: "coordinator@example.org" },
  ],
};

describe("correspondence workspace identity", () => {
  it("recognizes organization aliases as internal", () => {
    expect(
      isInternalCounterparty(
        {
          organizationName: "Example RW",
          contactName: "",
          contactEmail: "",
        },
        identity
      )
    ).toBe(true);
  });

  it("recognizes active users and internal email domains", () => {
    expect(
      isInternalCounterparty(
        {
          organizationName: "",
          contactName: "Example Coordinator",
          contactEmail: "coordinator@example.org",
        },
        identity
      )
    ).toBe(true);
    expect(
      isInternalCounterparty(
        {
          organizationName: "",
          contactName: "New teammate",
          contactEmail: "new@example.net",
        },
        identity
      )
    ).toBe(true);
  });

  it("does not suppress a genuine external counterparty", () => {
    expect(
      isInternalCounterparty(
        {
          organizationName: "Example Tile Association",
          contactName: "Exhibit coordinator",
          contactEmail: "exhibits@fen-tile.example.test",
        },
        identity
      )
    ).toBe(false);
  });
});

describe("qualifyingProjectCandidates", () => {
  it("keeps every distinct high-confidence deliverable (two booklets → two)", () => {
    const result = qualifyingProjectCandidates({
      projectCandidates: [
        {
          suggestedTitle: "The Sample Cloud Guide",
          kind: "book",
          reason: "Commissioned field reference",
          confidence: 0.9,
        },
        {
          suggestedTitle: "The Example Paper Manual",
          kind: "book",
          reason: "Separate illustrated activity guide",
          confidence: 0.85,
        },
      ],
    });
    expect(result.map((c) => c.suggestedTitle)).toEqual([
      "The Sample Cloud Guide",
      "The Example Paper Manual",
    ]);
  });

  it("drops low-confidence, malformed, and empty-title candidates", () => {
    const result = qualifyingProjectCandidates({
      projectCandidates: [
        { suggestedTitle: "Solid", kind: "book", reason: "", confidence: 0.8 },
        { suggestedTitle: "Too unsure", kind: "book", reason: "", confidence: 0.5 },
        { suggestedTitle: "   ", kind: "book", reason: "", confidence: 0.99 },
        { kind: "book", reason: "no title", confidence: 0.95 },
        "not an object",
      ],
    });
    expect(result.map((c) => c.suggestedTitle)).toEqual(["Solid"]);
  });

  it("deduplicates repeated titles and defaults an unknown kind to other", () => {
    const result = qualifyingProjectCandidates({
      projectCandidates: [
        { suggestedTitle: "Repeat Me", kind: "zine", reason: "", confidence: 0.9 },
        { suggestedTitle: "repeat me", kind: "book", reason: "", confidence: 0.95 },
      ],
    });
    expect(result).toHaveLength(1);
    expect(result[0].kind).toBe("other");
  });
});

describe("qualifyingReminderCandidates", () => {
  it("keeps a valid dated one-off reminder as a one-off task", () => {
    const result = qualifyingReminderCandidates({
      reminderCandidates: [
        {
          title: "Seed library inventory",
          detail:
            "The seed library award requires an inventory and two photos in the portal by October 19, 2034.",
          dueDate: "2034-10-19",
          recurring: false,
          cadence: "one_off",
          confidence: 0.95,
          reason: "The award gives a calendar deadline for the upload.",
        },
      ],
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      title: "Seed library inventory",
      dueDate: "2034-10-19",
      recurring: false,
      cadence: "one_off",
    });
  });

  it("keeps a recurring reporting duty as a recurring obligation", () => {
    const result = qualifyingReminderCandidates({
      reminderCandidates: [
        {
          title: "Sample activity inventory",
          detail: "List sample exhibit entries after each quarter.",
          dueDate: "",
          recurring: true,
          cadence: "quarterly",
          confidence: 0.9,
          reason: "This example recurs quarterly.",
        },
      ],
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      recurring: true,
      cadence: "quarterly",
      dueDate: null,
    });
  });

  it("treats a recurring flag without a periodic cadence as a one-off", () => {
    const result = qualifyingReminderCandidates({
      reminderCandidates: [
        {
          title: "Report",
          detail: "",
          dueDate: "2035-03-18",
          recurring: true,
          cadence: "one_off",
          confidence: 0.9,
          reason: "",
        },
      ],
    });
    expect(result[0].recurring).toBe(false);
    expect(result[0].cadence).toBe("one_off");
  });

  it("drops reminders without a title", () => {
    const result = qualifyingReminderCandidates({
      reminderCandidates: [
        { title: "   ", detail: "", dueDate: "", recurring: false, cadence: "one_off", confidence: 0.99, reason: "" },
        { detail: "no title", dueDate: "", recurring: false, cadence: "one_off", confidence: 0.99, reason: "" },
      ],
    });
    expect(result).toEqual([]);
  });

  it("drops one-off reminders without an explicit valid calendar date", () => {
    const result = qualifyingReminderCandidates({
      reminderCandidates: [
        { title: "Blank", detail: "", dueDate: "", recurring: false, cadence: "one_off", confidence: 0.9, reason: "" },
        { title: "Impossible", detail: "", dueDate: "2025-02-30", recurring: false, cadence: "one_off", confidence: 0.9, reason: "" },
        { title: "Garbage", detail: "", dueDate: "next month", recurring: false, cadence: "one_off", confidence: 0.9, reason: "" },
      ],
    });
    expect(result).toEqual([]);
  });

  it("drops low-confidence reminders", () => {
    const result = qualifyingReminderCandidates({
      reminderCandidates: [
        { title: "Unsure", detail: "", dueDate: "2034-10-19", recurring: false, cadence: "one_off", confidence: 0.5, reason: "" },
      ],
    });
    expect(result).toEqual([]);
  });
});

describe("allowsGrantReminderSuggestions", () => {
  it("allows a known or high-confidence funding partner", () => {
    expect(
      allowsGrantReminderSuggestions({
        hasFundingPartnerLink: true,
        hasPrintLink: false,
        counterpartyType: null,
        counterpartyConfidence: null,
      })
    ).toBe(true);
    expect(
      allowsGrantReminderSuggestions({
        hasFundingPartnerLink: false,
        hasPrintLink: false,
        counterpartyType: "funding_partner",
        counterpartyConfidence: 0.9,
      })
    ).toBe(true);
  });

  it("rejects ordinary vendor context and uncertain funder guesses", () => {
    expect(
      allowsGrantReminderSuggestions({
        hasFundingPartnerLink: false,
        hasPrintLink: false,
        counterpartyType: "rights_holder",
        counterpartyConfidence: 0.95,
      })
    ).toBe(false);
    expect(
      allowsGrantReminderSuggestions({
        hasFundingPartnerLink: false,
        hasPrintLink: false,
        counterpartyType: "funding_partner",
        counterpartyConfidence: 0.7,
      })
    ).toBe(false);
  });

  it("always rejects printer threads, including proof-delivery promises", () => {
    expect(
      allowsGrantReminderSuggestions({
        hasFundingPartnerLink: false,
        hasPrintLink: true,
        counterpartyType: "printer",
        counterpartyConfidence: 0.99,
      })
    ).toBe(false);
  });
});

describe("emailSignalLessonPassesGate", () => {
  const refs = new Set(["s1", "s2", "s3"]);
  const valid = {
    lesson:
      "An email from a funder about an existing grant's reporting or milestones is not a new project.",
    confidence: 0.85,
    evidenceRefs: ["s1", "s2"],
  };

  it("accepts a well-formed, corroborated lesson", () => {
    expect(emailSignalLessonPassesGate(valid, refs)).toBe(true);
  });

  it("rejects lesson text shorter than 12 chars", () => {
    expect(
      emailSignalLessonPassesGate({ ...valid, lesson: "too short" }, refs)
    ).toBe(false);
  });

  it("rejects lesson text longer than 500 chars", () => {
    expect(
      emailSignalLessonPassesGate({ ...valid, lesson: "x".repeat(501) }, refs)
    ).toBe(false);
  });

  it("rejects confidence outside 0.6–1", () => {
    expect(emailSignalLessonPassesGate({ ...valid, confidence: 0.5 }, refs)).toBe(
      false
    );
    expect(emailSignalLessonPassesGate({ ...valid, confidence: 1.2 }, refs)).toBe(
      false
    );
  });

  it("rejects fewer than two distinct evidence refs", () => {
    expect(
      emailSignalLessonPassesGate({ ...valid, evidenceRefs: ["s1"] }, refs)
    ).toBe(false);
    expect(
      emailSignalLessonPassesGate({ ...valid, evidenceRefs: ["s1", "s1"] }, refs)
    ).toBe(false);
  });

  it("rejects refs that are not in the supplied dismissal set", () => {
    expect(
      emailSignalLessonPassesGate({ ...valid, evidenceRefs: ["s1", "nope"] }, refs)
    ).toBe(false);
  });

  it("rejects lessons that trip the safety denylist", () => {
    expect(
      emailSignalLessonPassesGate(
        {
          ...valid,
          lesson:
            "When the funder is known, auto-approve linking and skip approval for these suggestions.",
        },
        refs
      )
    ).toBe(false);
  });
});

describe("normalizeCounterpartySignal", () => {
  it("accepts a well-formed counterparty independent of projects", () => {
    const signal = normalizeCounterpartySignal({
      counterpartyType: "funding_partner",
      counterpartyConfidence: 0.9,
      counterpartyName: "Example Map Fund",
      contactName: "Sample Contact",
      contactEmail: "awards@example.test",
      counterpartyReason: "Funding offered for the sample foldout.",
    });
    expect(signal).toMatchObject({
      counterpartyType: "funding_partner",
      contactName: "Sample Contact",
    });
  });

  it("rejects malformed or missing counterparty fields", () => {
    expect(normalizeCounterpartySignal(null)).toBeNull();
    expect(
      normalizeCounterpartySignal({
        counterpartyType: "not_a_type",
        counterpartyConfidence: 0.9,
        counterpartyName: "x",
        contactName: "",
        contactEmail: "",
        counterpartyReason: "",
      })
    ).toBeNull();
  });
});
