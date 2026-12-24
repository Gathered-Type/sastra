"use client";

import { useEffect, useEffectEvent } from "react";

/** BudgetTabs reveals the tab and scrolls to the trigger. Open its walkthrough once per visit. */
export function useBudgetGuide(id: string, open: () => void) {
  const launch = useEffectEvent(open);
  useEffect(() => {
    const hash = `#${id}`;
    function follow() {
      if (window.location.hash === hash) launch();
    }
    // Next links on the current page can change the fragment without a hashchange.
    function onClick(event: MouseEvent) {
      if (event.button || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.target || link.hash !== hash || link.origin !== location.origin) return;
      if (link.pathname === location.pathname && link.search === location.search) launch();
    }
    follow();
    document.addEventListener("click", onClick);
    window.addEventListener("hashchange", follow);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("hashchange", follow);
    };
  }, [id]);
}
