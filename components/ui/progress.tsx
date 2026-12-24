"use client";

import { Progress as Root, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";

export function Progress({ label, value }: { label: string; value: number }) {
  return (
    <Root aria-label={label} value={value}>
      <ProgressTrack className="h-1 overflow-hidden rounded-full bg-current/15">
        <ProgressIndicator className="h-full rounded-full bg-current" />
      </ProgressTrack>
    </Root>
  );
}
