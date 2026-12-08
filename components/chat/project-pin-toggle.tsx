"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pin } from "lucide-react";
import { toast } from "sonner";

import { setProjectPinned } from "@/lib/chat/actions";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";

export function ProjectPinToggle({
  projectId,
  projectTitle,
  pinned,
  className,
  revealOnHover = false,
}: {
  projectId: string;
  projectTitle: string;
  pinned: boolean;
  className?: string;
  revealOnHover?: boolean;
}) {
  const router = useRouter();
  const [optimisticPinned, setOptimisticPinned] = useState(pinned);
  const [pending, startTransition] = useTransition();

  return (
    <Toggle
      variant="ghost"
      size="icon"
      disabled={pending}
      pressed={optimisticPinned}
      data-hover-action={revealOnHover ? "" : undefined}
      aria-label={
        optimisticPinned ? `Unpin ${projectTitle}` : `Pin ${projectTitle}`
      }
      title={optimisticPinned ? "Unpin project" : "Pin project"}
      className={cn(
        "size-8 shrink-0 text-muted-foreground transition-colors hover:bg-background hover:text-foreground",
        optimisticPinned && "text-primary",
        className
      )}
      onClick={(event) => event.stopPropagation()}
      onPressedChange={(nextPinned, details) => {
        details.event?.preventDefault();
        setOptimisticPinned(nextPinned);
        startTransition(async () => {
          try {
            await setProjectPinned({ projectId, pinned: nextPinned });
            router.refresh();
          } catch (error) {
            setOptimisticPinned(optimisticPinned);
            toast.error((error as Error).message || "Could not update pin.");
          }
        });
      }}
    >
      <Pin className={cn("size-4", !optimisticPinned && "rotate-45")} />
    </Toggle>
  );
}
