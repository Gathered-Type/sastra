"use client";

import { SaveStatus } from "./save-status";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { useGuidance } from "@/components/guidance/guidance-provider";
import { setGuidanceLevel } from "@/lib/settings/guidance-actions";

export function GuidanceToggle({ defaultEnabled }: { defaultEnabled: boolean }) {
  const guidance = useGuidance();
  const router = useRouter();
  const [enabled, setEnabled] = useState(defaultEnabled);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    start(async () => {
      try {
        await setGuidanceLevel(next ? "on" : "off");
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
        Show helpful guidance on each screen
      </label>
      <p className="text-xs text-muted-foreground">
        Guided steps and tips help you learn the app. Turn this off when you know
        the app well. You can also hide any single tip with its close button.
      </p>
      <SaveStatus pending={pending} saved={saved} />
      <Button type="button" variant="outline" size="sm" disabled={guidance.pending} onClick={guidance.reset}>Show hidden tips again</Button>
    </div>
  );
}
