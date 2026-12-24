import { beforeEach, expect, it, vi } from "vitest";
import { fetchNewMessages } from "./imap";

const imap = vi.hoisted(() => ({
  mailbox: { exists: 1, uidValidity: 7, uidNext: 101 },
  connect: vi.fn(), logout: vi.fn(), release: vi.fn(), search: vi.fn(), fetch: vi.fn(),
  getMailboxLock: async () => ({ release: imap.release }),
}));
vi.mock("./config", () => ({ getMailboxConfig: async () => ({}) }));
vi.mock("imapflow", () => ({ ImapFlow: class { constructor() { return imap; } } }));

beforeEach(() => {
  vi.resetAllMocks();
  imap.logout.mockResolvedValue(undefined);
  imap.mailbox = { exists: 1, uidValidity: 7, uidNext: 101 };
});

it("does not redownload the last raw message or its attachments while idle", async () => {
  const cursor = { uidValidity: "7", lastUid: 100 };
  expect(await fetchNewMessages(cursor)).toEqual({ ...cursor, messages: [] });
  expect(imap.fetch).not.toHaveBeenCalled();
  expect(imap.search).not.toHaveBeenCalled();
  expect(imap.release).toHaveBeenCalledOnce();
  expect(imap.logout).toHaveBeenCalledOnce();
});

it("bounds a mailbox reset to the first 50 available UIDs and resumes across gaps", async () => {
  imap.mailbox = { exists: 51, uidValidity: 8, uidNext: 103 };
  const ids = Array.from({ length: 51 }, (_, i) => 2 * (i + 1));
  imap.search.mockResolvedValue([...ids].reverse());
  const message = (uid: number) => ({ uid, source: Buffer.from("mail") });
  imap.fetch.mockImplementationOnce((range: string) => range.split(",").map(Number).reverse().map(message));
  const first = await fetchNewMessages({ uidValidity: "7", lastUid: 999 });
  expect(imap.search).toHaveBeenCalledWith({ uid: "1:102" }, { uid: true });
  expect(first.messages.map(m => m.uid)).toEqual(ids.slice(0, 50));
  expect(first.lastUid).toBe(100);
  imap.fetch.mockReturnValueOnce([message(102)]);
  const next = await fetchNewMessages(first);
  expect(imap.fetch.mock.calls[1][0]).toBe("101:102");
  expect(next.lastUid).toBe(102);
});

it("does not return an advanced cursor when the server omits message bytes", async () => {
  imap.fetch.mockReturnValue([{ uid: 99 }, { uid: 100, source: Buffer.from("mail") }]);
  await expect(fetchNewMessages({ uidValidity: "7", lastUid: 98 })).rejects.toThrow(/source/);
  expect(imap.release).toHaveBeenCalledOnce();
  expect(imap.logout).toHaveBeenCalledOnce();
});
