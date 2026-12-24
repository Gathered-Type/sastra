"use client";

import { useEffect, useRef, useState } from "react";
import { Paperclip } from "lucide-react";
import { toast } from "sonner";

import { revealMessage } from "@/components/chat/message-pins";
import { MessageText } from "@/components/chat/message-text";
import { FileLink } from "@/components/files/file-link";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { OlderMessageContext } from "@/lib/chat/queries";
import type { MentionTarget } from "@/lib/mentions/roster";

export type LinkedMessageTarget = { id: string; older: OlderMessageContext | null };

/**
 * Opens the message a link points at: in the thread when it is loaded there,
 * otherwise in a dialog with the messages around it.
 */
export function LinkedMessage({ target, channelName, members, currentUserId, timeZone }: {
  target: LinkedMessageTarget | null;
  channelName: string;
  members: MentionTarget[];
  currentUserId: string;
  timeZone: string;
}) {
  const [handled, setHandled] = useState<LinkedMessageTarget | null>(null);
  const [openFor, setOpenFor] = useState<LinkedMessageTarget | null>(null);
  const linked = useRef<HTMLLIElement>(null);
  if (target !== handled) {
    setHandled(target);
    if (target?.older) setOpenFor(target);
  }

  useEffect(() => {
    if (!target) return;
    // The link has done its job. Without it, a reload stays at the newest
    // messages and the same search result can be opened again.
    const url = new URL(window.location.href);
    url.searchParams.delete("message");
    window.history.replaceState(null, "", url);
    if (target.older) return;
    // The thread first settles on its newest message.
    const timer = window.setTimeout(() => {
      if (!revealMessage(target.id)) toast.info("This message was deleted.");
    }, 100);
    return () => window.clearTimeout(timer);
  }, [target]);

  const context = openFor?.older;
  return (
    <Dialog open={openFor !== null} onOpenChange={(open) => { if (!open) setOpenFor(null); }}>
      <DialogContent className="sm:max-w-lg" initialFocus={linked}>
        <DialogHeader>
          <DialogTitle>Older message in {channelName}</DialogTitle>
          <DialogDescription>The message you opened is marked, with the messages around it.</DialogDescription>
        </DialogHeader>
        <ol className="space-y-1">
          {context?.messages.map((message) => {
            const isLinked = message.id === context.id;
            return (
              <li
                key={message.id}
                ref={isLinked ? linked : undefined}
                tabIndex={isLinked ? -1 : undefined}
                aria-current={isLinked || undefined}
                className="scroll-my-8 rounded-lg px-3 py-2 outline-none aria-current:bg-primary/10"
              >
                <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{message.authorName ?? "Teammate"}</span>
                  <time dateTime={message.createdAt}>
                    {new Date(message.createdAt).toLocaleString("en", { timeZone, dateStyle: "medium", timeStyle: "short" })}
                  </time>
                </p>
                {message.content ? (
                  <div className="mt-0.5 text-sm whitespace-pre-wrap wrap-anywhere">
                    <MessageText text={message.content} members={members} currentUserId={currentUserId} />
                  </div>
                ) : null}
                {message.attachments.map((file) => (
                  <FileLink
                    key={file.id}
                    href={`/api/files/${file.id}/download`}
                    className="mt-1 flex min-h-8 items-center gap-1.5 text-xs font-medium text-primary underline-offset-4 hover:underline pointer-coarse:min-h-11"
                  >
                    <Paperclip aria-hidden className="size-3.5 shrink-0" />
                    <span className="min-w-0 wrap-anywhere">{file.name}</span>
                  </FileLink>
                ))}
              </li>
            );
          })}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
