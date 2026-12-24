"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { markAllNotificationsRead, markNotificationRead } from "@/lib/notifications/actions";
import type { BellItem } from "@/lib/notifications/client-feed";
import { useChatReadReceipts } from "@/lib/chat/read-client";
import { requestNotificationRefresh } from "@/lib/notifications/client-events";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { Button } from "@/components/ui/button";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { NotificationRow } from "./notification-row";

type Item = Omit<BellItem, "type">;

function markRead(items: Item[], id: string | null) {
  return items.map(item => !item.readAt && (id === null || item.id === id)
    ? { ...item, readAt: "now" } : item);
}

export function NotificationsList({ initial, currentUserId, limit = 50 }: {
  initial: Item[];
  currentUserId: string;
  limit?: number;
}) {
  const router = useRouter();
  const [view, setView] = useState<"recent" | "unread">("recent");
  const { notifications: acknowledged } = useChatReadReceipts(currentUserId);
  const source = useMemo(() => {
    if (!acknowledged.size) return initial;
    return initial.map(item => {
      const readAt = acknowledged.get(item.id);
      return item.readAt || !readAt ? item : { ...item, readAt };
    });
  }, [initial, acknowledged]);
  const { state: items, run } = useOptimisticAction({ state: source, update: markRead });
  const unread = items.filter(item => !item.readAt);
  const shown = (view === "unread" ? unread : items).slice(0, limit);

  function read(item: Item) {
    if (item.readAt) return;
    run(item.id, () => markNotificationRead(item.id), {
      onSuccess: requestNotificationRefresh,
      errorMessage: "Could not mark the notification as read.",
    });
  }

  return (
    <div className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Notifications</h1>
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl aria-label="Filter notifications" value={view} onValueChange={next => { if (next) setView(next); }}>
            <SegmentedControlItem value="recent" className="h-9 px-3 text-sm">Recent</SegmentedControlItem>
            <SegmentedControlItem value="unread" className="h-9 px-3 text-sm tabular-nums">Unread ({unread.length > limit ? `${limit}+` : unread.length})</SegmentedControlItem>
          </SegmentedControl>
          {unread.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => run(null, markAllNotificationsRead, {
              onSuccess: requestNotificationRefresh,
              errorMessage: "Could not mark notifications as read.",
            })}>
              Mark all read
            </Button>
          )}
        </div>
      )}
      {shown.length === 0 ? (
        <p role="status" className="rounded-lg border bg-card py-14 text-center text-sm text-muted-foreground">
          {view === "unread" ? "You’ve read all your notifications." : "You’re all caught up."}
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {shown.map(item => (
            <li key={item.id}>
              <NotificationRow item={item} date={new Date(item.createdAt).toLocaleDateString()}
                onRead={() => read(item)}
                onOpen={() => {
                  if (item.link) router.push(item.link);
                  read(item);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
