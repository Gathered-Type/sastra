"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { BrandMark } from "@/components/brand";

function subscribeTitle(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}

export function WindowTitlebar() {
  const { resolvedTheme } = useTheme();
  const title = useSyncExternalStore(subscribeTitle, () => document.title || "Sastra", () => "Sastra");
  useEffect(() => {
    if (!resolvedTheme) return;
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      meta.content = resolvedTheme === "dark" ? "#211831" : "#fbfaf6";
    }
  }, [resolvedTheme]);
  return (
    <div className="pwa-titlebar" aria-hidden="true">
      <div className="pwa-titlebar-content">
        <BrandMark className="size-4" />
        <span className="truncate text-xs font-medium">{title}</span>
      </div>
    </div>
  );
}
