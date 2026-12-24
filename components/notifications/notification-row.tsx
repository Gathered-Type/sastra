import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BellItem } from "@/lib/notifications/client-feed";
import { cn } from "@/lib/utils";

export function NotificationRow({ item, date, compact, onOpen, onRead }: {
  item: Omit<BellItem, "type">;
  date: string;
  compact?: boolean;
  onOpen: () => void;
  onRead: () => void;
}) {
  const content = (
    <>
      <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", !item.readAt && "bg-primary")} aria-hidden />
      <span className="min-w-0 flex-1 wrap-anywhere">
        {!item.readAt && <span className="sr-only">Unread. </span>}
        {item.project && <span className="block truncate text-xs text-muted-foreground">{item.project}</span>}
        <span className={cn("block", item.readAt ? "font-normal" : "font-semibold")}>{item.title}</span>
        {item.body && <span className={cn("block font-normal text-muted-foreground", compact && "line-clamp-2 text-xs")}>{item.body}</span>}
      </span>
      <time dateTime={item.createdAt} className="shrink-0 text-xs font-normal text-muted-foreground">{date}</time>
    </>
  );
  const row = "flex h-auto min-h-11 min-w-0 flex-1 items-start justify-start gap-2 rounded-none px-3 py-3 text-left text-sm whitespace-normal";
  return (
    <div className={cn("flex items-center", !item.readAt && "bg-primary/5")}>
      {item.link ? (
        <Button variant="ghost" className={row} onClick={onOpen}>
          {content}
        </Button>
      ) : <div className={row}>{content}</div>}
      {!item.readAt && (
        <Button variant="ghost" size={compact ? "icon-sm" : "sm"} className="mr-1"
          aria-label={`Mark as read: ${item.title}`} title="Mark as read" onClick={onRead}>
          <Check aria-hidden />
          {!compact && <span className="hidden sm:inline">Mark as read</span>}
        </Button>
      )}
    </div>
  );
}
