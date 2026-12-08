"use client";

import { useCallback, useLayoutEffect, useState } from "react";
import { conversationViewport } from "@/lib/chat/conversation";
import { appViewport } from "@/lib/pwa/app-viewport";

/** CSS owns layout; the visual viewport supplies the space above mobile keyboards. */
export function useConversationViewport<T extends HTMLElement>(
  active = true,
  mode: "route" | "overlay" = "route"
) {
  // Overlay portals may mount after their owner's layout effect.
  const [element, setElement] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setElement(node), []);
  useLayoutEffect(() => {
    if (!active || !element) return;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia("(max-width: 1023px)");
    let frame = 0;
    const update = () => {
      // Keep pinch zoom native instead of resizing the interface around it.
      if (viewport && Math.abs(viewport.scale - 1) > 0.01) return;
      const bounds = conversationViewport(
        appViewport(),
        // Document position stays stable when navigation restores/resets scroll.
        // A viewport-relative top would add the old page's scroll to the height.
        element.getBoundingClientRect().top + window.scrollY,
        mobile.matches || mode === "overlay",
        mode === "route" && !mobile.matches ? 28 : 0
      );
      element.style.setProperty("--conversation-height", `${Math.floor(bounds.height)}px`);
      element.style.setProperty("--conversation-top", `${Math.round(bounds.top)}px`);
    };
    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(update);
    };
    // Header/font/layout changes can settle after the initial layout effect.
    const layout = new ResizeObserver(schedule);
    layout.observe(element.closest("[data-app-main]") ?? element);
    update();
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    mobile.addEventListener("change", schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      layout.disconnect();
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      mobile.removeEventListener("change", schedule);
      element.style.removeProperty("--conversation-height");
      element.style.removeProperty("--conversation-top");
    };
  }, [active, mode, element]);
  return ref;
}
