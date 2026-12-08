import { describe, expect, it } from "vitest";

import { extractForwardedHeaderHints } from "./forwarded";

describe("extractForwardedHeaderHints", () => {
  it("returns no hints for ordinary messages", () => {
    expect(
      extractForwardedHeaderHints({
        subject: "Print quote",
        text: "Please quote printing for the sample booklet.",
      })
    ).toEqual({
      isForwarded: false,
      emails: [],
      fromEmails: [],
      names: [],
      fromNames: [],
      forwarderNote: null,
      originalDate: null,
    });
  });

  it("separates the teammate note and original date from forwarded content", () => {
    const hints = extractForwardedHeaderHints({
      subject: "Fwd: Folding map proof",
      text: [
        "Please add a reminder to check the fold marks.",
        "",
        "---------- Forwarded message ---------",
        "From: Roux Pellinor <roux@example.test>",
        "Date: Wed, 13 Mar 2030 06:22:10 +0530",
        "Subject: Fold marks for the field map",
        "To: Layout desk <layout@example.test>",
        "",
        "The new fold guide is attached.",
      ].join("\n"),
    });

    expect(hints.forwarderNote).toBe(
      "Please add a reminder to check the fold marks."
    );
    expect(hints.originalDate?.toISOString()).toBe("2030-03-13T00:52:10.000Z");
  });

  it("parses Gmail's human-readable forwarded date", () => {
    const hints = extractForwardedHeaderHints({
      subject: "Fwd: Salvaged paper samples",
      text: [
        "---------- Forwarded message ---------",
        "From: Print Lab <lab@example.test>",
        "Date: Wed, Feb 29, 2040 at 11:46\u202fAM",
        "Subject: Swatches for the map jacket",
        "To: Materials Desk <materials@example.test>",
      ].join("\n"),
    });

    expect(hints.originalDate?.getFullYear()).toBe(2040);
    expect(hints.originalDate?.getMonth()).toBe(1);
    expect(hints.originalDate?.getDate()).toBe(29);
  });

  it("extracts original forwarded header emails", () => {
    const hints = extractForwardedHeaderHints({
      subject: "Fwd: MoU update",
      text: [
        "---------- Forwarded message ---------",
        "From: Rights Team <rights@example.org>",
        "To: Sample Editor <tal@example.org>",
        "Cc: Example Editor <remy@example.org>",
        "Subject: MoU update",
        "",
        "Example forwarded note.",
      ].join("\n"),
    });

    expect(hints.isForwarded).toBe(true);
    expect(hints.fromEmails).toEqual(["rights@example.org"]);
    expect(hints.emails).toEqual([
      "rights@example.org",
      "tal@example.org",
      "remy@example.org",
    ]);
    expect(hints.fromNames).toEqual(["Rights Team"]);
  });

  it("keeps forwarded sender names when the address is not visible", () => {
    const hints = extractForwardedHeaderHints({
      subject: "Fwd: Sample Packing Checklist",
      text: [
        "Forwarded message:",
        "From: Example Sender",
        "To: Example Rights Contact",
        "",
        "Please confirm the sample print specs.",
        "Trim size: 142 x 198 mm portrait",
        "600 cps @ USD 3.25 per cpy.",
      ].join("\n"),
    });

    expect(hints.isForwarded).toBe(true);
    expect(hints.fromNames).toEqual(["Example Sender"]);
    expect(hints.names).toEqual(["Example Sender", "Example Rights Contact"]);
  });
});
