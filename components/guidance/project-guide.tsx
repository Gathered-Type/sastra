"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, BookOpenCheck, Calculator, Check, ChevronRight, Compass,
  ListChecks, Loader2, Mail, Printer, ScrollText, Sparkles, Users, Video,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { loadProjectGuide } from "@/lib/guidance/actions";
import type { ProjectPath } from "@/lib/guidance/project-guide";
import { openAssistant } from "@/lib/assistant/launcher";
import { cn } from "@/lib/utils";

const icons = { plan: Users, tasks: ListChecks, rights: ScrollText, budget: Calculator, print: Printer, email: Mail, episodes: Video };

type GuideProps = { title: string } & (
  | { projectId: string; home?: never }
  | { home: ProjectPath[]; projectId?: never }
);

export function ProjectGuide({ projectId, title, home }: GuideProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [loaded, setPaths] = useState<ProjectPath[] | null>(null);
  const paths = home ?? loaded;
  const [active, setActive] = useState<string>();
  const [index, setIndex] = useState(0);
  const request = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const path = paths?.find(p => p.key === active);
  const step = path?.steps[index];
  const section = pathname.split("/")[3];
  const topic = home ? "tasks" : section === "members" ? "plan" : section;
  const suggested = paths?.find(p => p.key === topic) ??
    paths?.find(p => p.key === "plan" && p.steps.some(s => !s.recorded)) ??
    paths?.find(p => p.key === "tasks") ?? paths?.[0];

  async function refresh() {
    if (!projectId) return;
    const id = ++request.current;
    setPaths(null);
    try {
      const guide = await loadProjectGuide(projectId);
      if (request.current !== id) return;
      const updated = guide?.paths ?? [];
      setPaths(updated);
      const resumed = updated.find(p => p.key === active);
      if (resumed) setIndex(resumed.start);
      else setActive(undefined);
    } catch {
      if (request.current === id) setPaths([]);
    }
  }
  function move(key?: string, next = 0) {
    setActive(key);
    setIndex(next);
    heading.current?.focus();
  }
  function ask(text: string) {
    setOpen(false);
    openAssistant(text);
  }
  return (
    <Dialog open={open} onOpenChange={value => {
      setOpen(value);
      if (value) void refresh();
    }}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <Compass /> {home ? "Start here" : <span><span className="@max-4xl:sr-only">Project </span><span className="@max-4xl:capitalize">guide</span></span>}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader className="min-w-0 gap-1 pr-7">
          <DialogTitle ref={heading} tabIndex={-1} className="leading-snug outline-none">{path?.title ?? "What do you want to do?"}</DialogTitle>
          <DialogDescription className="break-words">{title}</DialogDescription>
        </DialogHeader>
        {!paths ? (
          <p className="flex min-h-28 items-center justify-center gap-2 text-muted-foreground" role="status"><Loader2 className="size-4 animate-spin" />Checking saved work…</p>
        ) : !paths.length ? (
          <div className="space-y-3">
            <p>Couldn’t load the project guide. You can still use the project tabs.</p>
            <Button variant="outline" onClick={() => void refresh()}>Try again</Button>
          </div>
        ) : path && step ? (
          <>
            <div className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Step {index + 1} of {path.steps.length}</span>
                <Button size="sm" variant="ghost" onClick={() => move()}>All guides</Button>
              </div>
              <div className="flex gap-1" aria-hidden>
                {path.steps.map((s, i) => <span key={s.title} className={cn("h-1 flex-1 rounded-full", i === index ? "bg-primary" : "bg-muted")} />)}
              </div>
              <div aria-live="polite" className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">{path.fact}</p>
                <h3 className="text-lg font-semibold">{step.title}</h3>
                {step.recorded && <p className="flex items-center gap-1 text-xs text-success"><Check className="size-4" />Already recorded</p>}
                <p className="text-sm leading-relaxed">{step.instruction}</p>
              </div>
              <Button className="w-full" nativeButton={false} render={<Link href={step.href} />} onClick={() => setOpen(false)}>
                {step.destination} <ArrowRight />
              </Button>
              {!home && <p className="text-xs text-muted-foreground">Reopen Project guide after saving to check your progress.</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => ask(`Walk me through “${step.title}” in “${path.title}” ${home ? "from Home" : "on this project"}. Check what’s saved and give me one step at a time.`)}>
                  <Sparkles /> Guide me
                </Button>
                {step.request && <Button size="sm" variant="outline" onClick={() => ask(step.request!)}>
                  <Sparkles /> Help me do it
                </Button>}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 border-t pt-3">
              <Button variant="ghost" size="sm" onClick={() => index ? move(path.key, index - 1) : move()}><ArrowLeft /> Back</Button>
              {index + 1 < path.steps.length
                ? <Button variant="outline" size="sm" onClick={() => move(path.key, index + 1)}>Next step <ArrowRight /></Button>
                : <Button variant="outline" size="sm" onClick={() => setOpen(false)}>Close guide</Button>}
            </div>
          </>
        ) : (
          <div className="min-w-0 space-y-1">
            {[suggested!, ...paths.filter(p => p !== suggested)].map(p => {
              const Icon = icons[p.key as keyof typeof icons] ?? BookOpenCheck;
              return (
                <Button key={p.key} type="button" variant="ghost"
                  className={cn("h-auto w-full justify-start gap-3 whitespace-normal px-3 py-2.5 text-left", p === suggested && "border-primary/30 bg-primary/5")}
                  onClick={() => move(p.key, p.start)}>
                  <Icon className="size-5 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{p.title}</span>
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{p.fact}</span>
                  </span>
                  <ChevronRight className="text-muted-foreground" />
                </Button>
              );
            })}
            <Button className="mt-2 w-full" variant="outline" onClick={() => ask(home ? "Check my tasks and follow-ups. Help me choose one next step." : "Check this project’s saved work. What should I do next? Walk me through one step at a time.")}>
              <Sparkles /> Ask what to do next
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
