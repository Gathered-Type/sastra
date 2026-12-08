"use client";

import { FileLink } from "@/components/files/file-link";
import { generatedDocumentFilename } from "@/lib/files/document-name";

import { confirmDialog } from "@/lib/dialog-requests";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  Download,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";

import { formatDate } from "@/lib/format";
import { CompletionDatePlanner } from "@/components/budget/completion-date-planner";
import {
  OutgoingAttachmentReview,
  type OutgoingEmailAttachment,
} from "@/components/email/outgoing-attachment-review";

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  draftMouProposal,
  sendMouProposal,
  updateProposedCompletionDate,
} from "@/lib/proposals/actions";
import { learnFromEmailEdit } from "@/lib/print/actions";
import { usePropState } from "@/hooks/use-prop-state";
import { useSettle, useSuccessBeat } from "@/hooks/use-settle";
import { DoneCheck } from "@/components/ui/done-check";
import { PROPOSAL_ANSWER_LABELS, proposalAnswer } from "@/lib/budget/funding-path";
import { EmailDraftControls } from "@/components/email/email-draft-controls";
import {
  discardEmailDraft,
  saveEmailDraft,
} from "@/lib/email/draft-actions";
import {
  emailDraftValueEqual,
  type EmailDraftDTO,
  type EmailDraftValue,
} from "@/lib/email/draft-types";

export type ProposalDTO = {
  id: string;
  recipientName: string | null;
  recipientEmail: string;
  subject: string;
  currency: string;
  totalAmount: string;
  budgetApprovalRequestId: string | null;
  fileId: string | null;
  status: string;
  fundingPath?: string | null;
  sentAt: string;
  sentByName: string | null;
};

function money(value: string | number, currency: string) {
  const n = Number(value) || 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

function statusVariant(status: string): "default" | "secondary" | "outline" {
  if (status === "accepted") return "default";
  if (status === "declined") return "outline";
  return "secondary";
}

export function ProposalPanel({
  organizationName,
  quotationId,
  quotationFingerprint,
  projectId,
  projectSlug,
  printRunId,
  partnerQuoteMode,
  partnerQuoteTotal,
  hasPrintOptions = false,
  currency,
  canEdit,
  fundingEmail,
  approvalRequired,
  approvalCanSend,
  approvalGateReason,
  proposedCompletionDate,
  realCompletionDeadline,
  initialEmailDraft,
  proposals,
  autoDraft = false,
}: {
  /** Start the email draft once, right after a guided proposal is saved. */
  autoDraft?: boolean;
  organizationName?: string | null;
  quotationId?: string;
  quotationFingerprint?: string;
  projectId: string;
  projectSlug: string;
  printRunId?: string | null;
  partnerQuoteMode: "itemized" | "per_copy" | null;
  partnerQuoteTotal: number;
  hasPrintOptions?: boolean;
  currency: string;
  canEdit: boolean;
  fundingEmail: string | null;
  approvalRequired: boolean;
  approvalCanSend: boolean;
  approvalGateReason: string | null;
  /** Self-set completion date offered in drafts before a real agreement exists. */
  proposedCompletionDate: string | null;
  /** The signed agreement's completion deadline, if any (supersedes the above). */
  realCompletionDeadline: string | null;
  initialEmailDraft: EmailDraftDTO | null;
  proposals: ProposalDTO[];
}) {
  const router = useRouter();
  const recipientEmail = fundingEmail?.trim() ?? "";
  const [pending, start] = useTransition();
  const [drafting, setDrafting] = useState(false);
  const [draftMutationPending, startDraftMutation] = useTransition();
  const { settle } = useSettle();
  const sentBeat = useSuccessBeat();
  const [discardingDraft, setDiscardingDraft] = useState(false);
  const [savedEmailDraft, setSavedEmailDraft] = useState(initialEmailDraft);
  const reviewKey = `${recipientEmail}:${quotationFingerprint ?? "default"}`;
  const [review, setReview] = useState({ key: reviewKey, confirmed: false });
  if (review.key !== reviewKey) {
    setReview({ key: reviewKey, confirmed: false });
  }
  const confirmed = review.key === reviewKey && review.confirmed;
  function setConfirmed(confirmed: boolean) {
    setReview({ key: reviewKey, confirmed });
  }
  const [visibleProposals, setVisibleProposals] = usePropState(proposals);
  const [sendingProposalId, setSendingProposalId] = useState<string | null>(
    null
  );
  const [proposedDate, setProposedDate] = usePropState(proposedCompletionDate ?? "");

  function saveProposedDate(value: string) {
    const previous = proposedDate;
    setProposedDate(value); // optimistic
    start(async () => {
      const res = await updateProposedCompletionDate(projectId, value || null);
      if (res?.error) {
        setProposedDate(previous);
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }
  const [compose, setCompose] = useState<{
    cc: string;
    subject: string;
    body: string;
    baselineSubject: string;
    baselineBody: string;
  } | null>(null);

  const hasEmail = Boolean(recipientEmail);
  const perCopyAttachment = partnerQuoteMode === "per_copy";
  const attachmentName = generatedDocumentFilename({ orgName: organizationName }, `${projectSlug}-partner-quotation`, perCopyAttachment ? "pdf" : "xlsx");
  const quotationQuery = quotationId ? `&quotation=${encodeURIComponent(quotationId)}` : "";
  const runQuery = printRunId
    ? `&run=${encodeURIComponent(printRunId)}`
    : "";
  const proposalAttachments: OutgoingEmailAttachment[] = [
    {
      name: attachmentName,
      mimeType: perCopyAttachment
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      previewUrl: perCopyAttachment
        ? `/api/projects/${projectSlug}/budget/partner-pdf?inline=1${runQuery}`
        : `/api/projects/${projectSlug}/budget/export?audience=partner${runQuery}${quotationQuery}`,
      description: "Partner-safe quotation",
    },
  ];
  const draftContextId = quotationId ?? printRunId ?? projectId;
  const currentDraftValue: EmailDraftValue | null = compose
    ? {
        toAddresses: recipientEmail ? [recipientEmail] : [],
        ccAddresses: compose.cc
          .split(/[,\n;]/)
          .map((email) => email.trim())
          .filter(Boolean),
        subject: compose.subject,
        body: compose.body,
        baselineSubject: compose.baselineSubject,
        baselineBody: compose.baselineBody,
      }
    : null;
  const hasUnsavedChanges = currentDraftValue
    ? !savedEmailDraft ||
      !emailDraftValueEqual(currentDraftValue, savedEmailDraft)
    : false;

  function startDraft() {
    if (drafting) return;
    if (savedEmailDraft) {
      setCompose({
        cc: savedEmailDraft.ccAddresses.join(", "),
        subject: savedEmailDraft.subject,
        body: savedEmailDraft.body,
        baselineSubject:
          savedEmailDraft.baselineSubject ?? savedEmailDraft.subject,
        baselineBody: savedEmailDraft.baselineBody ?? savedEmailDraft.body,
      });
      setConfirmed(false);
      toast.success("Saved draft restored");
      return;
    }
    setDrafting(true);
    start(async () => {
      try {
        const res = await draftMouProposal(projectId, printRunId, quotationId);
        if ("error" in res) {
          toast.error(res.error);
          return;
        }
        setCompose({
          cc: res.defaultCcEmails.join(", "),
          subject: res.subject,
          body: res.body,
          baselineSubject: res.subject,
          baselineBody: res.body,
        });
        setConfirmed(false);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not draft the partner email. Try again.");
      } finally {
        setDrafting(false);
      }
    });
  }

  const autoDrafted = useRef(false);
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!autoDraft || autoDrafted.current || !canEdit) return;
    autoDrafted.current = true;
    cardRef.current?.scrollIntoView({ block: "start" });
    startDraft();
    // Runs once when the guided save asks for the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoDraft, canEdit]);

  function saveDraft() {
    if (!currentDraftValue) return;
    startDraftMutation(async () => {
      try {
        const result = await saveEmailDraft({
          projectId,
          kind: "funding_proposal",
          contextId: draftContextId,
          ...currentDraftValue,
        });
        if (result.error || !result.draft) {
          toast.error(result.error || "Could not save the draft.");
          return;
        }
        setSavedEmailDraft(result.draft);
        toast.success("Draft saved");
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Could not save the draft."
        );
      }
    });
  }

  async function discardDraft() {
    if (
      !(await confirmDialog("Discard this saved proposal draft and close the composer?"))
    ) {
      return;
    }
    setDiscardingDraft(true);
    startDraftMutation(async () => {
      try {
        const result = await discardEmailDraft(
          "funding_proposal",
          draftContextId
        );
        if (result.error) {
          toast.error(result.error);
          return;
        }
        setSavedEmailDraft(null);
        setCompose(null);
        toast.success("Draft discarded");
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Could not discard the draft."
        );
      } finally {
        setDiscardingDraft(false);
      }
    });
  }

  async function closeComposer() {
    if (
      hasUnsavedChanges &&
      !(await confirmDialog("Close without saving your latest changes?"))
    ) {
      return;
    }
    setCompose(null);
  }

  function send() {
    if (!compose || !hasEmail || !confirmed) return;
    const outgoing = { ...compose, to: recipientEmail };
    const optimisticId = `sending-${crypto.randomUUID()}`;
    setSendingProposalId(optimisticId);
    setVisibleProposals((current) => [
      {
        id: optimisticId,
        recipientName: null,
        recipientEmail: outgoing.to,
        subject: outgoing.subject,
        currency,
        totalAmount: partnerQuoteTotal.toFixed(2),
        budgetApprovalRequestId: null,
        fileId: null,
        status: "sending",
        sentAt: new Date().toISOString(),
        sentByName: null,
      },
      ...current,
    ]);
    start(async () => {
      try {
        const res = await sendMouProposal(
          projectId,
          {
            quotationFingerprint,
            subject: outgoing.subject,
            body: outgoing.body,
            ccEmails: outgoing.cc
              .split(/[,\n;]/)
              .map((e) => e.trim())
              .filter(Boolean),
          },
          printRunId,
          quotationId
        );
        if (res?.error) {
          setVisibleProposals((current) =>
            current.filter((proposal) => proposal.id !== optimisticId)
          );
          setSendingProposalId(null);
          toast.error(res.error);
          return;
        }
        if (!res.proposal) {
          setVisibleProposals((current) =>
            current.filter((proposal) => proposal.id !== optimisticId)
          );
          setSendingProposalId(null);
          toast.error("The proposal was sent, but its history could not be loaded.");
          router.refresh();
          return;
        }
        setVisibleProposals((current) =>
          current.map((proposal) =>
            proposal.id === optimisticId ? res.proposal! : proposal
          )
        );
        setSendingProposalId(null);
        const edited =
          outgoing.subject !== outgoing.baselineSubject ||
          outgoing.body !== outgoing.baselineBody;
        if (edited) {
          void learnFromEmailEdit({
            operation: "draft_mou_proposal",
            projectId,
            baselineSubject: outgoing.baselineSubject,
            baselineBody: outgoing.baselineBody,
            finalSubject: outgoing.subject,
            finalBody: outgoing.body,
          }).catch(() => {});
        }
        toast.success("Proposal sent");
        // Confirm on the button the person pressed, then close the email and
        // leave them looking at the new row in the history.
        await sentBeat.play();
        settle(() => {
          setSavedEmailDraft(null);
          setCompose(null);
        }, `[data-proposal-row="${res.proposal.id}"]`);
        router.refresh();
      } catch (err) {
        setVisibleProposals((current) =>
          current.filter((proposal) => proposal.id !== optimisticId)
        );
        setSendingProposalId(null);
        toast.error(err instanceof Error ? err.message : "Could not send.");
      }
    });
  }

  return (
    <Card ref={cardRef} id={quotationId ? `partner-email-${quotationId}` : "partner-email"} tabIndex={-1} className="scroll-mt-32" aria-labelledby={`partner-email-heading-${quotationId ?? "default"}`}>
      <CardHeader>
        <CardTitle id={`partner-email-heading-${quotationId ?? "default"}`} className="flex items-center gap-2">
          <Mail className="size-4" />
          Email quote to partner
        </CardTitle>
        <CardDescription>
          {hasPrintOptions ? "Email the funding partner the saved quotation with alternative print quantities." : <>Email the funding partner the saved {money(partnerQuoteTotal, currency)} quotation.</>}{" "}
          Review the recipient, message, and attachment. Nothing goes out until you confirm.
        </CardDescription>
        {canEdit && !compose ? (
          <CardAction>
            <Button
              size="sm"
              disabled={pending || drafting}
              aria-busy={drafting}
              onClick={startDraft}
            >
              {drafting ? (
                <span className="motion-safe:animate-spin" aria-hidden="true">
                  <Loader2 className="size-4" />
                </span>
              ) : <Mail className="size-4" />}
              {drafting
                ? "Drafting…"
                : savedEmailDraft
                  ? "Resume draft"
                  : "Draft proposal"}
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {drafting ? (
          <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-lg border border-primary/25 bg-primary/5 p-4">
            <span className="shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true">
              <Loader2 className="size-6" />
            </span>
            <div className="min-w-0 space-y-1">
              <p className="font-medium">Writing your proposal email…</p>
              <p className="text-sm text-muted-foreground">
                You can review and edit it before sending. Nothing is sent yet.
              </p>
            </div>
          </div>
        ) : null}
        {realCompletionDeadline ? (
          <div className="flex items-start gap-2 rounded-lg border border-dashed bg-background/50 p-3 text-sm text-muted-foreground">
            <CalendarClock className="mt-0.5 size-4 shrink-0" />
            <p>
              The signed agreement sets a completion deadline of{" "}
              <strong>{formatDate(realCompletionDeadline)}</strong>, so proposals
              use that date. A proposed completion date no longer applies.
            </p>
          </div>
        ) : canEdit ? (
          <div className="space-y-1.5">
            <Label htmlFor={`proposed-completion-${quotationId ?? "default"}`}>
              {quotationId ? "Proposed project completion date" : "Proposed completion date"} <span className="text-muted-foreground">(optional)</span>
            </Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id={`proposed-completion-${quotationId ?? "default"}`}
                type="date"
                className="w-auto"
                value={proposedDate}
                disabled={pending}
                onChange={(e) => saveProposedDate(e.target.value)}
              />
              <CompletionDatePlanner
                projectId={projectId}
                onPick={(iso) => saveProposedDate(iso)}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {quotationId ? "This date is shared across the project’s partner proposals. " : ""}
              Leave this blank to draft without a timeline. If set, it is
              offered as your target before a license or MoU establishes a real
              deadline.
              <strong> Suggest a date</strong> plans one from your current
              workload.
            </p>
          </div>
        ) : null}
        <div
          className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
            approvalRequired && approvalCanSend
              ? "border-success/30 bg-success/5"
              : "border-dashed bg-background/50 text-muted-foreground"
          }`}
        >
          <ShieldCheck
            className={`mt-0.5 size-4 shrink-0 ${
              approvalRequired && approvalCanSend ? "text-success" : ""
            }`}
          />
          <p>
            {!approvalRequired
              ? "Budget approval is optional and has not been requested. This proposal can be sent normally."
              : approvalCanSend
              ? "The current quotation is approved and can be sent."
              : approvalGateReason ??
                "The current quotation needs unanimous approval before sending."}
          </p>
        </div>
        {canEdit && !hasEmail ? (
          <p className="rounded-lg border border-dashed bg-background/50 p-3 text-sm text-muted-foreground">
            You can draft now. Before sending,{" "}
            <a href={quotationId ? "#partner-proposals" : "#funding-partner"} className="font-medium text-primary underline underline-offset-4">
              add the funding contact email
            </a>{" "}
            in this partner quotation.
          </p>
        ) : null}

        {compose ? (
          <div className="space-y-3 rounded-lg border bg-muted/10 p-3">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label>To</Label>
                <Input value={recipientEmail} readOnly aria-invalid={!hasEmail} />
              </div>
              <div className="space-y-1.5">
                <Label>Cc</Label>
                <Textarea
                  rows={1}
                  value={compose.cc}
                  placeholder="Separate emails with commas"
                  onChange={(e) => {
                    setCompose((c) => (c ? { ...c, cc: e.target.value } : c));
                    setConfirmed(false);
                  }}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Subject</Label>
              <Input
                value={compose.subject}
                onChange={(e) => {
                  setCompose((c) =>
                    c ? { ...c, subject: e.target.value } : c
                  );
                  setConfirmed(false);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Body</Label>
              <Textarea
                rows={10}
                value={compose.body}
                onChange={(e) => {
                  setCompose((c) => (c ? { ...c, body: e.target.value } : c));
                  setConfirmed(false);
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              <Badge variant="outline" className="mr-1.5 align-middle">
                Partner-safe
              </Badge>
              The current partner quotation is attached automatically. Internal
              costs, notes, spend, and the organization donation fee are
              excluded.
            </p>
            <OutgoingAttachmentReview attachments={proposalAttachments} />
            <EmailDraftControls
              hasSavedDraft={Boolean(savedEmailDraft)}
              hasUnsavedChanges={hasUnsavedChanges}
              saving={draftMutationPending && !discardingDraft}
              discarding={discardingDraft}
              updatedAt={savedEmailDraft?.updatedAt ?? null}
              onSave={saveDraft}
              onDiscard={discardDraft}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3">
              <Label className="flex items-center gap-2 text-sm font-normal">
                <Checkbox
                  checked={confirmed}
                  onCheckedChange={(v) => setConfirmed(v === true)}
                />
                I reviewed the recipient, message, and attachment.
              </Label>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending || draftMutationPending}
                  onClick={closeComposer}
                >
                  Close
                </Button>
                <Button
                  size="sm"
                  disabled={
                    pending ||
                    draftMutationPending ||
                    !approvalCanSend ||
                    !confirmed ||
                    !hasEmail ||
                    !compose.subject.trim() ||
                    !compose.body.trim()
                  }
                  onClick={send}
                >
                  {sentBeat.done ? (
                    <DoneCheck />
                  ) : sendingProposalId ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Send className="size-4" />
                  )}
                  {sentBeat.done
                    ? "Sent"
                    : sendingProposalId
                      ? "Sending…"
                      : "Send proposal"}
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {visibleProposals.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No proposals sent yet.
          </p>
        ) : (
          <ul className="divide-y overflow-hidden rounded-lg border">
            {visibleProposals.map((p) => (
              <li
                key={p.id}
                data-proposal-row={p.id}
                className="flex scroll-mt-32 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {p.recipientName
                        ? `${p.recipientName} · ${p.recipientEmail}`
                        : p.recipientEmail}
                    </span>
                    <Badge variant={statusVariant(p.status)}>
                      {p.status === "sending"
                        ? "Sending"
                        : PROPOSAL_ANSWER_LABELS[proposalAnswer(p)]}
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {money(p.totalAmount, p.currency)} ·{" "}
                    {p.status === "sending"
                      ? "Sending now"
                      : new Date(p.sentAt).toLocaleDateString()}
                    {p.sentByName ? ` · ${p.sentByName}` : ""}
                  </p>
                  {p.budgetApprovalRequestId ? (
                    <p className="mt-0.5 text-[11px] text-success">
                      Sent from an approved budget
                    </p>
                  ) : null}
                </div>
                {p.fileId ? (
                  <FileLink
                    href={`/api/files/${p.fileId}/download`}
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    <Download className="size-3.5" />
                    File
                  </FileLink>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
