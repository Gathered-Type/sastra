import { describe, expect, it } from "vitest";

import {
  extractSafeEmailUrls,
  forwardedEmailIsTooOldForTaskSuggestions,
  qualifyingEmailTaskCandidates,
  uniqueDirectEmailRecipient,
} from "./task-signal-policy";

describe("uniqueDirectEmailRecipient", () => {
  const users = [
    { id: "remy", name: "Example Editor", email: "remy@example.org" },
    { id: "tal", name: "Sample Editor", email: "tal@example.org" },
  ];

  it("assigns an email to the sole active teammate in To", () => {
    expect(
      uniqueDirectEmailRecipient(
        ["capture@example.org", "REMY@example.org"],
        users
      )
    ).toEqual(users[0]);
  });

  it("does not guess when several teammates are direct recipients", () => {
    expect(
      uniqueDirectEmailRecipient(
        ["remy@example.org", "tal@example.org"],
        users
      )
    ).toBeNull();
  });

  it("does not infer assignment from an address outside To", () => {
    expect(uniqueDirectEmailRecipient(["capture@example.org"], users)).toBeNull();
  });
});

describe("email task signal policy", () => {
  it("skips task extraction only when the forwarded source is over one year old", () => {
    const originalDate = new Date("2025-08-05T12:00:00.000Z");

    expect(
      forwardedEmailIsTooOldForTaskSuggestions({
        originalDate,
        forwardedAt: new Date("2026-08-05T12:00:00.000Z"),
      })
    ).toBe(false);
    expect(
      forwardedEmailIsTooOldForTaskSuggestions({
        originalDate,
        forwardedAt: new Date("2026-08-05T12:00:00.001Z"),
      })
    ).toBe(true);
  });

  it("uses the capture time fallback and keeps messages without a source date", () => {
    expect(
      forwardedEmailIsTooOldForTaskSuggestions({
        originalDate: new Date("2024-01-10T00:00:00.000Z"),
        forwardedAt: null,
        now: new Date("2026-01-10T00:00:00.000Z"),
      })
    ).toBe(true);
    expect(
      forwardedEmailIsTooOldForTaskSuggestions({
        originalDate: null,
        forwardedAt: new Date("2026-08-05T12:00:00.000Z"),
      })
    ).toBe(false);
  });

  it("keeps exact safe links and rejects credentialed or invented links", () => {
    const urls = extractSafeEmailUrls(
      "Book <https://calendar.google.com/example>. Bad https://user:pass@example.org/x"
    );
    expect(urls).toEqual(["https://calendar.google.com/example"]);

    const [candidate] = qualifyingEmailTaskCandidates(
      {
        taskCandidates: [
          {
            actionKind: "schedule_meeting",
            title: "Schedule the sample call",
            description: "Use the example calendar page.",
            dueDate: "",
            priority: "urgent",
            primaryUrl: "https://invented.example/",
            primaryUrlLabel: "Book a time",
            confidence: 0.95,
            reason: "The sample email asks to book a call.",
            explicitIntent: false,
            intentEvidence: "",
          },
        ],
      },
      { allowedUrls: urls, forwarderNote: null }
    );
    expect(candidate.primaryUrl).toBeNull();
    expect(candidate.priority).toBe("medium");
    expect(candidate.mode).toBe("implicit_review");
  });

  it("auto-creates only with exact high-confidence evidence from the trusted note", () => {
    const requestedDate = "2035-09-16";
    const note = "Create a task to review the margin proof by September 16, 2035.";
    const [candidate] = qualifyingEmailTaskCandidates(
      {
        taskCandidates: [
          {
            actionKind: "review",
            title: "Check the margin proof",
            description: "Verify space for the binder tabs.",
            dueDate: requestedDate,
            dueDateEvidence: "September 16, 2035",
            priority: "high",
            priorityEvidence: "",
            primaryUrl: "",
            confidence: 0.98,
            reason: "The forwarder explicitly requests a task.",
            explicitIntent: true,
            intentEvidence: "Create a task",
          },
        ],
      },
      { allowedUrls: [], forwarderNote: note, sourceText: note }
    );
    expect(candidate.mode).toBe("explicit_auto");
    expect(candidate.priority).toBe("medium");
    expect(candidate.dueDate).toBe(requestedDate);
    expect(candidate.explicitIntentEvidence).toBe("Create a task");
  });

  it("rejects impossible dates and low-confidence candidates", () => {
    const result = qualifyingEmailTaskCandidates(
      {
        taskCandidates: [
          {
            actionKind: "reply",
            title: "Reply",
            dueDate: "2026-02-30",
            confidence: 0.9,
          },
          {
            actionKind: "general",
            title: "Maybe review the sample",
            confidence: 0.79,
          },
        ],
      },
      { allowedUrls: [], forwarderNote: null }
    );
    expect(result).toHaveLength(1);
    expect(result[0].dueDate).toBeNull();
  });
});
