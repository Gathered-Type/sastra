"use client";

import { SaveStatus } from "./save-status";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { setAutoStartTimer } from "@/lib/tasks/time-actions";

import { Checkbox } from "@/components/ui/checkbox";

export function AutoTimerToggle({ defaultEnabled }: { defaultEnabled: boolean }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(defaultEnabled);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    start(async () => {
      try {
        await setAutoStartTimer(next);
        router.refresh();
        setSaved(true);
      } catch {
        setSaved(false);
        setEnabled(!next);
        toast.error("Couldn't update setting");
      }
    });
  };

  return (
    <div className="space-y-1.5">
      <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
        <Checkbox
          checked={enabled}
          disabled={pending}
          onCheckedChange={toggle}
        />
        Auto-start a timer when I move a task to &ldquo;In progress&rdquo;
      </label>
      <SaveStatus pending={pending} saved={saved} />
    </div>
  );
}
