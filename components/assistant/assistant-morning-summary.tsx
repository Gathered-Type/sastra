import Link from "next/link";
import { ChevronRight, ListChecks, Mail, MailQuestion } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { AssistantMorningSummaryItem } from "@/lib/assistant/types";

const GROUPS: Array<{
  kind: AssistantMorningSummaryItem["kind"];
  title: string;
  icon: typeof Mail;
}> = [
  { kind: "reply", title: "Replies you owe", icon: MailQuestion },
  { kind: "follow_up", title: "Follow-ups due", icon: Mail },
  { kind: "task", title: "Tasks", icon: ListChecks },
];

/**
 * The assistant's morning summary. The stored text stays the model's view
 * of the message; people get the same lines as links to where the work is.
 */
export function AssistantMorningSummaryContent({
  content,
  items,
}: {
  content: string;
  items: AssistantMorningSummaryItem[];
}) {
  const paragraphs = content.split(/\n{2,}/);
  const greeting = paragraphs[0] ?? "";
  const hint = paragraphs.length > 1 ? paragraphs[paragraphs.length - 1] : null;

  return (
    <div className="space-y-3 whitespace-normal">
      <p className="font-medium">{greeting}</p>
      {GROUPS.map((group) => {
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
              {groupItems.map((item) => (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    className="group flex min-h-11 items-start gap-2 rounded-lg border border-transparent bg-background/60 px-2.5 py-2 transition-colors hover:border-border hover:bg-background focus-visible:border-ring focus-visible:outline-none"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-pretty font-medium leading-snug">
                        {item.title}
                        {item.isNew ? (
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
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
