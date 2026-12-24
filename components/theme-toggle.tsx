"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";

export function ThemeToggle() {
  const { setTheme, resolvedTheme } = useTheme();

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Toggle theme"
      onClick={(event) => {
        setTheme(resolvedTheme === "dark" ? "light" : "dark");
        if (!event.detail || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        // The theme provider suppresses CSS transitions during a theme change.
        event.currentTarget.firstElementChild?.animate(
          [{ transform: "rotate(-35deg) scale(0.9)", opacity: 0.5 }, { transform: "none", opacity: 1 }],
          { duration: 200, easing: getComputedStyle(event.currentTarget).getPropertyValue("--motion-ease") },
        );
      }}
    >
      <span aria-hidden>
        <Moon className="size-4 dark:hidden" />
        <Sun className="hidden size-4 dark:block" />
      </span>
    </Button>
  );
}
