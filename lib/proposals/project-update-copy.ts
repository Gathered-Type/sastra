/**
 * Project status-feed wording for the funding proposal lifecycle. Pure so the
 * copy stays consistent between sending, recording an answer, and tests.
 */
import {
  PROPOSAL_ANSWER_LABELS,
  type ProposalAnswer,
} from "@/lib/budget/funding-path";

function who(input: { recipientName: string | null; partnerName: string | null }) {
  const person = input.recipientName?.trim();
  const organization = input.partnerName?.trim();
  if (person && organization && person !== organization) return `${person} (${organization})`;
  return person || organization || null;
}

export function proposalSentUpdateBody(input: {
  recipientName: string | null;
  partnerName: string | null;
  recipientEmail: string;
  amountLabel: string;
  hasPrintOptions: boolean;
}): string {
  const to = who(input) ?? input.recipientEmail;
  const amount = input.hasPrintOptions
    ? `from ${input.amountLabel}, depending on the print quantity`
    : `for ${input.amountLabel}`;
  return `Sent the funding proposal to ${to} ${amount}. Waiting for their answer.`;
}

export function proposalAnswerUpdateBody(input: {
  partnerName: string;
  answer: ProposalAnswer;
  agreedAmountLabel: string | null;
  /** The printing option chosen, for example "2,000 copies". */
  choiceLabel?: string | null;
  note: string | null;
}): string | null {
  if (input.answer === "waiting") return null;
  const amount = input.choiceLabel
    ? ` for ${input.choiceLabel}${input.agreedAmountLabel ? ` (${input.agreedAmountLabel})` : ""}`
    : input.agreedAmountLabel
      ? ` for ${input.agreedAmountLabel}`
      : "";
  const lead =
    input.answer === "declined"
      ? `${input.partnerName} declined the funding proposal.`
      : input.answer === "donation"
        ? `${input.partnerName} accepted the funding proposal and will give a donation${amount}.`
        : input.answer === "mou"
          ? `${input.partnerName} accepted the funding proposal with an MoU${amount}.`
          : input.answer === "invoice_only"
            ? `${input.partnerName} accepted the funding proposal${amount}. Funding is by invoice only; no funding MoU is required.`
            : input.answer === "no_mou"
              ? `${input.partnerName} accepted the funding proposal without an MoU${amount}.`
              : `${input.partnerName} accepted the funding proposal (${PROPOSAL_ANSWER_LABELS[input.answer]})${amount}.`;
  const note = input.note?.trim();
  return note ? `${lead} Note: ${note}` : lead;
}
