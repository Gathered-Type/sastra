import { expect, it } from "vitest";
import { skipAutomaticDiscovery } from "./automatic-review";

it("filters machine noise without losing financial notices, forwards, attachments or human requests", () => {
  const sender = { fromAddr: "no-reply@example.test", subject: "Security alert" };
  expect(skipAutomaticDiscovery(sender, "New sign-in")).toBe(true);
  expect(skipAutomaticDiscovery({ ...sender, subject: "Grant report due" }, "Report by Friday")).toBe(false);
  expect(skipAutomaticDiscovery({ ...sender, includeQuotedHistory: true }, "Review this")).toBe(false);
  expect(skipAutomaticDiscovery({ ...sender, hasAttachments: true }, "See attachment")).toBe(false);
  expect(skipAutomaticDiscovery({ ...sender, fromAddr: "editor@example.test" }, "New title")).toBe(false);
  const reply = { fromAddr: "editor@example.test", subject: "Re: Review" };
  expect(skipAutomaticDiscovery(reply, "Thanks!")).toBe(true);
  for (const text of ["Thanks, please send the PDF", "Yes", "Approved", "Received?", "No"]) {
    expect(skipAutomaticDiscovery(reply, text)).toBe(false);
  }
});
