import { describe, expect, it } from "vitest";

import {
  buildPrintProofProjectUpdate,
  buildPrintProofTaskSuggestion,
  shouldSuggestProjectUpdateFromProof,
} from "./project-update-suggestion-policy";

describe("buildPrintProofProjectUpdate", () => {
  it("describes a revised cover proof without inventing approval", () => {
    expect(
      buildPrintProofProjectUpdate(
        "Please approve the sample revised cover proof in the attached PDF."
      )
    ).toEqual({
      suggestedBody:
        "The printer sent the revised cover proof for approval. It is ready for review.",
      reason:
        "A linked printer email includes an attached cover proof and asks for approval.",
    });
  });

  it("uses a generic proof label when the email gives no subtype", () => {
    expect(buildPrintProofProjectUpdate("Please approve the attached sample proof."))
      .toMatchObject({
        suggestedBody:
          "The printer sent the print proof for approval. It is ready for review.",
      });
  });

  it("requires explicit review or approval language", () => {
    expect(
      shouldSuggestProjectUpdateFromProof("The revised proof for the example booklet is attached for approval.")
    ).toBe(true);
    expect(shouldSuggestProjectUpdateFromProof("Keep the sample proof for your files."))
      .toBe(false);
  });

  it("builds an actionable proof-review task without inventing a due date", () => {
    expect(
      buildPrintProofTaskSuggestion({
        bodyText:
          "Please approve the example revised cover proof.",
        projectTitle: "The Example Exhibit Handbook",
        sourceSender: "reviewer@example.test",
        recipientName: "Example Editor",
      })
    ).toEqual({
      title: "Review revised cover proof and reply to Reviewer",
      description:
        "Review the attached revised cover proof for The Example Exhibit Handbook, then reply to Reviewer in the email thread.",
      reason:
        "This proof email was sent directly to Example Editor and asks for approval.",
    });
  });
});
