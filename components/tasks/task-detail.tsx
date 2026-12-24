"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

const TaskDetailDialogContent = dynamic(() => import("./task-detail-dialog"), {
  loading: () => <DialogTitle className="p-5">Loading task…</DialogTitle>,
});

type Props = ComponentProps<typeof TaskDetailDialogContent>;

// Keep focus and dismissal in one dialog while the editor code loads.
export function TaskDetailDialog({ task, ...props }: Omit<Props, "task"> & { task: Props["task"] | null }) {
  if (!task) return null;
  return (
    <Dialog key={task.id} open onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent className="grid min-w-0 max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-[min(56rem,calc(100vw-3rem))] xl:max-w-[60rem]">
        <TaskDetailDialogContent {...props} task={task} />
      </DialogContent>
    </Dialog>
  );
}
