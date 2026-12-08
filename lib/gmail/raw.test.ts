import { describe, expect, it } from "vitest";

import { parseRawMessage, rawMessageObjectKey, resolveMessageId } from "./raw";

const FIXTURE = [
  "From: Example Scan Desk <Scans@pebble-pier.example.test>",
  "To: projects@example.org",
  "Cc: Sample Editor <tal@example.org>",
  "Subject: Re: Example exhibit image release",
  "Date: Sat, 15 May 2038 19:06:52 +0000",
  "Message-ID: <request-62@pebble-pier.example.test>",
  "In-Reply-To: <mid@example.org>",
  "References: <root@example.org> <mid@example.org>",
  'Content-Type: multipart/mixed; boundary="b1"',
  "MIME-Version: 1.0",
  "",
  "--b1",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "The attachment holds the sample release.",
  "--b1",
  "Content-Type: application/pdf; name=sample-release.pdf",
  "Content-Disposition: attachment; filename=sample-release.pdf",
  "Content-Transfer-Encoding: base64",
  "",
  Buffer.from("%PDF-1.4 fake").toString("base64"),
  "--b1--",
  "",
].join("\r\n");

describe("parseRawMessage", () => {
  it("maps one RFC 822 message onto the normalized ingest shape", async () => {
    const msg = await parseRawMessage(FIXTURE, { providerThreadId: "gm-thread-1" });
    expect(msg.messageId).toBe("<request-62@pebble-pier.example.test>");
    expect(msg.threadKey).toBe("<root@example.org>");
    expect(msg.inReplyTo).toBe("<mid@example.org>");
    expect(msg.references).toBe("<root@example.org> <mid@example.org>");
    expect(msg.providerThreadId).toBe("gm-thread-1");
    expect(msg.from).toEqual({ email: "scans@pebble-pier.example.test", name: "Example Scan Desk" });
    expect(msg.to).toEqual([{ email: "projects@example.org" }]);
    expect(msg.cc).toEqual([{ email: "tal@example.org", name: "Sample Editor" }]);
    expect(msg.subject).toBe("Re: Example exhibit image release");
    expect(msg.text?.trim()).toBe("The attachment holds the sample release.");
    expect(msg.date?.toISOString()).toBe("2038-05-15T19:06:52.000Z");
    expect(msg.attachments).toHaveLength(1);
    expect(msg.attachments[0].filename).toBe("sample-release.pdf");
    expect(msg.attachments[0].mimeType).toBe("application/pdf");
    expect(msg.attachments[0].content.toString()).toBe("%PDF-1.4 fake");
  });

  it("accepts a Buffer and defaults the provider thread id to null", async () => {
    const msg = await parseRawMessage(Buffer.from(FIXTURE));
    expect(msg.providerThreadId).toBeNull();
    expect(msg.messageId).toBe("<request-62@pebble-pier.example.test>");
  });
});

describe("resolveMessageId", () => {
  it("uses the header when present and a stable synthesized id otherwise", async () => {
    const withId = await parseRawMessage(FIXTURE);
    expect(resolveMessageId(withId)).toBe("<request-62@pebble-pier.example.test>");

    const noId = await parseRawMessage(
      "From: a@example.org\r\nSubject: no id\r\nDate: Tue, 02 Jan 2024 03:04:05 +0000\r\n\r\nbody\r\n"
    );
    expect(noId.messageId).toBe("");
    const first = resolveMessageId(noId);
    expect(first).toMatch(/^synthetic-sha256:[0-9a-f]{64}$/);
    expect(resolveMessageId(noId)).toBe(first);
  });
});

describe("rawMessageObjectKey", () => {
  it("derives a stable key from the Message-ID", () => {
    const key = rawMessageObjectKey("<request-62@pebble-pier.example.test>");
    expect(key).toMatch(/^email\/raw\/[0-9a-f]{64}\.eml$/);
    expect(rawMessageObjectKey("  <request-62@pebble-pier.example.test> ")).toBe(key);
    expect(rawMessageObjectKey("<other@pebble-pier.example.test>")).not.toBe(key);
  });
});
