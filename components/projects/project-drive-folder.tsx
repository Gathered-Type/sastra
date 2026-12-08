"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Folder, Loader2 } from "lucide-react";
import { toast } from "sonner";

import {
  clearProjectDriveFolder,
  startProjectDriveFolderPicker,
} from "@/lib/projects/drive-actions";
import { Button } from "@/components/ui/button";
import { usePropState } from "@/hooks/use-prop-state";

type FolderRef = { id: string; name: string; url: string };

export function ProjectDriveFolder({
  projectId,
  folder,
  isManager,
  pickerConfigured,
  pickerResult,
}: {
  projectId: string;
  folder: FolderRef | null;
  isManager: boolean;
  pickerConfigured: boolean;
  pickerResult?: "linked" | "canceled" | "failed";
}) {
  const router = useRouter();
  const [clearing, startClear] = useTransition();
  const [visibleFolder, setVisibleFolder] = usePropState(folder);
  const opening = useRef(false);
  const [pickerPending, setPickerPending] = useState(false);
  const [openError, setOpenError] = useState(false);

  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      opening.current = false;
      setPickerPending(false);
    }
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  async function openPicker() {
    if (opening.current) return;
    opening.current = true;
    setOpenError(false);
    setPickerPending(true);
    try {
      const url = await startProjectDriveFolderPicker(projectId);
      window.location.assign(url);
    } catch {
      opening.current = false;
      setPickerPending(false);
      setOpenError(true);
    }
  }

  function clearFolder() {
    const previous = visibleFolder;
    setVisibleFolder(null);
    startClear(async () => {
      try {
        await clearProjectDriveFolder(projectId);
        toast.success("Drive folder removed");
        router.refresh();
      } catch {
        setVisibleFolder(previous);
        toast.error("Couldn't remove the folder. Try again.");
      }
    });
  }

  return (
    <div className="space-y-3">
      {visibleFolder ? (
        <a
          href={visibleFolder.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 max-w-full items-center gap-2 text-sm hover:underline"
        >
          <Folder aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{visibleFolder.name}</span>
          <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </a>
      ) : (
        <p className="text-sm text-muted-foreground">
          {isManager ? "Link a Google Drive folder so the team can open it from the project." : "No Drive folder linked."}
        </p>
      )}
      {isManager ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {pickerConfigured ? (
              <Button type="button" variant="outline" size="sm" disabled={pickerPending || clearing} aria-busy={pickerPending} onClick={openPicker}>
                {pickerPending ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : <Folder aria-hidden className="size-4" />}
                {pickerPending ? "Opening Google Drive…" : visibleFolder ? "Change Drive folder" : "Link Drive folder"}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Google Drive is not set up for this workspace.</p>
            )}
            {visibleFolder ? (
              <Button type="button" variant="ghost" size="sm" disabled={pickerPending || clearing} onClick={clearFolder}>
                Clear
              </Button>
            ) : null}
          </div>
          {openError || (!pickerPending && pickerResult === "failed") ? (
            <p role="alert" className="text-sm text-destructive">
              Couldn't link the folder. Try again and choose the Google account with access.
            </p>
          ) : null}
          {!pickerPending && !openError && pickerResult === "canceled" ? (
            <p role="status" className="text-sm text-muted-foreground">Folder selection canceled.</p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
