"use client";

import { useEffect, useRef } from "react";

import { markAssistantRead } from "@/lib/assistant/read-actions";
import { acknowledgeNotifications } from "@/lib/chat/read-client";
import { requestNotificationRefresh } from "@/lib/notifications/client-events";

/**
 * Mark the newest message on screen as read while the page is visible, then
 * refresh the menu badges and the bell, as chat read receipts do. A hidden tab
 * waits until the person returns. A failed save keeps the badge and the
 * morning-summary alert, and tries again on the next return.
 */
export function useAssistantReadReceipt(latestMessageId: string | null) {
  const saved = useRef("");
  useEffect(() => {
    if (!latestMessageId) return;
    const save = () => {
      // UUID v7 strings sort by time, so a smaller id was already covered.
      if (document.hidden || latestMessageId <= saved.current) return;
      saved.current = latestMessageId;
      markAssistantRead(latestMessageId).then(
        (receipt) => {
          acknowledgeNotifications(receipt.userId, receipt.notificationIds, receipt.readAt);
          requestNotificationRefresh();
        },
        () => {
          if (saved.current === latestMessageId) saved.current = "";
        }
      );
    };
    save();
    document.addEventListener("visibilitychange", save);
    return () => document.removeEventListener("visibilitychange", save);
  }, [latestMessageId]);
}
