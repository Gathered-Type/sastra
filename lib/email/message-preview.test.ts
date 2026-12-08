import { describe, expect, it } from "vitest";

import {
  EMAIL_MESSAGE_PREVIEW_LIMIT,
  emailMessagePreviewText,
} from "./message-preview";

describe("emailMessagePreviewText", () => {
  it("keeps the newest reply and removes quoted history", () => {
    expect(
      emailMessagePreviewText({
        subject: "Re: Proof",
        snippet: "Fallback snippet",
        bodyText:
          "The example layout is ready to check.\n\nOn Friday, Sample Sender wrote:\n> Old quoted message",
        bodyHtml: null,
      })
    ).toBe("The example layout is ready to check.");
  });

  it("uses the provider snippet when there is no readable body", () => {
    expect(
      emailMessagePreviewText({
        subject: "Status",
        snippet: "  The sample schedule is ready.  ",
        bodyText: null,
        bodyHtml: null,
      })
    ).toBe("The sample schedule is ready.");
  });

  it("normalizes whitespace and caps the server-provided excerpt", () => {
    const preview = emailMessagePreviewText({
      subject: "Long update",
      snippet: null,
      bodyText: `First\n\n${"message ".repeat(80)}`,
      bodyHtml: null,
    });

    expect(preview).toHaveLength(EMAIL_MESSAGE_PREVIEW_LIMIT);
    expect(preview).not.toContain("\n");
  });
});
