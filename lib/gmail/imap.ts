import "server-only";

import { ImapFlow } from "imapflow";

import { getMailboxConfig, type MailboxConfig } from "./config";

/** IMAP fetch cursor: UIDs are only valid within a given UIDVALIDITY. */
export type ImapCursor = { uidValidity: string | null; lastUid: number };

/** One raw RFC 822 message as fetched; parsing happens in the shared ingest. */
export type RawImapMessage = {
  uid: number;
  source: Buffer;
  /** Gmail's X-GM-THRID when the server exposes it. */
  providerThreadId: string | null;
};

export type ImapFetchResult = {
  messages: RawImapMessage[];
  uidValidity: string;
  lastUid: number;
};

const MAX_PER_POLL = 50;

export function imapClientFor(config: Pick<MailboxConfig, "mailbox" | "appPassword" | "imapHost" | "imapPort">): ImapFlow {
  return new ImapFlow({
    host: config.imapHost,
    port: config.imapPort,
    secure: true,
    auth: { user: config.mailbox, pass: config.appPassword },
    logger: false,
  });
}

async function makeClient(): Promise<ImapFlow> {
  const config = await getMailboxConfig();
  if (!config) {
    throw new Error("Gmail capture mailbox / app password not configured.");
  }
  return imapClientFor(config);
}

/**
 * Pull messages newer than the cursor from INBOX. On a UIDVALIDITY change (rare
 * — mailbox reset) we start from scratch. Bounded per poll; the cursor advances
 * so the next poll continues where this left off.
 */
export async function fetchNewMessages(
  cursor: ImapCursor
): Promise<ImapFetchResult> {
  const client = await makeClient();
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      const box = client.mailbox;
      if (!box || !box.uidValidity || !Number.isSafeInteger(box.uidNext) || box.uidNext < 1) {
        throw new Error("Gmail did not return a valid inbox cursor.");
      }
      const uidValidity = String(box.uidValidity);
      const lastUid = cursor.uidValidity === uidValidity ? cursor.lastUid : 0;
      const startUid = lastUid + 1;
      const messages: RawImapMessage[] = [];
      // IMAP n:* is a reversible range. Asking for source with n above the
      // highest UID would download the last message on every idle poll.
      if (!box.exists || box.uidNext <= startUid) return { messages, uidValidity, lastUid };

      // Freeze the upper bound at SELECT. For a large backlog, get just IDs
      // first so the server never streams more than one batch of raw mail.
      const endUid = box.uidNext - 1;
      let range = `${startUid}:${endUid}`;
      if (endUid - lastUid > MAX_PER_POLL) {
        const ids = await client.search({ uid: range }, { uid: true });
        if (!ids) throw new Error("Could not list new Gmail messages.");
        const batch = ids.filter(id => id >= startUid && id <= endUid).sort((a, b) => a - b).slice(0, MAX_PER_POLL);
        if (!batch.length) return { messages, uidValidity, lastUid };
        range = batch.join(",");
      }

      for await (const msg of client.fetch(range, { uid: true, source: true, threadId: true }, { uid: true })) {
        if (msg.uid < startUid || msg.uid > endUid) continue;
        if (!msg.source) throw new Error("Missing message source for Gmail UID " + msg.uid);
        messages.push({ uid: msg.uid, source: msg.source, providerThreadId: msg.threadId?.trim() || null });
      }
      messages.sort((a, b) => a.uid - b.uid);
      return { messages, uidValidity, lastUid: messages.at(-1)?.uid ?? lastUid };
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

/**
 * Fetch one already-captured message's raw bytes again — the fallback for
 * attachment repair on messages captured before their `.eml` was kept in storage.
 */
export async function fetchMessageByMessageId(
  messageId: string
): Promise<Omit<RawImapMessage, "uid"> | null> {
  const normalizedId = messageId.trim();
  if (!normalizedId) return null;

  const client = await makeClient();
  await client.connect();
  const lock = await client.getMailboxLock("INBOX");
  try {
    const matches = await client.search(
      { header: { "Message-ID": normalizedId } },
      { uid: true }
    );
    const uid = Array.isArray(matches) ? matches.at(-1) : null;
    if (!uid) return null;

    const message = await client.fetchOne(
      uid,
      { source: true, threadId: true },
      { uid: true }
    );
    if (!message || !message.source) return null;
    return {
      source: message.source,
      providerThreadId: message.threadId?.trim() || null,
    };
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
}
