"use client";

import { useEffect, useOptimistic } from "react";

// The menu can unmount before the route arrives. React drops this optimistic
// state on commit or interruption, including redirects and same-URL clicks.
export function NavigationFeedback() {
  const [pending, setPending] = useOptimistic(false);
  useEffect(() => {
    const begin = () => setPending(true);
    window.addEventListener("sastra:navigation-start", begin);
    return () => window.removeEventListener("sastra:navigation-start", begin);
  }, [setPending]);

  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 top-(--pwa-titlebar-height) z-50">
      {pending ? (
        <div className="h-1 overflow-hidden bg-info/30" data-navigation-pending>
          <div className="h-full w-1/3 bg-info motion-safe:animate-[navigation-sweep_1s_ease-in-out_infinite_alternate] motion-reduce:w-full low-power:w-full low-power:animate-none" />
          <span className="sr-only">Loading page</span>
        </div>
      ) : null}
    </div>
  );
}
