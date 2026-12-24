"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2, Circle, Download, ExternalLink, FileText, Loader2, Mail, MessageSquare,
  Megaphone, Printer, Receipt, ScrollText, Search, StickyNote, WalletCards, type LucideIcon,
} from "lucide-react";
import { useAsyncOptions } from "@ui-sdk/react/async-options";

import { navigationIcons } from "@/components/navigation-icons";
import { useProjectTitle } from "@/components/projects/project-title-context";
import { Button } from "@/components/ui/button";
import {
  Command, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList, CommandStatus,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Highlight } from "@/components/ui/highlight";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { dueLabel, timeAgo } from "@/lib/format";
import {
  matchingPlaces, projectPlaces, projectSearchTerms,
  type ProjectPlace, type ProjectSearchGroup, type ProjectSearchHit, type ProjectSearchHitKind, type ProjectSearchView,
} from "@/lib/project-search/search";
import { cn } from "@/lib/utils";

const VIEWS: { value: ProjectSearchView; label: string }[] = [
  { value: "all", label: "All" },
  { value: "tasks", label: "Tasks" },
  { value: "files", label: "Files" },
  { value: "messages", label: "Messages" },
];

const ICONS: Record<ProjectSearchHitKind, LucideIcon> = {
  task: Circle, task_done: CheckCircle2, file: FileText, drive: FileText, agreement: ScrollText,
  budget: WalletCards, invoice: Receipt, quote: Printer, note: StickyNote, update: Megaphone,
  chat: MessageSquare, email: Mail,
};

/** The view that lists more of a group, when it has one. */
const VIEW_FOR_GROUP: Partial<Record<ProjectSearchGroup["key"], ProjectSearchView>> = {
  tasks: "tasks", files: "files", agreements: "files", messages: "messages", email: "messages",
};

type ProjectSearchProps = {
  slug: string;
  kind: string | null;
  canEditProject: boolean;
  canEditBudget: boolean;
  lectioEnabled: boolean;
};

/** Find a task, file, message, or page in the open project. */
export function ProjectSearch({ className, ...props }: ProjectSearchProps & { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger shortcut="mod+k" render={<Button size="sm" variant="outline" className={className} />}>
        <Search /> Search project
      </DialogTrigger>
      <DialogContent className="flex h-[min(38rem,calc(var(--dialog-viewport-height,100dvh)-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        {/* Mounted per opening, so each one starts from current records. */}
        <ProjectSearchPanel {...props} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ProjectSearchPanel({ slug, kind, canEditProject, canEditBudget, lectioEnabled, onDone }: ProjectSearchProps & { onDone: () => void }) {
  const { title } = useProjectTitle();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ProjectSearchView>("all");
  const viewRef = useRef(view);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async (text: string, { signal }: { signal: AbortSignal }) => {
    const params = new URLSearchParams({ q: text, view: viewRef.current });
    const response = await fetch(`/api/projects/${encodeURIComponent(slug)}/search?${params}`, { signal });
    if (!response.ok) throw new Error("Search failed");
    const { groups } = await response.json() as { groups: ProjectSearchGroup[] };
    return groups;
  }, [slug]);
  const search = useAsyncOptions<ProjectSearchGroup>(load, { debounce: 200, immediate: true });

  const terms = projectSearchTerms(query);
  const tooShort = query.trim().length > 0 && terms.length === 0;
  const places = useMemo(
    () => projectPlaces({ slug, kind, canEditProject, canEditBudget, lectioEnabled }),
    [canEditBudget, canEditProject, kind, lectioEnabled, slug]
  );
  const visiblePlaces = view === "all" ? matchingPlaces(places, terms) : [];
  const failed = search.status === "error";
  const groups = tooShort || failed ? [] : search.items;
  const shown = visiblePlaces.length + groups.reduce((total, group) => total + group.hits.length, 0);

  function changeView(next: ProjectSearchView) {
    if (next === view) return;
    viewRef.current = next;
    setView(next);
    search.reload();
    input.current?.focus();
  }

  return (
    <Command
      filter={false}
      query={query}
      status={search.status}
      onQueryChange={(next) => {
        setQuery(next);
        search.setQuery(next);
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <DialogTitle className="truncate px-4 pt-3 pr-12 text-xs font-medium text-muted-foreground">
        Search in {title}
      </DialogTitle>
      <CommandInput ref={input} autoFocus aria-label={`Search in ${title}`} placeholder="Find a task, file, or message" />
      <div className="border-b px-3 pb-3">
        <SegmentedControl aria-label="What to search" value={view} onValueChange={(next) => { if (next !== null) changeView(next); }} className="grid grid-cols-4 sm:inline-grid">
          {VIEWS.map((item) => (
            <SegmentedControlItem key={item.value} value={item.value} className="flex min-h-8 items-center justify-center px-3 text-xs">
              {item.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        <CommandList>
          {visiblePlaces.length > 0 ? (
            <CommandGroup>
              <CommandGroupLabel>Go to</CommandGroupLabel>
              {visiblePlaces.map((place) => <PlaceItem key={place.href} place={place} terms={terms} onDone={onDone} />)}
            </CommandGroup>
          ) : null}
          {groups.map((group) => {
            const more = VIEW_FOR_GROUP[group.key];
            return (
              <CommandGroup key={group.key}>
                <CommandGroupLabel>{group.label}</CommandGroupLabel>
                {group.hits.map((hit) => <HitItem key={hit.id} hit={hit} terms={terms} onDone={onDone} />)}
                {group.hasMore && more && more !== view ? (
                  <CommandItem value={`more:${group.key}`} onSelect={() => changeView(more)} className="font-medium text-primary">
                    <span className="size-4" aria-hidden />
                    {more === "tasks" ? "Show more tasks" : more === "files" ? "Show more files" : "Show more messages"}
                  </CommandItem>
                ) : null}
                {group.hasMore && (!more || more === view) ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    Showing the first {group.hits.length}. Type more words to find the rest.
                  </p>
                ) : null}
              </CommandGroup>
            );
          })}
        </CommandList>

        {failed ? (
          <div role="alert" className="space-y-3 px-4 py-10 text-center text-sm">
            <p>Couldn’t search this project. Check your internet and try again.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => search.reload()}>Try again</Button>
          </div>
        ) : (
          <CommandEmpty className="px-4 py-10">
            {({ loading }) => {
              // This runs with results listed too, so it has to stay quiet then.
              if (loading || shown > 0) return null;
              if (tooShort) return <p className="text-muted-foreground">Type at least 2 letters to search.</p>;
              if (terms.length === 0) return (
                <p className="text-muted-foreground">
                  {view === "messages" ? "Type a word from a message, note, or status update."
                    : view === "files" ? "This project has no files yet."
                      : view === "tasks" ? "Nothing left to do. Type to find finished tasks."
                        : "Type to search this project."}
                </p>
              );
              return (
                <div className="space-y-3">
                  <p className="font-medium wrap-anywhere">Nothing in {title} matches “{query.trim()}”</p>
                  <p className="text-muted-foreground">
                    {view === "all" ? "Check the spelling or use fewer words." : `Only ${VIEWS.find((item) => item.value === view)!.label.toLowerCase()} were searched.`}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {view !== "all" ? <Button type="button" size="sm" variant="outline" onClick={() => changeView("all")}>Search everything here</Button> : null}
                    <Button nativeButton={false} size="sm" variant="outline" render={<Link href={`/tasks?q=${encodeURIComponent(query.trim())}`} onClick={onDone} />}>
                      Search tasks in all projects
                    </Button>
                  </div>
                </div>
              );
            }}
          </CommandEmpty>
        )}
      </div>

      <CommandStatus className="flex min-h-9 items-center gap-2 border-t px-4 text-xs text-muted-foreground pointer-coarse:has-data-hint:hidden">
        {({ loading }) => {
          if (loading) return <><Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />Searching…</>;
          if (failed || tooShort) return null;
          if (terms.length === 0) return <span data-hint="">Use the arrow keys to choose and Enter to open.</span>;
          return `${groups.some((group) => group.hasMore) ? "First " : ""}${shown} ${shown === 1 ? "result" : "results"}`;
        }}
      </CommandStatus>
    </Command>
  );
}

/** A link opened in a new tab or window leaves the search open behind it. */
function closesSearch(event: Event) {
  return !(event instanceof MouseEvent && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey));
}

function PlaceItem({ place, terms, onDone }: { place: ProjectPlace; terms: string[]; onDone: () => void }) {
  const Icon = navigationIcons[place.icon] ?? FileText;
  return (
    <CommandItem value={`place:${place.href}`} render={<PageLink href={place.href} />} onSelect={(event) => { if (closesSearch(event)) onDone(); }}>
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span><Highlight text={place.label} terms={terms} /></span>
    </CommandItem>
  );
}

function HitItem({ hit, terms, onDone }: { hit: ProjectSearchHit; terms: string[]; onDone: () => void }) {
  const Icon = ICONS[hit.kind];
  const due = hit.dueDate ? dueLabel(hit.dueDate) : null;
  return (
    <CommandItem
      value={hit.id}
      render={hit.opens === "page" ? <PageLink href={hit.href} />
        : hit.opens === "download" ? <a href={hit.href} download />
          : <a href={hit.href} target="_blank" rel="noopener noreferrer" />}
      // Files open beside the app, so the results stay for the next one.
      onSelect={(event) => { if (hit.opens === "page" && closesSearch(event)) onDone(); }}
      className="items-start"
    >
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", hit.kind === "task_done" ? "text-success" : "text-muted-foreground")} />
      <span className="min-w-0 flex-1">
        <span className={cn("line-clamp-2 font-medium wrap-anywhere", hit.kind === "task_done" && "text-muted-foreground")}>
          <Highlight text={hit.title} terms={terms} />
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground wrap-anywhere">
          {due ? (
            <span className={cn(due.tone === "overdue" && "font-medium text-destructive", due.tone === "soon" && "text-warning-text")}>
              {due.text} ·{" "}
            </span>
          ) : null}
          {hit.detail.join(" · ")}
          {hit.date ? ` · ${timeAgo(hit.date)}` : null}
        </span>
        {hit.snippet ? (
          <span className="mt-1 line-clamp-2 text-xs wrap-anywhere"><Highlight text={hit.snippet} terms={terms} /></span>
        ) : null}
      </span>
      {hit.opens === "new_tab" ? <><ExternalLink aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /><span className="sr-only">Opens in a new tab</span></> : null}
      {hit.opens === "download" ? <><Download aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /><span className="sr-only">Downloads the file</span></> : null}
    </CommandItem>
  );
}

/**
 * A place on the page already open needs the browser's own link: it announces
 * the change, and closed sections open themselves in response.
 */
function PageLink({ href, ...props }: Omit<React.ComponentProps<"a">, "href"> & { href: string }) {
  const [path, hash] = href.split("#");
  const samePage = Boolean(hash) && typeof window !== "undefined" &&
    `${window.location.pathname}${window.location.search}` === path;
  return samePage ? <a href={`#${hash}`} {...props} /> : <Link href={href} prefetch={false} {...props} />;
}
