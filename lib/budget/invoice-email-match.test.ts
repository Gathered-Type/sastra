import { beforeEach, expect, it, vi } from "vitest";

const { rows, objects, finish } = vi.hoisted(() => ({
  rows: new Map<string, unknown[]>(),
  objects: new Map<string, Buffer>(),
  finish: vi.fn(async () => ({ projectId: "project" })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", async () => {
  const { getTableName } = await import("drizzle-orm");
  return {
    db: {
      select: () => ({
        from: (table: Parameters<typeof getTableName>[0]) => {
          const values = () => rows.get(getTableName(table)) ?? [];
          const query = {
            innerJoin: () => query,
            where: () => query,
            orderBy: () => query,
            limit: async () => values(),
            then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(values()).then(resolve),
          };
          return query;
        },
      }),
    },
  };
});
vi.mock("@/lib/r2", () => ({ getObjectBuffer: async (key: string) => objects.get(key)! }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));
vi.mock("./invoice-delivery", () => ({ finishInvoiceDelivery: finish }));

import { matchInvoicesSentByEmail } from "./invoice-email-match";

const sentAt = new Date("2036-04-02T15:39:00Z");
const candidate = (messageId: string, r2Key: string) => ({
  messageId,
  r2Key,
  threadId: "thread",
  toAddrs: ["Mara@Quill.example"],
  ccAddrs: ["jonah@example.org", "mara@quill.example"],
  subject: "Re: Funding proposal",
  sentAt,
  createdAt: sentAt,
  attributedUserId: "u-jonah",
});

beforeEach(() => {
  rows.clear();
  objects.clear();
  finish.mockClear();
  rows.set("invoices", [
    { id: "invoice", invoiceNumber: "71008", createdAt: new Date("2036-04-02T15:30:00Z"), fileId: "pdf", sourceFileId: null },
  ]);
  rows.set("files", [{ id: "pdf", r2Key: "invoices/71008.pdf", sizeBytes: 19_657 }]);
  objects.set("invoices/71008.pdf", Buffer.from("%PDF invoice 71008"));
});

it("records an invoice as sent when a sent email carries the same PDF under another name", async () => {
  rows.set("file_attachments", [
    candidate("other-pdf", "email/same-size-other.pdf"),
    candidate("renamed", "email/Quill-1-of-2-invoice-71008.pdf"),
  ]);
  objects.set("email/same-size-other.pdf", Buffer.from("%PDF something else"));
  objects.set("email/Quill-1-of-2-invoice-71008.pdf", Buffer.from("%PDF invoice 71008"));

  expect(await matchInvoicesSentByEmail()).toBe(1);
  expect(finish).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledWith(
    expect.objectContaining({
      invoiceId: "invoice",
      emailMessageId: "renamed",
      emailThreadId: "thread",
      recipientEmail: "Mara@Quill.example",
      ccEmails: ["jonah@example.org"],
      channel: "found_in_email",
      sentAt,
    }),
    expect.objectContaining({ from: "issued" })
  );
});

it("leaves the invoice unsent when no sent PDF matches it byte for byte", async () => {
  rows.set("file_attachments", [candidate("other-pdf", "email/same-size-other.pdf")]);
  objects.set("email/same-size-other.pdf", Buffer.from("%PDF something else"));

  expect(await matchInvoicesSentByEmail()).toBe(0);
  expect(finish).not.toHaveBeenCalled();
});
