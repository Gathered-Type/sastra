"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  Clock3,
  ExternalLink,
  MailQuestion,
  MoreHorizontal,
  Reply,
  Sparkles,
  UserRound,
} from "lucide-react";

import type { ReplyItemView } from "@/lib/email/reply-items";
import {
  assignReplyOwner,
  dismissReply,
  markReplyDone,
  snoozeReply,
} from "@/lib/email/reply-item-actions";
import { openAssistant } from "@/lib/assistant/launcher";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { timeAgo } from "@/lib/format";

type Change =
  | { kind: "hide"; id: string }
  | { kind: "snooze"; id: string; until: Date }
  | { kind: "owner"; id: string; ownerUserId: string; ownerName: string };

function applyChange(items: ReplyItemView[], change: Change): ReplyItemView[] {
  if (change.kind === "hide") return items.filter((item) => item.id !== change.id);
  return items.map((item) =>
    item.id !== change.id
      ? item
      : change.kind === "snooze"
        ? { ...item, snoozedUntil: change.until }
        : {
            ...item,
            ownerUserId: change.ownerUserId,
            ownerName: change.ownerName,
            ownerReason: "manual",
            handedOffByName: null,
          }
  );
}

function shortDate(value: Date) {
  return value.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Snooze shows the right day at once; the server's business-day date replaces it. */
function estimatedSnooze(businessDays: number) {
  const date = new Date();
  let left = businessDays;
  while (left > 0) {
    date.setDate(date.getDate() + 1);
    if (date.getDay() !== 0 && date.getDay() !== 6) left -= 1;
  }
  return date;
}

function dueBadge(item: ReplyItemView, now: number) {
  if (item.snoozedUntil && item.snoozedUntil.getTime() > now) {
    return { label: `Snoozed until ${shortDate(item.snoozedUntil)}`, tone: "muted" as const };
  }
  if (item.canWait) return { label: "Can wait", tone: "muted" as const };
  const due = item.snoozedUntil ?? item.dueAt;
  if (due && due.getTime() <= now) return { label: "Reply due", tone: "warning" as const };
  return { label: "Reply owed", tone: "muted" as const };
}

function assistantPrompt(item: ReplyItemView) {
  const who = item.counterpartyName ?? item.counterpartyEmail ?? "them";
  return `Help me reply to ${who} on the email "${item.threadSubject ?? "this thread"}". They wrote: "${item.evidence}". What I need to do: ${item.summary}. Ask me for any facts you don't have before drafting.`;
}

export function ReplyItemsCard({
  items,
  managers,
  currentUserId,
  context,
  replyAnchor,
}: {
  items: ReplyItemView[];
  managers: Array<{ id: string; name: string }>;
  currentUserId: string;
  /** Where the card is shown: the thread itself, My Work, or a project. */
  context: "thread" | "my-work" | "project";
  /** On the thread page, the id of the reply box to jump to. */
  replyAnchor?: string;
}) {
  const router = useRouter();
  const [renderedAt] = useState(() => Date.now());
  // Stable references: the optimistic hook rebases whenever `state` changes.
  const open = useMemo(() => items.filter((item) => item.status === "open"), [items]);
  const settled = useMemo(() => items.filter((item) => item.status !== "open"), [items]);
  const mutation = useOptimisticAction({
    state: open,
    update: applyChange,
    getKey: (change: Change) => change.id,
  });
  const visible = mutation.state;

  if (!visible.length && !settled.length) return null;

  const hide = (item: ReplyItemView, action: () => ReturnType<typeof markReplyDone>) => {
    mutation.run({ kind: "hide", id: item.id }, action, {
      errorMessage: "Couldn't save that. Check your internet and try again.",
      onSuccess: () => router.refresh(),
    });
  };

  const snooze = (item: ReplyItemView, businessDays: number) => {
    mutation.run(
      { kind: "snooze", id: item.id, until: estimatedSnooze(businessDays) },
      () => snoozeReply({ id: item.id, businessDays }),
      {
        errorMessage: "Couldn't snooze it. Try again.",
        onSuccess: () => router.refresh(),
      }
    );
  };

  const giveTo = (item: ReplyItemView, person: { id: string; name: string }) => {
    mutation.run(
      { kind: "owner", id: item.id, ownerUserId: person.id, ownerName: person.name },
      () => assignReplyOwner({ id: item.id, ownerUserId: person.id }),
      {
        errorMessage: "Couldn't change who replies. Try again.",
        onSuccess: () => router.refresh(),
      }
    );
  };

  return (
    <section
      id={context === "thread" ? "review-replies" : undefined}
      aria-label="Replies owed"
      className="scroll-mt-24 space-y-2"
    >
      {context !== "my-work" ? (
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <MailQuestion className="size-4 text-primary" aria-hidden />
          Replies owed
          {visible.length ? (
            <Badge variant="secondary" className="tabular-nums">
              {visible.length}
            </Badge>
          ) : null}
        </h2>
      ) : null}

      {visible.length === 0 && context === "thread" ? (
        <p className="text-sm text-muted-foreground">Every question on this email has an answer.</p>
      ) : null}

      <ul className="space-y-2">
        {visible.map((item) => {
          const badge = dueBadge(item, renderedAt);
          const who = item.counterpartyName ?? item.counterpartyEmail ?? "Outside sender";
          const pending = mutation.isPending(item.id);
          const mine = item.ownerUserId === currentUserId;
          return (
            <li key={item.id} className="@container/reply rounded-xl border bg-card px-4 py-3">
              <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                <p className="min-w-0 flex-1 text-sm font-medium text-pretty">{item.summary}</p>
                <Badge
                  variant="outline"
                  className={cn(
                    badge.tone === "warning"
                      ? "border-warning/30 bg-warning/15 text-warning-text"
                      : "text-muted-foreground"
                  )}
                >
                  {badge.label}
                </Badge>
              </div>
              <blockquote className="mt-2 border-l-2 border-primary/30 pl-3 text-sm text-pretty text-muted-foreground">
                “{item.evidence}”
                <footer className="mt-0.5 text-xs">
                  {who} · {shortDate(item.askedAt)}
                </footer>
              </blockquote>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {context !== "thread" ? (
                  <Link href={`/correspondence/${item.threadId}`} className="font-medium hover:underline">
                    {item.threadSubject ?? "Email"}
                  </Link>
                ) : null}
                {context === "my-work" && item.projectSlug ? (
                  <Link href={`/projects/${item.projectSlug}`} className="hover:underline">
                    {item.projectTitle}
                  </Link>
                ) : null}
                <span className="inline-flex items-center gap-1">
                  <UserRound className="size-3" aria-hidden />
                  {item.ownerName ? (mine ? "You reply" : `${item.ownerName} replies`) : "No one chosen to reply"}
                </span>
                {item.handedOffByName ? (
                  <span>
                    {item.handedOffByName} left this for {mine ? "you" : item.ownerName ?? "a teammate"}
                    {item.handedOffAt ? ` ${timeAgo(item.handedOffAt)}` : ""}
                  </span>
                ) : null}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {context === "thread" && replyAnchor ? (
                  <a href={`#${replyAnchor}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <Reply className="size-3.5" aria-hidden />
                    Reply
                  </a>
                ) : (
                  <Link
                    href={`/correspondence/${item.threadId}`}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Open email <ExternalLink className="size-3.5" aria-hidden />
                  </Link>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openAssistant(assistantPrompt(item))}
                >
                  <Sparkles className="size-3.5" aria-hidden />
                  Ask the assistant
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                    disabled={pending}
                  >
                    <Clock3 className="size-3.5" aria-hidden />
                    Snooze <ChevronDown className="size-3.5" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {[1, 3, 5].map((days) => (
                      <DropdownMenuItem key={days} onClick={() => snooze(item, days)}>
                        {days} business day{days === 1 ? "" : "s"}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => hide(item, () => markReplyDone(item.id))}
                >
                  <Check className="size-3.5" aria-hidden />
                  Mark done
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
                    aria-label="More reply options"
                    disabled={pending}
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-56">
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>Choose who replies</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {managers.map((person) => (
                          <DropdownMenuItem
                            key={person.id}
                            disabled={person.id === item.ownerUserId}
                            onClick={() => giveTo(item, person)}
                          >
                            {person.id === currentUserId ? `${person.name} (you)` : person.name}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Wrong item?</DropdownMenuLabel>
                      <DropdownMenuItem
                        onClick={() =>
                          hide(item, () => dismissReply({ id: item.id, reason: "Not a real request" }))
                        }
                      >
                        Not a question for us
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </li>
          );
        })}
      </ul>

      {context === "thread" && settled.length ? (
        <Collapsible>
          <CollapsibleTrigger className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            Answered and closed ({settled.length})
            <ChevronDown className="size-3.5" aria-hidden />
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <ul className="mt-1 space-y-1.5">
              {settled.map((item) => (
                <li key={item.id} className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                  <p className="text-pretty">{item.summary}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {item.resolution === "answered"
                      ? `Answered${item.resolvedByName ? ` by ${item.resolvedByName}` : ""}`
                      : item.resolution === "dismissed"
                        ? item.resolvedByName || !item.resolutionNote
                          ? `Closed as not a question${item.resolvedByName ? ` by ${item.resolvedByName}` : ""}`
                          : `Closed · ${item.resolutionNote}`
                        : `Marked done${item.resolvedByName ? ` by ${item.resolvedByName}` : ""}`}
                    {item.resolvedAt ? ` · ${shortDate(item.resolvedAt)}` : ""}
                    {item.resolutionNote && item.resolution === "answered" ? ` · ${item.resolutionNote}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </section>
  );
}
