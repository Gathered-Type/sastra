import { describe, expect, it } from "vitest";
import type { ParsedMail } from "mailparser";

import { normalizeParsed } from "./normalize";

/** Build a minimal ParsedMail-ish object for the mapper (only fields it reads). */
function mail(overrides: Record<string, unknown>): ParsedMail {
  return {
    attachments: [],
    headers: new Map(),
    headerLines: [],
    ...overrides,
  } as unknown as ParsedMail;
}
const addr = (list: { address: string; name?: string }[]) => ({ value: list });

describe("normalizeParsed", () => {
  it("normalizes a synthetic production note with separate recipients and bodies", () => {
    const note = "The archive insert needs a wider margin.";
    const html = "<p>The archive insert needs a <strong>wider</strong> margin.</p>";
    const messageId = "<margin-insert-8@archive.example.test>";
    const date = new Date("2037-11-08T13:47:52Z");
    const n = normalizeParsed(
      mail({
        messageId,
        from: addr([{ address: "Studio@archive.example.test", name: "Paperproof Studio" }]),
        to: addr([{ address: "bindery@example.test" }, { address: "layout@example.test" }]),
        cc: addr([{ address: "review@example.test", name: "Tomas Bell" }]),
        subject: "Margin review for the archive insert",
        text: note,
        html,
        date,
      }),
      { providerThreadId: "fixture-layout-thread" }
    );
    expect(n).toMatchObject({
      messageId,
      from: { email: "studio@archive.example.test", name: "Paperproof Studio" },
      to: [{ email: "bindery@example.test" }, { email: "layout@example.test" }],
      cc: [{ email: "review@example.test", name: "Tomas Bell" }],
      subject: "Margin review for the archive insert",
      text: note,
      html,
      date,
      providerThreadId: "fixture-layout-thread",
    });
  });

  it("uses the first Reference as the thread key", () => {
    const n = normalizeParsed(
      mail({
        messageId: "<reply@x.example.org>",
        references: ["<root@x.example.org>", "<mid@x.example.org>"],
        inReplyTo: "<mid@x.example.org>",
        from: addr([{ address: "a@x.example.org" }]),
      })
    );
    expect(n.threadKey).toBe("<root@x.example.org>");
    expect(n.references).toBe("<root@x.example.org> <mid@x.example.org>");
  });

  it("splits a string References header", () => {
    const n = normalizeParsed(
      mail({
        messageId: "<r@x.example.org>",
        references: "<root@x.example.org> <b@x.example.org>",
        from: addr([{ address: "a@x.example.org" }]),
      })
    );
    expect(n.threadKey).toBe("<root@x.example.org>");
  });

  it("falls back to In-Reply-To, then to its own Message-ID", () => {
    expect(
      normalizeParsed(mail({ messageId: "<self@x.example.org>", inReplyTo: "<parent@x.example.org>" }))
        .threadKey
    ).toBe("<parent@x.example.org>");
    expect(
      normalizeParsed(mail({ messageId: "<self@x.example.org>" })).threadKey
    ).toBe("<self@x.example.org>");
  });

  it("maps attachments with in-memory content", () => {
    const content = Buffer.from("PDFDATA");
    const n = normalizeParsed(
      mail({
        messageId: "<a@x.example.org>",
        attachments: [
          { filename: "mou.pdf", contentType: "application/pdf", size: 7, content },
        ],
      })
    );
    expect(n.attachments).toEqual([
      { filename: "mou.pdf", mimeType: "application/pdf", size: 7, content },
    ]);
  });
});
