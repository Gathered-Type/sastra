"use client";

import { useState } from "react";
import { NavigationLink as Link } from "@/components/navigation-link";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, Settings2, type LucideIcon } from "lucide-react";
import { useWorkspaceModules } from "./workspace-modules-provider";
import { settingsNavigation } from "@/lib/navigation";
import { navigationIcons } from "@/components/navigation-icons";

import { TabLink } from "@/components/tab-link";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

type Tab = { href: string; label: string; icon: LucideIcon };
type Group = { label: string; tabs: Tab[] };

export function SettingsNav({
  canManage,
  isAdmin,
  isSuperAdmin,
}: {
  canManage: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
}) {
  const pathname = usePathname();
  const { enabledModules } = useWorkspaceModules();

  const groups: Group[] = settingsNavigation({ canManage, isAdmin, isSuperAdmin, enabledModules }).map(group => ({
    label: group.label,
    tabs: group.items.map(item => ({ ...item, icon: navigationIcons[item.icon] })),
  }));

  const allTabs = groups.flatMap((g) => g.tabs);
  const active =
    allTabs.find(
      (t) => pathname === t.href || pathname.startsWith(`${t.href}/`)
    );

  return (
    <>
      {/* Mobile / tablet: a compact dropdown switcher */}
      <div className="lg:hidden">
        <MobileNav groups={groups} active={active} />
      </div>

      {/* Desktop: a grouped vertical sidebar */}
      <nav
        aria-label="Settings sections"
        className="hidden lg:max-h-[calc(100dvh-12rem)] lg:self-start lg:overflow-y-auto lg:overscroll-contain lg:scroll-py-3 lg:pb-4 lg:pr-1 lg:sticky lg:top-20 lg:flex lg:flex-col lg:gap-5"
      >
        <Link href="/settings" aria-current={pathname === "/settings" ? "page" : undefined} className="min-h-10 rounded-lg px-3 py-2 text-sm font-medium text-primary hover:bg-muted">Find a setting</Link>
        {groups.map((group) => (
          <div key={group.label} className="flex shrink-0 flex-col gap-1">
            <p className="px-3 text-xs font-medium text-muted-foreground">
              {group.label}{group.label !== "Personal" ? " · shared" : ""}
            </p>
            <div className="flex flex-col gap-0.5">
              {group.tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <TabLink
                    key={tab.href}
                    href={tab.href}
                    active={active?.href === tab.href}
                    className="w-full justify-start"
                  >
                    <Icon className="size-4 shrink-0" />
                    {tab.label}
                  </TabLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    </>
  );
}

function MobileNav({ groups, active }: { groups: Group[]; active?: Tab }) {
  const [open, setOpen] = useState(false);
  const ActiveIcon = active?.icon ?? Settings2;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <button
            type="button"
            className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border bg-card px-3.5 py-2.5 text-sm font-medium shadow-sm outline-none transition-[background-color,box-shadow,scale] hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.99]"
          />
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          <ActiveIcon className="size-5 shrink-0 text-muted-foreground" />
          <span className="truncate">{active?.label ?? "Settings"}</span>
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[82dvh] gap-0 overflow-hidden rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)]"
      >
        <SheetHeader className="shrink-0 border-b pr-14">
          <SheetTitle>Settings</SheetTitle>
          <SheetDescription>Choose what you want to manage.</SheetDescription>
        </SheetHeader>
        <nav
          aria-label="Settings sections"
          className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-3 py-4 pb-6"
        >
          <Link href="/settings" onNavigate={() => setOpen(false)} className="flex min-h-12 items-center rounded-lg px-3 text-sm font-medium text-primary hover:bg-muted">Find a setting</Link>
          {groups.map((group) => (
            <section key={group.label} className="space-y-1">
              <h2 className="px-3 text-xs font-medium text-muted-foreground">
                {group.label}{group.label !== "Personal" ? " · shared" : ""}
              </h2>
              <div className="grid gap-1">
                {group.tabs.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = active?.href === tab.href;
                  return (
                    <Link
                      key={tab.href}
                      href={tab.href}
                      aria-current={isActive ? "page" : undefined}
                      onNavigate={() => setOpen(false)}
                      className={cn(
                        "flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium outline-none transition-[background-color,color,scale] focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.98]",
                        isActive
                          ? "bg-primary/10 text-primary"
                          : "text-foreground hover:bg-muted"
                      )}
                    >
                      <Icon className="size-5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{tab.label}</span>
                      {isActive ? <Check className="size-4 shrink-0" /> : null}
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
