import { describe, expect, it } from "vitest";

import {
  currentTaskEmailText,
  forwardedTaskEvidence,
  forwardedTaskOwnerEvidence,
  groundForwardedTaskCandidates,
  printProofTaskRecipient,
} from "./task-suggestions-evidence";
import { qualifyingEmailTaskCandidates } from "./task-signal-policy";

const lena = { id: "lena", name: "Lena Hart", email: "lena@example.test" };
const nico = { id: "nico", name: "Nico Reed", email: "nico@example.test" };
const capture = { id: "capture", name: "Capture Desk", email: "capture@example.test" };
const printer = "printer@press.example";

describe("forwarded task evidence", () => {
  it("keeps first-message From, To and Cc distinct and excludes older asks and headers", () => {
    const original = forwardedTaskEvidence({
      subject: "Fwd: Jacket sample",
      html: null,
      text: [
        "Please remind me to check the paper stock.",
        "",
        "---------- Forwarded message ---------",
        `From: Printer <${printer}>`,
        "Date: Fri, 14 Jun 2024 08:00:00 +0000",
        `To: "lena@example.test" <${nico.email}>`,
        `Cc: ${lena.email},`,
        `    ${capture.email}`,
        "",
        "Nico, please approve the jacket sample.",
        "",
        "-----Original Message-----",
        `From: ${lena.email}`,
        `To: ${lena.email}`,
        "Subject: Superseded sample",
        "",
        "Please pay the deposit at https://press.example/old.",
      ].join("\n"),
    });

    expect(original).toEqual({
      from: printer,
      to: [nico.email],
      cc: [lena.email, capture.email],
      originalDate: new Date("2024-06-14T08:00:00Z"),
      note: "Please remind me to check the paper stock.",
      body: "Nico, please approve the jacket sample.",
    });
    expect(forwardedTaskOwnerEvidence(original!, lena.email)).toBeNull();
    expect(forwardedTaskOwnerEvidence(original!, nico.email)).toBe("direct_recipient");
    expect(forwardedTaskOwnerEvidence(original!, printer)).toBe("original_sender");
  });

  it("removes nested HTML quotes from an HTML forward and its flattened alternative", () => {
    const html = [
      '<div>For reference.</div><div class="gmail_quote">',
      "---------- Forwarded message ---------<br>",
      `From: ${printer}<br>To: ${lena.email}<br><br>`,
      "The sample has arrived.",
      '<blockquote>Please approve the old file at https://press.example/old.</blockquote>',
      "</div>",
    ].join("");
    const original = forwardedTaskEvidence({
      subject: "Fwd: Proof",
      html,
      text: [
        "For reference.", "", "---------- Forwarded message ---------",
        `From: ${printer}`, `To: ${lena.email}`, "", "The sample has arrived.",
        "Please approve the old file at https://press.example/old.",
      ].join("\n"),
    });

    expect(original?.note).toBe("For reference.");
    expect(original?.body).toBe("The sample has arrived.");
  });

  it("does not promote a reply's quote into a deliberate forward based on its subject", () => {
    expect(forwardedTaskEvidence({
      subject: "Fwd: Proof",
      html: null,
      text: "Thanks for the update.\n\nOn Monday Nico wrote:\n> Please create a task for the old file.",
    })).toBeNull();
  });
});

describe("grounding suggested actions and delegation", () => {
  const note = "Please create a task for Nico to verify the stock.";
  const candidate = {
    actionKind: "review",
    title: "Verify the stock",
    confidence: 0.95,
    explicitIntent: true,
    intentEvidence: note,
    assigneeEvidence: note,
    actionEvidence: note,
    requestedAssigneeEmail: nico.email,
  };

  function qualify(rows: unknown[], forwarderNote: string, eligibleOriginalBody = "") {
    const grounded = groundForwardedTaskCandidates({ taskCandidates: rows }, {
      note: forwarderNote,
      eligibleOriginalBody,
      activeUsers: [lena, nico],
    });
    return qualifyingEmailTaskCandidates(grounded, {
      allowedUrls: [],
      forwarderNote,
      sourceText: [forwarderNote, eligibleOriginalBody].join("\n"),
    });
  }

  it("requires action text from eligible content even when the model supplies high confidence", () => {
    const outsideRequest = "Please approve the old file.";
    const inferred = { ...candidate, actionEvidence: outsideRequest, explicitIntent: false };
    expect(qualify([inferred], "For reference.")).toEqual([]);
    expect(qualify([inferred], "", outsideRequest)).toMatchObject([
      { mode: "implicit_review", requestedAssigneeEmail: null },
    ]);
  });

  it("uses the teammate named in the note and rejects an invented substitution", () => {
    expect(qualify([candidate], note)).toMatchObject([
      { mode: "explicit_auto", requestedAssigneeEmail: nico.email },
    ]);
    expect(qualify([{ ...candidate, requestedAssigneeEmail: lena.email }], note)).toMatchObject([
      { mode: "explicit_auto", requestedAssigneeEmail: null },
    ]);
  });
});

describe("direct proof task ownership", () => {
  const sharedAddresses = new Set([capture.email]);
  const reply = {
    from: printer,
    sharedAddresses,
    activeUsers: [lena, nico, capture],
  };

  it("assigns a personal To alongside the mailbox and leaves shared-only To unassigned", () => {
    const currentText = "Please approve this proof.";
    expect(printProofTaskRecipient({ ...reply, currentText, to: [capture.email, lena.email] }))
      .toEqual(lena);
    expect(printProofTaskRecipient({ ...reply, currentText, to: [capture.email] }))
      .toBeNull();
    expect(printProofTaskRecipient({ ...reply, currentText, to: [lena.email], from: capture.email }))
      .toBeNull();
  });

  it("does not assign an ask addressed by name to the external recipient", () => {
    const to = [lena.email, "casey@studio.example"];
    expect(printProofTaskRecipient({ ...reply, to, currentText: "Hi Casey, please approve this." }))
      .toBeNull();
    expect(printProofTaskRecipient({ ...reply, to, currentText: "Hi Lena, please approve this." }))
      .toEqual(lena);
  });

  it("excludes an older HTML proof request even if the text part lost the quote marker", () => {
    expect(currentTaskEmailText({
      subject: "Re: Proof",
      text: "Attached is the final version.\n\nPlease approve this proof.",
      html: "<div>Attached is the final version.</div><blockquote>Please approve this proof.</blockquote>",
    })).toBe("Attached is the final version.");
  });
});
