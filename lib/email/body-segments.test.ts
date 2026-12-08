import { describe, expect, it } from "vitest";

import {
  emailAnalysisText,
  emailHtmlToText,
  segmentEmailBody,
} from "./body-segments";

describe("email body segmentation", () => {
  it("separates a Gmail-style reply from quoted history", () => {
    const body =
      "Please put the index before the image credits.\n\nOn Wed, May 7, 2036 at 4:36 PM Miri <miri@example.test> wrote:\n> Should the photograph captions follow the index?";
    expect(segmentEmailBody({ text: body })).toEqual({
      visibleText: "Please put the index before the image credits.",
      historyText:
        "On Wed, May 7, 2036 at 4:36 PM Miri <miri@example.test> wrote:\n> Should the photograph captions follow the index?",
      historyKind: "quoted",
      isForwarded: false,
    });
    expect(emailAnalysisText({ text: body })).toBe(
      "Please put the index before the image credits."
    );
  });

  it("recognizes a wrapped On … wrote marker", () => {
    const body =
      "The archive copy is ready.\n\nOn Wed, May 7, 2036 at 4:36 PM Miri\n<miri@example.test> wrote:\n> Older text";
    expect(segmentEmailBody({ text: body }).visibleText).toBe("The archive copy is ready.");
  });

  it("keeps a deliberate forwarded history in AI input", () => {
    const body =
      "Add a reminder to check the chart legend.\n\n---------- Forwarded message ---------\nFrom: Archive Access <archives@example.test>\nSubject: Weather map insert\n\nThe grayscale chart is ready for review.";
    const segments = segmentEmailBody({ subject: "Fwd: Weather map insert", text: body });
    expect(segments.visibleText).toBe("Add a reminder to check the chart legend.");
    expect(segments.historyKind).toBe("forwarded");
    expect(emailAnalysisText({ subject: "Fwd: Weather map insert", text: body })).toBe(body);
  });

  it("recognizes an Outlook header block after the current reply", () => {
    const body =
      "Use the taller diagram.\n\nFrom: Design Desk <drawings@example.test>\nSent: Tuesday, May 16, 2034\nTo: Archive <access@example.test>\nSubject: RE: Diagram option\n\nBoth drawings are ready.";
    const segments = segmentEmailBody({ text: body });
    expect(segments.visibleText).toBe("Use the taller diagram.");
    expect(segments.historyKind).toBe("quoted");
  });

  it("falls back to readable text for HTML-only mail", () => {
    const html =
      "<style>.x{color:red}</style><p>Example &amp; sample</p><blockquote>Old</blockquote>";
    expect(emailHtmlToText(html)).toBe("Example & sample\n Old");
    expect(segmentEmailBody({ html })).toEqual({
      visibleText: "Example & sample",
      historyText: "Old",
      historyKind: "quoted",
      isForwarded: false,
    });
  });
});
