"use client";

import { useSyncExternalStore } from "react";
import { markChannelRead } from "@/lib/chat/actions";
import { requestNotificationRefresh } from "@/lib/notifications/client-events";

const pendingReceipts = new Map<string, Promise<void>>();
type SavedRead = Awaited<ReturnType<typeof markChannelRead>>["channel"];
type ReadReceipts = {
  channels: ReadonlyMap<string, SavedRead>;
  notifications: ReadonlyMap<string, string>;
};
const emptyReceipts: ReadReceipts = { channels: new Map(), notifications: new Map() };
const receiptsByUser = new Map<string, ReadReceipts>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useChatReadReceipts(userId: string) {
  return useSyncExternalStore(
    subscribe,
    () => receiptsByUser.get(userId) ?? emptyReceipts,
    () => emptyReceipts,
  );
}

function withReadNotifications(saved: ReadReceipts["notifications"], ids: readonly string[], readAt: string) {
  return ids.length ? new Map([...saved, ...ids.map(id => [id, readAt] as const)]) : saved;
}

/**
 * Another read receipt, such as the assistant's, already marked these alerts
 * read on the server. The notifications list shows them read without a reload.
 */
export function acknowledgeNotifications(userId: string, ids: readonly string[], readAt: string) {
  const saved = receiptsByUser.get(userId) ?? emptyReceipts;
  const notifications = withReadNotifications(saved.notifications, ids, readAt);
  if (notifications === saved.notifications) return;
  receiptsByUser.set(userId, { ...saved, notifications });
  for (const listener of listeners) listener();
}

/** Cached route data can lag a receipt that has already saved in this tab. */
export function withSavedChannelRead<T extends { id: string; lastVisitedAt: string | null; unread: number }>(
  channel: T,
  reads: ReadReceipts["channels"],
): T {
  const read = reads.get(channel.id);
  if (!read || (channel.lastVisitedAt && channel.lastVisitedAt >= read.lastVisitedAt)) return channel;
  return { ...channel, unread: read.unread, lastVisitedAt: read.lastVisitedAt };
}

/** Badges clear after the read cursor saves; a failed receipt keeps them intact. */
export function syncChannelRead(channelId: string, lastMessageId: string | null, userId: string) {
  const key = JSON.stringify([userId, channelId, lastMessageId]);
  const pending = pendingReceipts.get(key);
  if (pending) return pending;
  const receipt = (async () => {
    try {
      const result = await markChannelRead(channelId, lastMessageId);
      if (result.userId !== userId) return;
      const saved = receiptsByUser.get(userId) ?? emptyReceipts;
      const previous = saved.channels.get(channelId);
      const next = result.channel;
      const newerChannel = !previous || next.lastVisitedAt > previous.lastVisitedAt ||
        (next.lastVisitedAt === previous.lastVisitedAt &&
          (next.lastMessageId ?? "") >= (previous.lastMessageId ?? ""));
      const channels = newerChannel ? new Map(saved.channels).set(channelId, next) : saved.channels;
      const notifications = withReadNotifications(saved.notifications, result.notificationIds, result.readAt);
      if (channels !== saved.channels || notifications !== saved.notifications) {
        receiptsByUser.set(userId, { channels, notifications });
        for (const listener of listeners) listener();
      }
      requestNotificationRefresh();
    } catch {
      // Background receipt: preserve unread state and reconcile on the next visit.
    }
  })();
  pendingReceipts.set(key, receipt);
  void receipt.finally(() => pendingReceipts.delete(key));
  return receipt;
}
