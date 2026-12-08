"use client";

import { useProjectManagement } from "@/components/projects/project-management-provider";

import { showTaskCompleted } from "@/lib/tasks/completion-feedback";
import { SectionDisclosure } from "@/components/section-disclosure";
import { confirmDialog } from "@/lib/dialog-requests";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  ChevronDown,
  CheckCircle2,
  ExternalLink,
  FileText,
  Folder,
  Loader2,
  MessageSquare,
  MailCheck,
  Paperclip,
  Repeat2,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  Undo2,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";

import type { TaskComment, TaskRow } from "@/lib/tasks/queries";
import type { Attachment } from "@/lib/files/queries";
import { FileAttachments } from "@/components/files/file-attachments";
import { listTaskAttachments } from "@/lib/tasks/file-actions";
import {
  deleteTask,
  moveTaskToProject,
  updateTaskFields,
  updateTaskStatus,
  setTaskNextUp,
} from "@/lib/tasks/actions";
import {
  addTaskComment,
  deleteTaskComment,
  listTaskComments,
} from "@/lib/tasks/comment-actions";
import {
  clearTaskDriveFolder,
  getTaskDriveTarget,
  listTaskDriveFiles,
  removeTaskDriveFile,
  setTaskDriveFolder,
  type TaskDriveFile,
  type TaskDriveTarget,
} from "@/lib/tasks/drive-actions";
import {
  DriveAttachButton,
  DriveFolderPickerButton,
  DriveUploadButton,
} from "@/components/tasks/drive-picker";
import { offerToLearnTerms } from "@/components/tasks/learn-terms";
import { TaskTimeSection } from "@/components/tasks/task-time-section";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MentionInput } from "@/components/mentions/mention-input";
import { MentionText } from "@/components/mentions/mention-text";
import { TASK_STATUS, TASK_STATUS_ORDER } from "@/components/badges";
import { ApprovalDecisionControls } from "@/components/budget/approval-decision-controls";
import { updateBudgetApprovalTaskDueDate } from "@/lib/budget/approval-actions";
import { cn } from "@/lib/utils";
import { requestNotificationRefresh } from "@/lib/notifications/client-events";
import { undoAutoCreatedEmailTask } from "@/lib/email/task-suggestion-actions";
import { isSourceControlledTask, taskSourceLink } from "@/lib/tasks/task-source";
import { usePropState } from "@/hooks/use-prop-state";

type Option = { id: string; name: string };
type Priority = "low" | "medium" | "high" | "urgent";

const selectClass =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";
const panelClass =
  "min-w-0 rounded-lg border bg-card/70 p-4 shadow-xs dark:bg-card/50";
const FOLDER_MIME = "application/vnd.google-apps.folder";

function saveErrorMessage(error: unknown) {
  if (!(error instanceof Error) || !error.message.trim()) {
    return "Couldn't save the task. Check your internet and try again.";
  }
  if (/failed to fetch|networkerror|load failed/i.test(error.message)) {
    return "Couldn't save the task. Check your internet and try again.";
  }
  return error.message;
}

type TaskDetailDialogProps = {
  task: TaskRow | null;
  assignees: Option[];
  projects?: Option[];
  currentUserId: string;
  canManage: boolean;
  onClose: () => void;
  onOptimisticUpdate?: (fields: Partial<TaskRow>) => (() => void) | undefined;
  onOptimisticDelete?: () => (() => void) | undefined;
};

/** Full task editor: fields, reassignment, status, and comments. */
export function TaskDetailDialog(props: TaskDetailDialogProps) {
  if (!props.task) return null;
  return (
    <TaskDetailDialogContent key={props.task.id} {...props} task={props.task} />
  );
}

function TaskDetailDialogContent({
  task,
  assignees,
  projects = [],
  currentUserId,
  canManage: providedCanManage,
  onClose,
  onOptimisticUpdate,
  onOptimisticDelete,
}: TaskDetailDialogProps & { task: TaskRow }) {
  const { canManageProject, canManageWorkspace } = useProjectManagement(task.projectId, providedCanManage);
  const canManage = isSourceControlledTask(task) && !task.lectioManaged ? canManageWorkspace : canManageProject;
  const canEditTask = canManage || task.assignedTo === currentUserId || (!task.assignedTo && task.createdBy === currentUserId);
  const router = useRouter();
  const pathname = usePathname();
  const [saving, startSave] = useTransition();
  const [completionRequested, setCompletionRequested] = useState(false);
  const [comments, setComments] = useState<TaskComment[] | null>(null);
  const [loadingComments, setLoadingComments] = useState(true);
  const [newComment, setNewComment] = useState("");
  const [commentBusy, startComment] = useTransition();
  const [attachments, setAttachments] = useState<Attachment[] | null>(null);
  const [attachmentError, setAttachmentError] = useState(false);
  const [driveFiles, setDriveFiles] = useState<TaskDriveFile[] | null>(null);
  const [driveTarget, setDriveTarget] = useState<TaskDriveTarget | null>(null);
  const [driveBusy, startDrive] = useTransition();

  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [dueDate, setDueDate] = useState(task.dueDate ?? "");
  const [priority, setPriority] = useState<Priority>(task.priority as Priority);
  const [status, setStatus] = useState(task.status);
  const [assignedTo, setAssignedTo] = useState(task.assignedTo ?? "");
  const [projectId, setProjectId] = useState(task.projectId ?? "");
  const [isMilestone, setIsMilestone] = useState(task.isMilestone);
  const [isNextUp, setIsNextUp] = usePropState(task.isNextUp);
  const queueInFlight = useRef(false);
  const [queuePending, setQueuePending] = useState(false);

  function toggleNextUp() {
    if (queueInFlight.current || !canManage) return;
    queueInFlight.current = true;
    setQueuePending(true);
    const previous = isNextUp;
    const next = !previous;
    setIsNextUp(next);
    const rollback = onOptimisticUpdate?.({ isNextUp: next, rank: Number.MAX_SAFE_INTEGER });
    void (async () => {
      try {
        const result = await setTaskNextUp(task.id, next);
        onOptimisticUpdate?.({ isNextUp: result.isNextUp, rank: result.rank });
        router.refresh();
      } catch (error) {
        setIsNextUp(previous);
        rollback?.();
        toast.error(saveErrorMessage(error));
        router.refresh();
      } finally {
        queueInFlight.current = false;
        setQueuePending(false);
      }
    })();
  }

  useEffect(() => {
    listTaskComments(task.id)
      .then(setComments)
      .catch(() => setComments([]))
      .finally(() => setLoadingComments(false));
    listTaskAttachments(task.id)
      .then(setAttachments)
      .catch(() => setAttachmentError(true));
    listTaskDriveFiles(task.id)
      .then(setDriveFiles)
      .catch(() => setDriveFiles([]));
    getTaskDriveTarget(task.id)
      .then(setDriveTarget)
      .catch(() => setDriveTarget({ taskFolder: null, projectFolder: null }));
  }, [task.id]);

  const t = task;
  const isApprovalTask = Boolean(t.approvalAssignmentId);
  const isSharedInvoiceTask = Boolean(t.mouInvoiceSharedGroupId);
  const isControlledTask = isSourceControlledTask(t);
  const projectSlug = "projectSlug" in t && typeof t.projectSlug === "string"
    ? t.projectSlug
    : pathname.match(/^\/projects\/([^/]+)/)?.[1] ?? null;
  const sourceLink = taskSourceLink(t, projectSlug);

  function save(statusOverride?: string) {
    if (queueInFlight.current || !canEditTask) return;
    if (isApprovalTask) {
      if (!canManage) return;
      if (dueDate === (t.dueDate ?? "")) {
        onClose();
        return;
      }
      const rollback = onOptimisticUpdate?.({ dueDate });
      startSave(async () => {
        try {
          const result = await updateBudgetApprovalTaskDueDate(t.id, dueDate);
          if (result.error) {
            throw new Error(result.error);
          }
          toast.success("Approval due date updated");
          requestNotificationRefresh();
          router.refresh();
          onClose();
        } catch (error) {
          rollback?.();
          toast.error(saveErrorMessage(error));
        }
      });
      return;
    }

    const nextStatus = statusOverride ?? status;
    if (statusOverride) {
      setCompletionRequested(true);
      setStatus(statusOverride);
    }
    const nextTitle = title.trim() || t.title;
    const nextDescription = description.trim() ? description.trim() : null;
    const nextDueDate = dueDate || null;
    const rollback = onOptimisticUpdate?.({
      title: nextTitle,
      description: nextDescription,
      dueDate: nextDueDate,
      priority,
      isMilestone,
      status: nextStatus,
      isNextUp: nextStatus === "done" || (assignedTo || null) !== t.assignedTo ? false : isNextUp,
      assignedTo: assignedTo || null,
      assigneeName: assignees.find((item) => item.id === assignedTo)?.name ?? null,
      projectId: projectId || null,
    });

    startSave(async () => {
      try {
        const fieldUpdates: Parameters<typeof updateTaskFields>[1] = {};
        if (nextTitle !== t.title) fieldUpdates.title = nextTitle;
        if (nextDescription !== (t.description ?? null)) {
          fieldUpdates.description = nextDescription;
        }
        if (nextDueDate !== (t.dueDate ?? null)) fieldUpdates.dueDate = nextDueDate;
        if (priority !== t.priority) fieldUpdates.priority = priority;
        if (isMilestone !== t.isMilestone) fieldUpdates.isMilestone = isMilestone;
        if ((assignedTo || null) !== (t.assignedTo ?? null)) {
          fieldUpdates.assignedTo = assignedTo || null;
        }
        if (Object.keys(fieldUpdates).length > 0) {
          await updateTaskFields(t.id, fieldUpdates);
        }
        const statusResult = nextStatus !== t.status ? await updateTaskStatus(t.id, nextStatus) : null;
        if ((projectId || null) !== (t.projectId ?? null)) {
          const res = await moveTaskToProject(t.id, {
            projectId: projectId || null,
          });
          if (res?.error) {
            throw new Error(res.error);
          }
        }
        if (nextTitle !== t.title) offerToLearnTerms(t.title, nextTitle);
        if (nextStatus === "done" && statusResult) showTaskCompleted(statusResult, href => router.push(href));
        else toast.success("Task updated");
        requestNotificationRefresh();
        router.refresh();
        onClose();
      } catch (error) {
        if (statusOverride) {
          setCompletionRequested(false);
          setStatus(status);
        }
        rollback?.();
        toast.error(saveErrorMessage(error));
      }
    });
  }

  async function removeTask() {
    if (!(await confirmDialog(`Delete task "${t.title}"? This cannot be undone.`))) return;
    startSave(async () => {
      const rollback = onOptimisticDelete?.();
      onClose();
      try {
        await deleteTask(t.id);
        router.refresh();
      } catch {
        rollback?.();
        toast.error("Couldn't delete task");
      }
    });
  }

  async function undoAutomaticTask() {
    if (!t.sourceEmailSuggestionId) return;
    if (!(await confirmDialog(`Undo the automatically created task "${t.title}"?`))) return;
    const rollback = onOptimisticDelete?.();
    onClose();
    startSave(async () => {
      try {
        const result = await undoAutoCreatedEmailTask(t.sourceEmailSuggestionId!);
        if (result.error) throw new Error(result.error);
        toast.success("Automatic task undone");
        router.refresh();
      } catch (error) {
        rollback?.();
        toast.error(saveErrorMessage(error));
      }
    });
  }

  function postComment() {
    const text = newComment.trim();
    if (!text) return;
    const temporaryId = `pending-${crypto.randomUUID()}`;
    const optimisticComment: TaskComment = {
      id: temporaryId,
      content: text,
      createdAt: new Date(),
      updatedAt: new Date(),
      userId: currentUserId,
      authorName: "You",
      authorImage: null,
    };
    setComments((current) => [...(current ?? []), optimisticComment]);
    setNewComment("");
    startComment(async () => {
      try {
        const created = await addTaskComment(t.id, text);
        setComments((current) =>
          current?.map((comment) =>
            comment.id === temporaryId ? created : comment
          ) ?? [created]
        );
        router.refresh();
      } catch {
        setComments((current) => current?.filter((comment) => comment.id !== temporaryId) ?? []);
        setNewComment(text);
        toast.error("Couldn't post comment");
      }
    });
  }

  const removeComment = useCallback(async (id: string) => {
    if (!(await confirmDialog("Delete this comment? This cannot be undone."))) return;
    const previous = comments;
    setComments((current) => current?.filter((comment) => comment.id !== id) ?? current);
    startComment(async () => {
      try {
        await deleteTaskComment(id);
        router.refresh();
      } catch {
        setComments(previous);
        toast.error("Couldn't delete comment");
      }
    });
  }, [comments, startComment, router]);

  // Editing a task or drafting a comment should not re-render stored comments.
  const commentRows = useMemo(() => (
    comments?.map((c) => (
      <li
        key={c.id}
        className={cn(
          "rounded-lg border bg-background/70 px-3 py-2 text-sm",
          c.id.startsWith("pending-") && "optimistic-item-in"
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">
            {c.authorName ?? "Someone"}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">
              {formatDistanceToNow(new Date(c.createdAt), {
                addSuffix: true,
              })}
            </span>
            {c.userId === currentUserId || canManage ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Delete comment"
                disabled={commentBusy}
                onClick={() => removeComment(c.id)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>
        <p className="mt-1 whitespace-pre-wrap text-pretty">
          <MentionText
            text={c.content}
            members={assignees}
            currentUserId={currentUserId}
          />
        </p>
      </li>
    ))
  ), [comments, currentUserId, canManage, commentBusy, removeComment, assignees]);

  async function refetchAttachments() {
    setAttachmentError(false);
    try {
      setAttachments(await listTaskAttachments(t.id));
    } catch (error) {
      setAttachmentError(true);
      throw error;
    }
  }

  function refetchDrive() {
    listTaskDriveFiles(t.id)
      .then(setDriveFiles)
      .catch(() => {});
  }

  function refetchTarget() {
    getTaskDriveTarget(t.id)
      .then(setDriveTarget)
      .catch(() => {});
  }

  function setWorkingFolder(folder: {
    folderId: string;
    name: string;
    url: string;
  }) {
    const previous = driveTarget;
    setDriveTarget((current) => ({
      taskFolder: { id: folder.folderId, name: folder.name, url: folder.url },
      projectFolder: current?.projectFolder ?? null,
    }));
    startDrive(async () => {
      try {
        await setTaskDriveFolder(t.id, folder);
        refetchTarget();
        router.refresh();
        toast.success("Task folder set");
      } catch {
        setDriveTarget(previous);
        toast.error("Couldn't set the folder");
      }
    });
  }

  function clearWorkingFolder() {
    const previous = driveTarget;
    setDriveTarget((current) => ({
      taskFolder: null,
      projectFolder: current?.projectFolder ?? null,
    }));
    startDrive(async () => {
      try {
        await clearTaskDriveFolder(t.id);
        refetchTarget();
        router.refresh();
      } catch {
        setDriveTarget(previous);
        toast.error("Couldn't clear the folder");
      }
    });
  }

  async function removeDrive(id: string) {
    const file = driveFiles?.find((item) => item.id === id);
    if (!(await confirmDialog(`Remove ${file?.name ?? "this Drive attachment"}?`))) return;
    const previous = driveFiles;
    setDriveFiles((current) => current?.filter((item) => item.id !== id) ?? current);
    startDrive(async () => {
      try {
        await removeTaskDriveFile(id);
        router.refresh();
      } catch {
        setDriveFiles(previous);
        toast.error("Couldn't remove the file");
      }
    });
  }

  return (
    <Dialog
      open={!!task}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="grid min-w-0 max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-[min(56rem,calc(100vw-3rem))] xl:max-w-[60rem]">
        <DialogHeader className="border-b bg-muted/30 px-5 py-4 sm:px-6">
          <DialogTitle>{isApprovalTask ? t.approvalQuotationId ? "Review proposal" : "Review budget" : "Task details"}</DialogTitle>
          {t.sourceRecurringTaskId ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Repeat2 className="size-3.5 text-info" />
              Recurring occurrence. Changes here affect only this occurrence;
              edit the recurring schedule on the Tasks page to correct future
              tasks.
            </p>
          ) : null}
          {isControlledTask && !isApprovalTask ? (
            <p className="text-xs text-muted-foreground">
              This task follows its linked record. {sourceLink ? <Link href={sourceLink.href} className="font-medium text-primary hover:underline">{sourceLink.label}</Link> : null}
            </p>
          ) : null}
        </DialogHeader>

        <div className="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto px-5 py-5 sm:px-6">
          <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="grid min-w-0 content-start gap-5">
              {t.approvalAssignmentId && t.approvalRequestStatus ? (
                <section className="rounded-lg border border-primary/25 bg-primary/5 p-4 shadow-xs">
                  <div className="mb-3 flex items-start gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <ShieldCheck className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="break-words text-sm font-semibold">{t.title}</h3>
                      <p className="text-xs text-muted-foreground">
                        Check the quotation’s partner, costs, and currency before deciding.
                        Approving does not send the email.
                      </p>
                    </div>
                  </div>
                  {t.approvalProjectSlug ? (
                    <a
                      href={`/projects/${t.approvalProjectSlug}/budget${t.approvalPrintRunId ? `?run=${t.approvalPrintRunId}` : ""}#${t.approvalQuotationId ? `proposal-${t.approvalQuotationId}` : "budget-approval"}`}
                      className="mb-3 inline-flex text-sm font-medium text-primary hover:underline"
                    >
                      {t.approvalQuotationId ? "Review proposal and attachment" : "Review budget quotation"}
                    </a>
                  ) : null}
                  <ApprovalDecisionControls
                    key={t.approvalAssignmentId}
                    assignmentId={t.approvalAssignmentId}
                    decision={t.approvalDecision ?? "pending"}
                    requestStatus={t.approvalRequestStatus}
                    canRespond={t.assignedTo === currentUserId}
                    approvalKind={t.approvalQuotationId ? "proposal" : "budget"}
                    onComplete={onClose}
                  />
                </section>
              ) : null}
              {!isApprovalTask ? <section className={panelClass}>
                <div className="grid gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="d-title">Title</Label>
                    <Input
                      id="d-title"
                      value={title}
                      readOnly={!canEditTask || isApprovalTask || isSharedInvoiceTask}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="d-desc">Description</Label>
                    <Textarea
                      id="d-desc"
                      rows={7}
                      className="min-h-36 resize-y"
                      value={description}
                      readOnly={!canEditTask || isApprovalTask || isSharedInvoiceTask}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </div>
                </div>
              </section> : null}

              <section className={panelClass} aria-labelledby="task-attachments-heading">
                <div className="mb-3 flex items-center gap-2">
                  <Paperclip className="size-4 text-muted-foreground" />
                  <h3 id="task-attachments-heading" className="text-sm font-semibold">{isApprovalTask ? "Supporting files" : "Attachments"}</h3>
                </div>
                <p className="mb-3 text-sm text-muted-foreground">
                  {isApprovalTask
                    ? "Use the review link above for the quotation and its attachment. Supporting files for this review appear here."
                    : canEditTask
                    ? "Upload documents, spreadsheets, or images. Up to 50 MB per file."
                    : "Download task files or open linked documents in Google Drive."}
                </p>
                {attachmentError ? (
                  <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                    <span>Couldn&apos;t load attachments. Try again.</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => void refetchAttachments().catch(() => {})}>
                      Retry attachments
                    </Button>
                  </div>
                ) : null}
                {attachments === null ? (
                  !attachmentError ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" /> Loading attachments…
                  </p> : null
                ) : (
                  <FileAttachments
                    targetType="task"
                    targetId={t.id}
                    attachments={attachments}
                    canEdit={canEditTask}
                    emptyText={isApprovalTask ? "No supporting files added." : canEditTask ? "No uploaded files yet. Add the files needed for this task." : "No uploaded files yet."}
                    actionsPosition="top"
                    onUploadComplete={refetchAttachments}
                    additionalActions={<DriveAttachButton taskId={t.id} onChange={refetchDrive} />}
                  />
                )}
                {canEditTask ? <p className="mt-2 text-xs text-muted-foreground">
                  Uploads save to this task immediately. No Google account needed.
                </p> : null}
                {(driveFiles === null ? t.driveFileCount > 0 : driveFiles.length > 0) ? (
                  <div className="mt-4 border-t pt-3">
                    <h4 className="text-xs font-medium text-muted-foreground">Google Drive links</h4>
                    {driveFiles === null ? (
                      <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="size-4 animate-spin" /> Loading files…
                      </p>
                    ) : (
                      <ul className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
                        {driveFiles.map((file) => (
                          <li key={file.id} className="min-w-0">
                            <a
                              href={file.url}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="group flex min-h-11 w-full min-w-0 max-w-full items-center gap-3 overflow-hidden rounded-md bg-background px-3 py-2 ring-1 ring-inset ring-info/15 transition-colors hover:bg-info/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                            >
                              {file.iconUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={file.iconUrl}
                                  alt=""
                                  className="size-5 shrink-0"
                                />
                              ) : file.mimeType === FOLDER_MIME ? (
                                <Folder className="size-5 shrink-0 text-info" />
                              ) : (
                                <FileText className="size-5 shrink-0 text-info" />
                              )}
                              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                                {file.name}
                              </span>
                              <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                                Open in Drive
                              </span>
                              <ExternalLink className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </section>

              <section className={panelClass}>
                <div className="mb-3 flex items-center gap-2">
                  <MessageSquare className="size-4 text-muted-foreground" />
                  <h3 className="text-sm font-semibold">Comments</h3>
                </div>
                <div className="grid gap-3">
                  {loadingComments ? (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" /> Loading…
                    </p>
                  ) : comments && comments.length > 0 ? (
                    <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
                      {commentRows}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No comments yet.
                    </p>
                  )}
                  <div className="flex items-end gap-2">
                    <MentionInput
                      value={newComment}
                      onChange={setNewComment}
                      scope={{ projectId: t.projectId }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                          e.preventDefault();
                          postComment();
                        }
                      }}
                      placeholder="Write a comment… (@ to mention, ⌘/Ctrl+Enter to post)"
                      rows={1}
                      containerClassName="flex-1"
                      className="min-h-10 max-h-32 w-full resize-none"
                    />
                    <Button
                      size="icon"
                      aria-label="Post comment"
                      disabled={commentBusy || !newComment.trim()}
                      onClick={postComment}
                    >
                      {commentBusy ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Send className="size-4" />
                      )}
                    </Button>
                  </div>
                </div>
              </section>
            </div>

            <aside className="grid min-w-0 content-start gap-4">
              {t.sourceEmailSuggestionId ? (
                <section className="rounded-lg border border-primary/25 bg-primary/[0.045] p-4 shadow-xs">
                  <div className="flex items-start gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
                      <MailCheck className="size-4" />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-sm font-semibold">Created from a forwarded email</h3>
                      <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">
                        {t.sourceEmailSubject || "Forwarded email"}
                        {t.sourceEmailSender ? ` · ${t.sourceEmailSender}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {t.sourceEmailUrl ? (
                      <a
                        href={t.sourceEmailUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-md border bg-background px-3 text-sm font-medium text-primary hover:bg-muted"
                      >
                        {t.sourceEmailUrlLabel || "Open email link"}
                        <ExternalLink className="size-3.5" />
                      </a>
                    ) : null}
                    {canManageWorkspace && t.sourceEmailThreadId ? (
                      <a
                        href={`/correspondence/${t.sourceEmailThreadId}`}
                        className="inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium hover:bg-muted"
                      >
                        View correspondence
                      </a>
                    ) : null}
                  </div>
                  {t.sourceEmailMode === "explicit_auto" ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="mt-2 text-muted-foreground"
                      disabled={saving}
                      onClick={undoAutomaticTask}
                    >
                      <Undo2 className="size-4" /> Undo automatic task
                    </Button>
                  ) : null}
                </section>
              ) : null}

              <section className={panelClass}>
                <div className="mb-3 flex items-center gap-2">
                  <SlidersHorizontal className="size-4 text-muted-foreground" />
                  <h3 className="text-sm font-semibold">Status & ownership</h3>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  {projects.length > 0 ? (
                    <div className="grid gap-2 sm:col-span-2 lg:col-span-1 xl:col-span-2">
                      <Label htmlFor="d-project">Project</Label>
                      <select
                        id="d-project"
                        className={selectClass}
                        value={projectId}
                        disabled={!canEditTask || isControlledTask}
                        onChange={(e) => setProjectId(e.target.value)}
                      >
                        <option value="">None — general task</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  <div className="grid gap-2">
                    <Label htmlFor="d-status">Status</Label>
                    <select
                      id="d-status"
                      className={selectClass}
                      value={status}
                      disabled={!canEditTask || isControlledTask}
                      onChange={(e) => setStatus(e.target.value)}
                    >
                      {TASK_STATUS_ORDER.map((s) => (
                        <option key={s} value={s}>
                          {TASK_STATUS[s].label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="d-assignee">Assignee</Label>
                    <select
                      id="d-assignee"
                      className={selectClass}
                      value={assignedTo}
                      disabled={t.lectioManaged || isApprovalTask || isSharedInvoiceTask || !canManage}
                      onChange={(e) => setAssignedTo(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {assignees.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="d-due">Due date</Label>
                    <Input
                      id="d-due"
                      type="date"
                      value={dueDate}
                      disabled={!canEditTask || (isApprovalTask && !canManage)}
                      required={isApprovalTask && canManage}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                </div>

                {canManage && t.status !== "done" ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2">
                    <div>
                      <p className="text-sm font-medium">{isNextUp ? "In Next up" : "Standard queue"}</p>
                      <p className="text-xs text-muted-foreground">{assignedTo !== (t.assignedTo ?? "") ? "Save the new assignee before changing placement." : "Shared manager order, independent of the due date."}</p>
                    </div>
                    <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={queuePending || !t.assignedTo || assignedTo !== (t.assignedTo ?? "")} onClick={toggleNextUp}>
                      {queuePending ? "Saving…" : isNextUp ? "Remove from Next up" : "Add to Next up"}
                    </Button>
                  </div>
                ) : null}
                <SectionDisclosure title="Task details" description="Priority and milestone">
                  <div className="grid gap-2">
                    <Label htmlFor="d-priority">Priority</Label>
                    <select
                      id="d-priority"
                      className={selectClass}
                      value={priority}
                      disabled={!canEditTask || isApprovalTask || isSharedInvoiceTask}
                      onChange={(e) => setPriority(e.target.value as Priority)}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                <label className="mt-3 flex min-h-10 items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm pointer-coarse:min-h-11">
                  <Checkbox
                    checked={isMilestone}
                    disabled={!canEditTask || isApprovalTask || isSharedInvoiceTask}
                    onCheckedChange={setIsMilestone}
                  />
                  Mark as milestone
                </label>
                </SectionDisclosure>
              </section>

              <SectionDisclosure title="Time tracking" description="Estimate and tracked time">
              {!isApprovalTask ? (
            <TaskTimeSection
              taskId={t.id}
              taskTitle={t.title}
              estimateHours={t.estimateHours}
                  currentUserId={currentUserId}
                  className={panelClass}
                />
              ) : null}

              </SectionDisclosure>
              {canEditTask ? <SectionDisclosure title="Google Drive options" description="Upload to Drive, folders, and linked files">
                <div className="mb-3 flex items-center gap-2">
                  <Paperclip className="size-4 text-muted-foreground" />
                  <h3 className="sr-only">Google Drive options</h3>
                </div>
                <div className="grid gap-3">
                  {/* Working folder: default upload destination for this task. */}
                  <div className="grid gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      Working folder
                    </span>
                    {driveTarget?.taskFolder ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={driveTarget.taskFolder.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden text-sm hover:underline"
                        >
                          <Folder className="size-4 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 truncate">
                            {driveTarget.taskFolder.name}
                          </span>
                          <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
                        </a>
                        <DriveFolderPickerButton
                          label="Change"
                          quiet
                          startInFolderId={
                            driveTarget.projectFolder?.id ??
                            driveTarget.taskFolder.id
                          }
                          onPicked={setWorkingFolder}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={driveBusy}
                          onClick={clearWorkingFolder}
                        >
                          Clear
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm text-muted-foreground">
                          {driveTarget?.projectFolder
                            ? `Uses the project folder (${driveTarget.projectFolder.name})`
                            : "Not set"}
                        </span>
                        <DriveFolderPickerButton
                          label="Set folder"
                          quiet
                          startInFolderId={driveTarget?.projectFolder?.id}
                          onPicked={setWorkingFolder}
                        />
                      </div>
                    )}
                  </div>

                  <p className="text-sm text-muted-foreground">
                    {driveFiles === null
                      ? "Checking linked files…"
                      : driveFiles.length > 0
                        ? `${driveFiles.length} file${
                            driveFiles.length === 1 ? "" : "s"
                          } linked to this task.`
                        : "No files linked yet."}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <DriveUploadButton
                      taskId={t.id}
                      quiet
                      defaultFolderId={
                        driveTarget?.taskFolder?.id ??
                        driveTarget?.projectFolder?.id ??
                        null
                      }
                      defaultFolderName={
                        driveTarget?.taskFolder?.name ??
                        driveTarget?.projectFolder?.name ??
                        null
                      }
                      projectFolderId={driveTarget?.projectFolder?.id ?? null}
                      onChange={refetchDrive}
                    />
                  </div>
                  {driveFiles && driveFiles.length > 0 ? (
                    <details className="group min-w-0 max-w-full overflow-hidden rounded-md border bg-muted/20">
                      <summary className="flex min-h-10 min-w-0 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                        Manage linked files
                        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
                      </summary>
                      <ul className="min-w-0 max-w-full space-y-1 overflow-hidden border-t p-2">
                        {driveFiles.map((file) => (
                          <li
                            key={file.id}
                            className="flex w-full min-w-0 max-w-full items-center gap-2 overflow-hidden rounded-md px-2 py-1.5 hover:bg-muted/50"
                          >
                            <FileText className="size-4 shrink-0 text-muted-foreground" />
                            <span className="block min-w-0 flex-1 truncate text-sm">
                              {file.name}
                            </span>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              className="shrink-0"
                              aria-label={`Remove ${file.name} from this task`}
                              title="Remove from task"
                              disabled={driveBusy}
                              onClick={() => removeDrive(file.id)}
                            >
                              <X className="size-4" />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
              </SectionDisclosure> : null}
            </aside>
          </div>
        </div>

        <DialogFooter className="mx-0 mb-0 flex-col rounded-none border-t bg-muted/30 px-5 py-4 sm:flex-row sm:px-6">
          {!canEditTask ? <Button onClick={onClose}>Close</Button> : !isApprovalTask ? (
            <>
              {!isControlledTask ? (
                <Button variant="destructive" onClick={removeTask} disabled={saving} className="sm:mr-auto">
                  <Trash2 className="size-4" /> Delete task
                </Button>
              ) : null}
              <Button variant="outline" onClick={onClose} disabled={saving}>
                Cancel
              </Button>
              <Button
                variant={status === "done" && !completionRequested ? "default" : "outline"}
                onClick={() => save()}
                disabled={saving || queuePending}
              >
                {saving ? "Saving…" : "Save changes"}
              </Button>
              {!isControlledTask && (status !== "done" || completionRequested) ? (
                <Button onClick={() => save("done")} disabled={saving || queuePending}>
                  <CheckCircle2 className="size-4" />
                  {completionRequested ? "Marking done…" : "Mark task done"}
                </Button>
              ) : null}
            </>
          ) : canManage && dueDate !== (t.dueDate ?? "") ? (
            <>
              <Button variant="outline" onClick={onClose} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={() => save()} disabled={saving || !dueDate}>
                {saving ? "Saving…" : "Save due date"}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={onClose}>Close</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
