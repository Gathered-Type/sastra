"use client";

import { useState, type ComponentProps } from "react";
import Link from "next/link";

type Props = ComponentProps<typeof Link>;
type Connection = { saveData?: boolean; effectiveType?: string };

function canPrefetch() {
  const network = (navigator as Navigator & { connection?: Connection }).connection;
  return navigator.onLine && !network?.saveData && !/^(slow-)?2g$/.test(network?.effectiveType ?? "");
}

// Only warm a full route for the current target. In particular, false (not
// null) keeps idle links out of Next's viewport prefetch queue.
export function NavigationLink({
  prefetch,
  onPointerEnter,
  onPointerLeave,
  onTouchStart,
  onFocus,
  onBlur,
  ...props
}: Props) {
  const [intentHref, setIntentHref] = useState<Props["href"] | null>(null);

  function warm() {
    if (prefetch === undefined && canPrefetch()) setIntentHref(props.href);
  }

  return (
    <Link
      {...props}
      prefetch={prefetch === undefined ? intentHref === props.href : prefetch}
      onPointerEnter={(event) => { onPointerEnter?.(event); if (!event.defaultPrevented) warm(); }}
      onPointerLeave={(event) => { onPointerLeave?.(event); setIntentHref(null); }}
      onTouchStart={(event) => { onTouchStart?.(event); if (!event.defaultPrevented) warm(); }}
      onFocus={(event) => { onFocus?.(event); if (!event.defaultPrevented) warm(); }}
      onBlur={(event) => { onBlur?.(event); setIntentHref(null); }}
    />
  );
}
