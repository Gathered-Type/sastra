import { looksAutomatedSender } from "./reply-tracking-policy";

/** Only whole replies. "Thanks, please …", "Yes" and "Approved" can all change work. */
export function isCourtesyReply(subject: string | null | undefined, newestText: string) {
  return /^\s*re\s*:/i.test(subject ?? "") &&
    /^(?:thank you(?: very much| so much)?|thanks(?: a lot| so much)?|many thanks|noted(?:,? thanks)?|got it(?:,? thanks)?|received(?:,? thanks)?)[.!\s]*$/i.test(newestText.trim());
}

/** Skip only high-confidence noise in automatic project discovery. Keep
 * forwards, attachments, standalone subjects, and human/ambiguous mail. */
export function skipAutomaticDiscovery(input: {
  fromAddr: string | null;
  subject: string | null;
  hasAttachments?: boolean;
  includeQuotedHistory?: boolean;
}, newestText: string) {
  if (input.includeQuotedHistory || input.hasAttachments) return false;
  const subject = input.subject?.trim() ?? "";
  if (!subject && !newestText.trim()) return true;
  if (isCourtesyReply(subject, newestText)) return true;
  if (!looksAutomatedSender(input.fromAddr)) return false;
  return /^(?:delivery status notification \((?:failure|delay)\)|undelivered mail returned to sender|mail delivery failed: returning message to sender|(?:your |google )?(?:verification|sign-in|login|security) code(?: is)?(?:[ :-]+\d{4,10})?|(?:critical )?security alert)$/i.test(subject);
}
