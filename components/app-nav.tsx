"use client";

import type * as React from "react";
import { useLinkStatus } from "next/link";
import { LoaderCircle } from "lucide-react";
import { NavigationLink } from "@/components/navigation-link";
import { usePathname } from "next/navigation";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { appNavigation, navigationItemActive, type NavigationItem } from "@/lib/navigation";
import { CHAT_LIST_HREF, CHAT_RESUME_HREF } from "@/lib/chat/navigation";
import { useChatReadReceipts } from "@/lib/chat/read-client";
import { navigationIcons } from "@/components/navigation-icons";
import { useWorkspaceModules } from "@/components/settings/workspace-modules-provider";
import { useNavigationBadges } from "@/components/navigation-badges-provider";
import { navigationBadgeFor, navigationBadgeText } from "@/lib/navigation/badges";

export function AppNav({
  currentUserId,
  onNavigate,
  canManage = false,
  isAdmin = false,
  collapsed = false,
  layoutScope = "primary",
}: {
  currentUserId: string;
  onNavigate?: () => void;
  canManage?: boolean;
  isAdmin?: boolean;
  collapsed?: boolean;
  /** `"mobile"` renders the full-width rows used inside the mobile sheet. */
  layoutScope?: string;
}) {
  const mobile = layoutScope === "mobile";
  const { enabledModules } = useWorkspaceModules();
  const { channels: savedReads } = useChatReadReceipts(currentUserId);
  const lastVisit = [...savedReads.values()].reduce((latest, read) => Math.max(latest, Date.parse(read.lastVisitedAt)), 0);
  // A new receipt needs a fresh resume lookup even if Next cached an older redirect.
  const chatHref = mobile ? CHAT_LIST_HREF : lastVisit ? `${CHAT_RESUME_HREF}&visit=${lastVisit}` : CHAT_RESUME_HREF;

  return (
    <TooltipProvider delay={250}>
      <nav className={cn("grid gap-5", collapsed && "gap-4")}>
        {appNavigation({ canManage, isAdmin, enabledModules }).map(group => (
          <div key={group.label} className={cn("grid gap-1", collapsed && "justify-items-center")}>
            <NavLabel collapsed={collapsed} mobile={mobile}>{group.label}</NavLabel>
            {group.items.map(item => (
              <NavItem key={item.href} item={item} onNavigate={onNavigate}
                collapsed={collapsed} mobile={mobile} chatHref={chatHref} />
            ))}
          </div>
        ))}
      </nav>
    </TooltipProvider>
  );
}

function NavLabel({
  children,
  collapsed,
  mobile,
}: {
  children: React.ReactNode;
  collapsed?: boolean;
  mobile?: boolean;
}) {
  if (collapsed) {
    return (
      <span
        aria-hidden="true"
        className="mx-auto my-1 block h-px w-6 rounded-full bg-sidebar-border/80"
      />
    );
  }

  return (
    <p
      className={cn(
        "px-3 pb-1 text-xs font-medium text-sidebar-foreground/70",
        mobile ? "block" : "hidden xl:block"
      )}
    >
      {children}
    </p>
  );
}

function NavItem({
  item,
  onNavigate,
  chatHref,
  collapsed,
  mobile,
}: {
  item: NavigationItem;
  chatHref: string;
  onNavigate?: () => void;
  collapsed?: boolean;
  mobile?: boolean;
}) {
  const pathname = usePathname();
  const active = navigationItemActive(pathname, item);
  const counts = useNavigationBadges();
  const badge = navigationBadgeFor(item.href, counts);
  const accessibleLabel = badge ? `${item.label}: ${badge.description}` : item.label;

  // Only the two-pane layout can resume without hiding the other chats.
  const href = item.href === CHAT_LIST_HREF ? chatHref : badge?.href ?? item.href;

  const navLink = (
    <NavigationLink
      href={href}
      onNavigate={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={accessibleLabel}
      className={cn(
        "group relative flex min-h-10 items-center rounded-lg px-3 py-2 text-sm font-medium outline-none transition-[background-color,color,box-shadow,scale] duration-(--motion-press) ease-settle focus-visible:ring-2 focus-visible:ring-sidebar-ring/50 motion-safe:active:not-focus-visible:scale-[0.98]",
        collapsed
          ? "size-12 justify-center rounded-2xl px-0 py-0"
          : mobile
            ? "min-h-12 justify-start"
            : "justify-center xl:justify-start",
        active
          ? "text-sidebar-primary-foreground"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground has-[[data-pending]]:bg-info/10 has-[[data-pending]]:text-sidebar-foreground"
      )}
    >
      {active ? (
        // Static on purpose: this is the app's most repeated action, and a
        // sliding indicator would animate on the main thread while the next
        // route renders.
        <span
          aria-hidden
          className={cn(
            "absolute inset-0 bg-sidebar-primary",
            collapsed
              ? "rounded-2xl shadow-md ring-1 ring-sidebar-primary/20"
              : "rounded-lg shadow-sm"
          )}
        />
      ) : null}
      <span
        className={cn(
          "relative z-10 flex min-w-0 items-center gap-3",
          collapsed
            ? "justify-center"
            : mobile
              ? "flex-1 justify-start"
              : "justify-center xl:flex-1 xl:justify-start"
        )}
      >
        <NavIcon name={item.icon} large={collapsed || mobile} active={active} />
        <span
          className={cn(
            "truncate",
            collapsed ? "sr-only" : mobile ? "inline" : "hidden xl:inline"
          )}
        >
          {item.label}
        </span>
      </span>
      {badge ? (
        <span
          aria-hidden="true"
          data-nav-badge={item.href}
          className={cn(
            "z-10 shrink-0 rounded-full font-semibold tabular-nums",
            active ? "bg-sidebar-primary-foreground text-sidebar-primary" : "bg-sidebar-foreground text-sidebar",
            collapsed
              ? "absolute right-1.5 top-1.5 size-2.5"
              : mobile
                ? "relative ml-2 inline-flex h-5 min-w-5 items-center justify-center px-1.5 text-[11px] leading-none"
                : "absolute right-1.5 top-1.5 size-2.5 xl:relative xl:top-auto xl:right-auto xl:ml-2 xl:inline-flex xl:h-5 xl:w-auto xl:min-w-5 xl:items-center xl:justify-center xl:px-1.5 xl:text-[11px] xl:leading-none"
          )}
        >
          <span className={collapsed ? "hidden" : mobile ? "inline" : "hidden xl:inline"}>
            {navigationBadgeText(badge.count)}
          </span>
        </span>
      ) : null}
    </NavigationLink>
  );

  if (mobile) return navLink;

  return (
    <Tooltip>
      <TooltipTrigger render={navLink} />
      <TooltipContent
        side="right"
        sideOffset={10}
        className={cn("font-medium", !collapsed && "xl:hidden")}
      >
        {accessibleLabel}
      </TooltipContent>
    </Tooltip>
  );
}

function NavIcon({ name, large, active }: { name: string; large?: boolean; active: boolean }) {
  const { pending } = useLinkStatus();
  const Icon = pending ? LoaderCircle : navigationIcons[name];
  return (
    <Icon
      aria-hidden
      data-pending={pending || undefined}
      className={cn(
        "shrink-0",
        large ? "size-5" : "size-4",
        pending && "motion-safe:animate-spin low-power:animate-none",
        active || pending ? "text-current" : "text-sidebar-foreground/65 transition-colors group-hover:text-current group-focus-visible:text-current"
      )}
    />
  );
}
