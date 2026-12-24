import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronRight, CircleCheck, ListChecks, Mail, MailQuestion, MessageCircle, Users } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { useUserActive } from "@/hooks/use-user-active";
import { getLatestMorningSummary } from "@/lib/assistant/actions";
import type { AssistantMorningSummaryItem } from "@/lib/assistant/types";
import { addTaskFromChat, markChatItemDone } from "@/lib/chat/follow-through-actions";
import { setTaskAssignmentDeferred } from "@/lib/tasks/actions";
import { cn } from "@/lib/utils";

const GROUPS: Array<{
  kind: AssistantMorningSummaryItem["kind"];
  title: string;
  icon: typeof Mail;
}> = [
  { kind: "reply", title: "Replies you owe", icon: MailQuestion },
  { kind: "follow_up", title: "Follow-ups due", icon: Mail },
  { kind: "chat", title: "From chat", icon: MessageCircle },
  { kind: "task", title: "Tasks", icon: ListChecks },
  { kind: "teammate", title: "From teammates · No due date", icon: Users },
  { kind: "weekly", title: "Weekly review", icon: CalendarDays },
];

const isReview = (item: AssistantMorningSummaryItem) =>
  item.kind === "teammate" || item.kind === "weekly";

type SummaryProps = {
  messageId: string;
  content: string;
  summary: { items: AssistantMorningSummaryItem[]; live: boolean };
  onNavigate?: () => void;
  onPrompt?: (prompt: string) => void;
  promptsDisabled?: boolean;
};

type RowActions = Pick<SummaryProps, "onNavigate" | "onPrompt" | "promptsDisabled"> & {
  onDone?: (item: AssistantMorningSummaryItem) => void;
  onAddTask?: (item: AssistantMorningSummaryItem) => void;
  onDefer?: (item: AssistantMorningSummaryItem) => void;
  checkRelated?: () => Promise<boolean>;
};

export function AssistantMorningSummaryContent(props: SummaryProps) {
  if (props.summary.live) return <LiveSummary {...props} />;
  return <SummaryList content={props.content} items={props.summary.items} onNavigate={props.onNavigate} />;
}

const withoutItem = (items: AssistantMorningSummaryItem[], removed: AssistantMorningSummaryItem) =>
  items.filter((item) => item.key !== removed.key).map((item) =>
    removed.taskId && item.related?.some((task) => task.taskId === removed.taskId)
      ? { ...item, related: item.related.filter((task) => task.taskId !== removed.taskId) }
      : item
  );
const itemKey = (item: AssistantMorningSummaryItem) => item.key;

function LiveSummary({ messageId, content, summary, onNavigate, onPrompt, promptsDisabled }: SummaryProps) {
  const router = useRouter();
  const active = useUserActive();
  const [update, setUpdate] = useState<{
    source: SummaryProps["summary"];
    content: string;
    items: AssistantMorningSummaryItem[];
  } | null>(null);
  const refreshSequence = useRef(0);
  const moving = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    const request = ++refreshSequence.current;
    try {
      const next = await getLatestMorningSummary();
      if (next?.messageId !== messageId) return false;
      if (request === refreshSequence.current) {
        setUpdate({ source: summary, content: next.content, items: next.items });
      }
      return request === refreshSequence.current;
    } catch {
      return false;
    }
  }, [messageId, summary]);

  useEffect(() => {
    if (!active) return;
    let pending = false;
    async function check() {
      if (pending || document.hidden) return;
      pending = true;
      await refresh();
      pending = false;
    }
    // Back navigation can restore the page from the client cache.
    void check();
    window.addEventListener("focus", check);
    const timer = window.setInterval(check, 30_000);
    return () => {
      window.removeEventListener("focus", check);
      window.clearInterval(timer);
    };
  }, [active, refresh]);

  const current = update?.source === summary ? update : { content, items: summary.items };
  const mutation = useOptimisticAction({
    state: current.items,
    update: withoutItem,
    getKey: itemKey,
  });

  const markDone = (item: AssistantMorningSummaryItem) =>
    mutation.run(item, () => markChatItemDone(chatItemId(item)), {
      errorMessage: "Couldn't save that. Check your internet and try again.",
      onSuccess: () => void refresh(),
    });

  const addTask = (item: AssistantMorningSummaryItem) =>
    mutation.run(item, () => addTaskFromChat(chatItemId(item)), {
      errorMessage: "Couldn't add the task. Check your internet and try again.",
      onSuccess: (result) => {
        void refresh();
        const taskId = result.ok ? result.data?.taskId : undefined;
        toast.success("Task added", {
          action: taskId
            ? {
                label: "Open task",
                onClick: () => {
                  onNavigate?.();
                  router.push(`/tasks?task=${taskId}`);
                },
              }
            : undefined,
        });
      },
    });

  const moveToLater = (item: AssistantMorningSummaryItem) => {
    const { taskId, assignedAt } = item;
    if (item.kind !== "teammate" || !taskId || !assignedAt || moving.current.has(item.key)) return;
    moving.current.add(item.key);
    mutation.run(item, () => setTaskAssignmentDeferred(taskId, true, assignedAt), {
      errorMessage: "Couldn't move the task to Later. Try again.",
      onError: () => moving.current.delete(item.key),
      onSuccess: () => {
        moving.current.delete(item.key);
        toast.success("Task moved to Later");
        void refresh();
        router.refresh();
      },
    });
  };

  return (
    <SummaryList
      content={current.content}
      items={mutation.state}
      onNavigate={onNavigate}
      onDone={markDone}
      onAddTask={addTask}
      onDefer={moveToLater}
      onPrompt={onPrompt}
      promptsDisabled={promptsDisabled}
      checkRelated={refresh}
    />
  );
}

const chatItemId = (item: AssistantMorningSummaryItem) => item.key.slice("chat:".length);

function SummaryList({
  content,
  items,
  ...rows
}: {
  content: string;
  items: AssistantMorningSummaryItem[];
} & RowActions) {
  const paragraphs = content.split(/\n{2,}/);
  const greeting = paragraphs[0] ?? "";
  const hint = paragraphs.length > 1 ? paragraphs[paragraphs.length - 1] : null;
  const ordinary = items.filter((item) => !isReview(item));
  const earlier = ordinary.filter((item) => item.earlier);
  const review = items.filter(isReview);

  return (
    <div className="space-y-3 whitespace-normal">
      <p className="flex items-center gap-1.5 font-medium" aria-live="polite">
        {!items.length ? <CircleCheck className="size-4 shrink-0 text-success" aria-hidden /> : null}
        {greeting}
      </p>
      <ItemGroups {...rows} items={ordinary.filter((item) => !item.earlier)} />
      {earlier.length ? (
        <details className="group/earlier">
          <summary className="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="size-3.5 transition-transform group-open/earlier:rotate-90 motion-reduce:transition-none"
              aria-hidden
            />
            Still open ({earlier.length})
          </summary>
          <div className="mt-1 space-y-3">
            <ItemGroups {...rows} items={earlier} />
          </div>
        </details>
      ) : null}
      <ItemGroups {...rows} items={review} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function ItemGroups({
  items,
  onNavigate,
  onDone,
  onAddTask,
  onDefer,
  onPrompt,
  promptsDisabled,
  checkRelated,
}: {
  items: AssistantMorningSummaryItem[];
} & RowActions) {
  return GROUPS.map((group) => {
    const groupItems = items.filter((item) => item.kind === group.kind);
    if (!groupItems.length) return null;
    const Icon = group.icon;
    return (
      <section key={group.kind} aria-label={group.title}>
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Icon className="size-3.5" aria-hidden />
          {group.title}
        </h3>
        <ul className="mt-1 space-y-1">
          {groupItems.map((item) => item.kind === "teammate" ? (
            <TeammateRow
              key={item.key}
              item={item}
              onNavigate={onNavigate}
              onDefer={onDefer}
              onPrompt={onPrompt}
              promptsDisabled={promptsDisabled}
              checkRelated={checkRelated}
            />
          ) : (
            <li
              key={item.key}
              className="rounded-lg border border-transparent bg-background/60 transition-colors hover:border-border hover:bg-background"
            >
              <Link
                href={item.href}
                onNavigate={onNavigate}
                className="group flex min-h-11 items-start gap-2 rounded-lg border border-transparent px-2.5 py-2 focus-visible:border-ring focus-visible:outline-none"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-pretty font-medium leading-snug">
                    {item.title}
                    {item.isNew && !isReview(item) ? (
                      <Badge variant="secondary" className="ml-1.5 align-middle">
                        New
                      </Badge>
                    ) : null}
                  </span>
                  {item.detail ? (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {item.detail}
                    </span>
                  ) : null}
                </span>
                <ChevronRight
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                  aria-hidden
                />
              </Link>
              {item.examples?.map(example => (
                <Link key={example.label} href={example.href} onNavigate={onNavigate}
                  className="block rounded-md px-2.5 py-2 text-xs hover:bg-background focus-visible:outline-2">
                  <span className="font-medium">{example.label} · {example.title}</span>
                  {example.context ? <span className="block text-muted-foreground">{example.context}</span> : null}
                </Link>
              ))}
              {item.kind === "chat" && onDone ? (
                <div className="flex flex-wrap gap-1.5 px-2.5 pb-2">
                  {item.canAddTask && onAddTask ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Add task: ${item.title}`}
                      onClick={() => onAddTask(item)}
                    >
                      Add task
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant={item.canAddTask && onAddTask ? "ghost" : "outline"}
                    aria-label={`Done: ${item.title}`}
                    onClick={() => onDone(item)}
                  >
                    Done
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {group.kind === "teammate" && onPrompt ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={promptsDisabled}
            className="mt-1"
            onClick={() => onPrompt(
              `Show me one other older undated request from a teammate that I can work on. Exclude ${groupItems.map(taskReference).join(", ")}. Tell me why you picked it and link the task. Just show me the suggestion.`
            )}
          >
            Ask for another suggestion
          </Button>
        ) : null}
      </section>
    );
  });
}

function taskReference(item: AssistantMorningSummaryItem) {
  return item.project ? `“${item.title}” on “${item.project}”` : `“${item.title}” with no project`;
}

function fundingPrompt(item: AssistantMorningSummaryItem) {
  if (!/\b(?:funding|funds|funded|financing|payments?|budget|receipts?)\b/i.test(item.title)) return null;
  const projects = [...new Set([item.project, ...(item.related ?? []).map((task) => task.project)])]
    .filter((project): project is string => Boolean(project));
  if (!projects.length) return null;
  const instructions = "For each project, show commitments and funding received separately. Link the records. If evidence is missing, suggest a draft question here. Leave the records unchanged.";
  const named = `Review funding for the task “${item.title}” on these projects only. ${instructions}\n\n${projects.map((project) => `- “${project}”`).join("\n")}`;
  if (named.length <= 4000) return named;
  return `Review funding for ${taskReference(item)} and its related projects. Read the current morning summary to find the projects with the matching request. ${instructions}`;
}

function TeammateRow({
  item,
  onNavigate,
  onDefer,
  onPrompt,
  promptsDisabled,
  checkRelated,
}: { item: AssistantMorningSummaryItem } & RowActions) {
  const funding = onPrompt ? fundingPrompt(item) : null;
  return (
    <li className="space-y-2 rounded-lg border border-border bg-background/60 px-2.5 py-2">
      <div>
        <p className="break-words text-pretty font-medium leading-snug">{item.title}</p>
        {item.project ? <p className="break-words text-xs text-muted-foreground">{item.project}</p> : null}
        {item.detail ? <p className="mt-0.5 text-xs text-muted-foreground">{item.detail}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Link
          href={item.href}
          onNavigate={onNavigate}
          className={buttonVariants({ size: "sm", variant: "outline" })}
          aria-label={`Open task ${taskReference(item)}`}
        >
          Open task
        </Link>
        {onPrompt ? (
          <Button type="button" size="sm" variant="outline" disabled={promptsDisabled}
            onClick={() => onPrompt(
              `Help me prepare the next step for the task ${taskReference(item)}. Check the task and related records, link the evidence, explain what is still open, and suggest one action I can review. Leave records unchanged and show any draft here.`
            )}
          >
            Prepare next step
          </Button>
        ) : null}
        {funding && onPrompt ? (
          <Button type="button" size="sm" variant="outline" disabled={promptsDisabled}
            onClick={() => onPrompt(funding)}
          >
            Review funding
          </Button>
        ) : null}
        {onDefer && item.taskId && item.assignedAt ? (
          <Button type="button" size="sm" variant="ghost"
            aria-label={`Move to Later ${taskReference(item)}`}
            onClick={() => onDefer(item)}
          >
            Move to Later
          </Button>
        ) : null}
      </div>
      {item.related?.length ? (
        <RelatedTasks tasks={item.related} title={item.title} onNavigate={onNavigate} checkRelated={checkRelated} />
      ) : null}
    </li>
  );
}

function RelatedTasks({
  tasks,
  title,
  onNavigate,
  checkRelated,
}: Pick<RowActions, "onNavigate" | "checkRelated"> & {
  tasks: NonNullable<AssistantMorningSummaryItem["related"]>;
  title: string;
}) {
  const [status, setStatus] = useState<"idle" | "checking" | "ready" | "error">("idle");
  const latestCheck = useRef(0);

  async function check() {
    if (!checkRelated) return;
    const request = ++latestCheck.current;
    setStatus("checking");
    const verified = await checkRelated();
    if (request === latestCheck.current) setStatus(verified ? "ready" : "error");
  }

  return (
    <Collapsible onOpenChange={(open) => {
      if (open) void check();
    }}>
      <CollapsibleTrigger className="group/related flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        <ChevronRight className="size-3.5 shrink-0 transition-transform group-data-open/related:rotate-90 motion-reduce:transition-none" aria-hidden />
        Related tasks ({tasks.length})
      </CollapsibleTrigger>
      <CollapsiblePanel>
        {!checkRelated || status === "ready" ? (
          <ul className="divide-y">
            {tasks.map((task) => (
              <li key={task.taskId}>
                <Link href={task.href} onNavigate={onNavigate}
                  className="group flex min-h-11 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label={task.project ? `Open ${title} on ${task.project}` : `Open ${title} with no project`}
                >
                  <span className="min-w-0 break-words">{task.project ?? "No project"}</span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : status === "error" ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            Couldn't check the related tasks.
            <Button type="button" size="xs" variant="outline" onClick={() => void check()}>Try again</Button>
          </div>
        ) : (
          <p role="status" className={cn("px-2 py-1.5 text-xs text-muted-foreground", status === "idle" && "hidden")}>
            Checking related tasks…
          </p>
        )}
      </CollapsiblePanel>
    </Collapsible>
  );
}
