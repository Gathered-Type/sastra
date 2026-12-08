"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** Native disclosure keeps forms mounted and reveals bookmarked or invalid fields. */
export function SectionDisclosure({
  id, contentId, title, description, summary, defaultOpen = false, children,
  className, contentClassName, revealFor,
}: {
  id?: string;
  /** A native fragment target inside the disclosure lets browsers open it before hydration. */
  contentId?: string;
  title: ReactNode;
  description?: ReactNode;
  summary?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  /** A changing suggestion/deep-link key reopens its containing section. */
  revealFor?: string | null;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let revealedTarget: HTMLElement | null = null;
    let scrollFrame: number | undefined;

    function revealHash() {
      let targetId: string;
      try { targetId = decodeURIComponent(window.location.hash.slice(1)); }
      catch { return; }
      const target = targetId ? document.getElementById(targetId) : null;
      if (!target || !node?.contains(target)) {
        revealedTarget = null;
        return;
      }
      if (target === revealedTarget) return;
      revealedTarget = target;
      node.open = true;
      if (contentId) node.dataset.fragmentReady = "";
      if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
      // Read the target position after every enclosing disclosure has opened.
      scrollFrame = requestAnimationFrame(() => {
        if (revealedTarget === target && target.isConnected) {
          target.scrollIntoView({
            block: target === node || target.id === contentId ? "start" : "center",
            behavior: "instant",
          });
        }
      });
    }

    function revealNavigationHash() {
      revealedTarget = null;
      revealHash();
    }

    function revealError() {
      if (node?.querySelector('[aria-invalid="true"]')) node.open = true;
    }

    revealHash();
    if (revealFor) node.open = true;
    revealError();
    window.addEventListener("hashchange", revealNavigationHash);
    window.addEventListener("popstate", revealNavigationHash);

    // Streamed content can supply a fragment target after its disclosure mounts.
    const observer = new MutationObserver(() => {
      revealHash();
      revealError();
    });
    observer.observe(node, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-invalid", "id"],
    });
    return () => {
      window.removeEventListener("hashchange", revealNavigationHash);
      window.removeEventListener("popstate", revealNavigationHash);
      observer.disconnect();
      if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
    };
  }, [id, contentId, revealFor]);

  return (
    <details ref={ref} id={id} open={defaultOpen} suppressHydrationWarning={!!contentId} onInvalidCapture={() => {
      if (ref.current) ref.current.open = true;
    }} className={cn("group/disclosure scroll-mt-32 rounded-xl border bg-card", className)}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring marker:hidden [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          {description ? <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span> : null}
        </span>
        {summary !== undefined && summary !== null ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{summary}</span> : null}
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none group-open/disclosure:rotate-180" />
      </summary>
      <div
        id={contentId}
        className={cn("space-y-4 border-t p-4", contentId && "scroll-mt-32", contentClassName)}
      >
        {children}
      </div>
    </details>
  );
}
