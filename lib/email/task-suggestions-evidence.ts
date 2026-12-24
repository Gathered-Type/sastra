import { extractForwardedHeaderHints } from "@/lib/gmail/forwarded";

import { segmentEmailBody } from "./body-segments";
import { evidenceInText, greetingNames } from "./reply-tracking-policy";
import { uniqueDirectEmailRecipient } from "./task-signal-policy";

type MessageBody = {
  subject: string | null;
  text: string | null;
  html: string | null;
};

type NamedTeammate = { name: string; email: string };
type Teammate = NamedTeammate & { id: string };

const FORWARD_MARKER = /^(?:-{2,}\s*)?(?:begin\s+)?forwarded message\s*:?(?:\s*-{2,})?$/i;
const ORIGINAL_MARKER = /^(?:-{2,}\s*)?original message\s*:?(?:\s*-{2,})?$/i;
const FORWARD_SUBJECT = /^(?:fw|fwd)\s*:/i;
const HEADER = /^(from|to|cc|bcc|sent|date|subject|reply-to):\s*(.*)$/i;
const HTML_QUOTE =
  /<blockquote\b|<(?:div|section)\b[^>]*(?:class\s*=\s*["'][^"']*\b(?:gmail_quote|yahoo_quoted)\b|id\s*=\s*["'](?:divRplyFwdMsg|appendonsend))/gi;

export function taskEmailAddress(address: string | null | undefined): string {
  return address?.trim().toLowerCase() ?? "";
}

/** Prefer the HTML boundary when the plain alternative flattened a quote. */
function taskBodySegments(input: MessageBody) {
  const plain = segmentEmailBody(input);
  if (!input.html) return plain;
  const quotes = input.html.matchAll(HTML_QUOTE);
  quotes.next();
  const nestedQuote = quotes.next().value;
  const html = nestedQuote ? input.html.slice(0, nestedQuote.index) : input.html;
  const rich = segmentEmailBody({ subject: input.subject, html });
  if (!rich.historyText) return plain;
  const visible = segmentEmailBody({ subject: input.subject, text: rich.visibleText });
  if (visible.historyText) return visible;
  return nestedQuote || !plain.historyText ? rich : plain;
}

export function currentTaskEmailText(input: MessageBody): string {
  return taskBodySegments(input).visibleText.slice(0, 4_000);
}

function headerAddresses(value: string | undefined): string[] {
  // Ignore email-shaped display names and comments. Bare addresses and the
  // actual addresses inside angle brackets are the useful header evidence.
  if (!value) return [];
  const addresses = value
    .replace(/"(?:[^"\\]|\\.)*"|\([^()]*\)/g, "")
    .matchAll(/<\s*([^\s<>@,;]+@[^\s<>@,;]+)\s*>|(?:^|[,;])\s*([^\s<>@,;]+@[^\s<>@,;]+)\s*(?=[,;]|$)/g);
  return [...new Set(Array.from(addresses, (match) => taskEmailAddress(match[1] ?? match[2])))];
}

/** The first forwarded header block and its author’s new text. */
export function forwardedTaskEvidence(input: MessageBody) {
  const segments = taskBodySegments(input);
  if (!segments.historyText) return null;
  const lines = segments.historyText.split("\n");
  const first = lines[0].trim();
  if (FORWARD_MARKER.test(first)) {
    lines.shift();
  } else if (FORWARD_SUBJECT.test(input.subject ?? "")) {
    if (ORIGINAL_MARKER.test(first)) lines.shift();
    else if (!/^from:/i.test(first)) return null;
  } else {
    return null;
  }

  while (lines.length && !lines[0].trim()) lines.shift();
  const headers = new Map<string, string>();
  let index = 0;
  for (; index < lines.length; index++) {
    const line = lines[index];
    const header = HEADER.exec(line.trim());
    if (!header) break;
    const field = header[1].toLowerCase();
    if (headers.has(field)) return null;
    let value = header[2];
    while (/^[ \t]+\S/.test(lines[index + 1] ?? "") && value.endsWith(",")) {
      value += " " + lines[++index].trim();
    }
    headers.set(field, value);
  }
  if (!headers.has("from")) return null;

  const from = headerAddresses(headers.get("from"));
  const originalDate = extractForwardedHeaderHints({
    subject: "Fwd:",
    text: `Date: ${headers.get("date") ?? headers.get("sent") ?? ""}`,
  }).originalDate;
  return {
    note: segments.visibleText.slice(0, 2_000),
    body: segmentEmailBody({ text: lines.slice(index).join("\n") }).visibleText.slice(0, 12_000),
    from: from.length === 1 ? from[0] : null,
    to: headerAddresses(headers.get("to")),
    cc: headerAddresses(headers.get("cc")),
    originalDate,
  };
}

export function forwardedTaskOwnerEvidence(
  original: Pick<NonNullable<ReturnType<typeof forwardedTaskEvidence>>, "from" | "to">,
  forwarderEmail: string
): "original_sender" | "direct_recipient" | null {
  const forwarder = taskEmailAddress(forwarderEmail);
  if (original.from === forwarder) return "original_sender";
  return original.from && original.to.includes(forwarder) ? "direct_recipient" : null;
}

export function printProofTaskRecipient(input: {
  to: readonly string[];
  from: string | null;
  sharedAddresses: ReadonlySet<string>;
  activeUsers: readonly Teammate[];
  currentText: string;
}): Teammate | null {
  const sender = taskEmailAddress(input.from);
  if (!sender || input.sharedAddresses.has(sender)) return null;
  if (input.activeUsers.some((member) => taskEmailAddress(member.email) === sender)) return null;

  const directAddresses = [...new Set(input.to.map(taskEmailAddress))]
    .filter((address) => address && !input.sharedAddresses.has(address));
  const recipient = uniqueDirectEmailRecipient(directAddresses, input.activeUsers);
  if (!recipient) return null;

  const greeted = greetingNames(input.currentText).map((name) => name.toLowerCase());
  if (!greeted.length) return directAddresses.length === 1 ? recipient : null;
  const fullName = recipient.name.trim().toLowerCase();
  const firstName = fullName.split(/\s+/)[0];
  return greeted.length === 1 && (greeted[0] === fullName || greeted[0] === firstName)
    ? recipient
    : null;
}

function containsIdentity(evidence: string, identity: string): boolean {
  if (!identity) return false;
  const escaped = identity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}._%+@-])${escaped}(?=$|[^\\p{L}\\p{N}._%+@-]|\\.(?=\\s|$))`, "iu")
    .test(evidence);
}

function namedAssignee(
  evidence: unknown,
  note: string,
  teammates: readonly NamedTeammate[]
): NamedTeammate | null {
  if (typeof evidence !== "string" || !evidenceInText(evidence, note)) return null;
  // An exact email or full name disambiguates a shared first name.
  for (const identity of [
    (member: NamedTeammate) => taskEmailAddress(member.email),
    (member: NamedTeammate) => member.name.trim(),
    (member: NamedTeammate) => member.name.trim().split(/\s+/)[0],
  ]) {
    const matches = teammates.filter((member) => containsIdentity(evidence, identity(member)));
    if (matches.length) return matches.length === 1 ? matches[0] : null;
  }
  return null;
}

export function groundForwardedTaskCandidates(
  raw: unknown,
  input: { note: string; eligibleOriginalBody: string; activeUsers: readonly NamedTeammate[] }
): unknown {
  if (!raw || typeof raw !== "object" || !("taskCandidates" in raw) ||
      !Array.isArray(raw.taskCandidates)) return raw;

  return {
    taskCandidates: raw.taskCandidates.slice(0, 5).flatMap((row: unknown) => {
      if (!row || typeof row !== "object" || !("actionEvidence" in row) ||
          typeof row.actionEvidence !== "string") return [];
      if (!evidenceInText(row.actionEvidence, input.note) &&
          !evidenceInText(row.actionEvidence, input.eligibleOriginalBody)) return [];

      const proposed = row as Record<string, unknown>;
      if (typeof proposed.requestedAssigneeEmail !== "string" || !proposed.requestedAssigneeEmail) {
        return [proposed];
      }
      const assignee = namedAssignee(proposed.assigneeEvidence, input.note, input.activeUsers);
      return [{
        ...proposed,
        requestedAssigneeEmail: assignee &&
          taskEmailAddress(assignee.email) === taskEmailAddress(proposed.requestedAssigneeEmail)
          ? assignee.email
          : "",
      }];
    }),
  };
}
