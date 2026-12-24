"use client";

import { createProject, type ProjectFormState } from "@/lib/projects/actions";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { confirmDialog } from "@/lib/dialog-requests";
import { ProjectDraftContext, projectDraftFormData, type ProjectDraft } from "./project-draft";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { Sparkles } from "lucide-react";

import { useGuidance } from "@/components/guidance/guidance-provider";
import { NewProjectForm } from "@/components/projects/new-project-form";
import { NewProjectGuided } from "@/components/projects/new-project-guided";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SetupSettings } from "@/components/lectio/setup-settings";
import { ProjectMatchDialog, useProjectMatches, type ProjectConnectionChoice } from "@/components/lectio/project-match-dialog";
type Template = {
  id: string;
  key: string | null;
  name: string;
  description: string | null;
};

type Props = {
  templates: Template[];
  defaultSourceLanguage: string | null;
  defaultTargetLanguage: string | null;
  defaultPlanTemplateKey: string | null;
  canConfigureLectio?: boolean;
  lectioOptions?: { id: string; teamName: string; automatic: boolean }[];
};

/**
 * Chooses the guided step-by-step flow or the single-page expert form based on
 * the user's guidance preference, and lets either user cross over. Both paths
 * submit the same `createProject` action with the same fields.
 */
export function NewProjectEntry(props: Props) {
  const destinationLabel = useId();
  const { enabled } = useGuidance();
  const [mode, setMode] = useState<"guided" | "form">(
    enabled ? "guided" : "form"
  );

  const router = useRouter();
  const defaults = props.lectioOptions || [];
  const defaultSync = defaults.some(c => c.automatic);
  const [syncLectio, setSyncLectio] = useState(defaultSync);
  const [setupOpen, setSetupOpen] = useState(false);
  const [lectioConnectionId, setLectioConnectionId] = useState(defaults.length === 1 ? defaults[0].id : "");
  const matches = useProjectMatches();
  const reviewChoice = useRef<{ key: string; choice: ProjectConnectionChoice | { type: "local" } } | null>(null);
  const [initialDraft] = useState<ProjectDraft>(() => ({
    title: "", description: "", kind: "book", videoProductionMode: "original",
    status: "planning", priority: "medium", printFundingStatus: "not_assessed",
    sourceLanguage: props.defaultSourceLanguage ?? "", targetLanguage: props.defaultTargetLanguage ?? "",
    startDate: "", dueDate: "", chapters: "",
    planTemplateId: (props.templates.find(t => t.key === props.defaultPlanTemplateKey) ?? props.templates.find(t => t.key === "book-translation"))?.id ?? "none",
  }));
  const [draft, setDraft] = useState(initialDraft);
  const reviewLectio = syncLectio && ["book", "article"].includes(draft.kind);
  const reviewKey = JSON.stringify([lectioConnectionId, draft.title, draft.sourceLanguage, draft.targetLanguage, draft.planTemplateId, draft.kind]);
  function checkMatches(savedVersion?: number) {
    return matches.check(lectioConnectionId, { name: draft.title, sourceLanguage: draft.sourceLanguage, targetLanguage: draft.targetLanguage }, undefined, savedVersion);
  }
  const [state, action, pending] = useActionState(async (previous: ProjectFormState): Promise<ProjectFormState> => {
    if (previous.createdHref) return previous;
    try {
      const connect = reviewLectio && reviewChoice.current?.choice.type !== "local";
      if (connect && !lectioConnectionId) return { error: "Choose the Lectio team for this project." };
      if (connect && (!draft.title.trim() || !draft.sourceLanguage || !draft.targetLanguage)) return { error: "Add a title and both languages before checking for existing projects." };
      if (connect && reviewChoice.current?.key !== reviewKey) { await checkMatches(); return {}; }
      const data = projectDraftFormData(draft); data.set("lectioConnectionId", connect ? lectioConnectionId : "none");
      const choice = reviewChoice.current?.choice;
      if (connect && choice && choice.type !== "local") {
        data.set("lectioChoice", choice.type);
        if (choice.type === "existing") data.set("lectioRemoteProjectId", choice.projectId);
        else {
          data.set("lectioMappingVersion", String(choice.mapping.version));
          data.set("planTemplateId", choice.mapping.planTemplateId);
        }
      }
      const result = await createProject(previous, data); reviewChoice.current = null; return result;
    }
    catch (error) {
      reviewChoice.current = null;
      if (error && typeof error === "object" && "digest" in error && String(error.digest).startsWith("NEXT_REDIRECT")) throw error;
      return { error: "Could not create the project. Your details are still here; check your connection and try again." };
    }
  }, {});
  const { createdHref } = state;
  const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft) || syncLectio !== defaultSync || lectioConnectionId !== (defaults.length === 1 ? defaults[0].id : "");
  useEffect(() => {
    if (createdHref) {
      router.replace(createdHref);
      return;
    }
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [createdHref, dirty, router]);

  if (createdHref) {
    return (
      <div className="space-y-2 rounded-xl border border-success/30 bg-success/5 p-4 text-sm">
        <p className="font-medium" role="status">Project created</p>
        <a href={createdHref} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
          Open project
        </a>
      </div>
    );
  }

  return (
    <ProjectDraftContext.Provider value={{ draft, setDraft, state, action, pending, reviewLectio, onSubmit: event => {
      if (reviewLectio && lectioConnectionId && draft.title.trim() && draft.sourceLanguage && draft.targetLanguage && reviewChoice.current?.key !== reviewKey) {
        event.preventDefault(); void checkMatches();
      }
    } }}>
      <div className="space-y-4">
        {props.lectioOptions?.length && ["book", "article"].includes(draft.kind) ? <div className="space-y-2 rounded-lg border p-4">
          <fieldset className="space-y-2" disabled={pending}>
            <legend id={destinationLabel} className="mb-2 text-sm font-medium">Create project in</legend>
            <RadioGroup aria-labelledby={destinationLabel} name="project-destination" value={syncLectio ? "lectio" : "local"} onValueChange={value => {
              if (!value) return;
              setSyncLectio(value === "lectio");
              reviewChoice.current = null;
            }}>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm"><RadioGroupItem value="local" className="mt-1" /><span><span className="block font-medium">Sastra only</span><span className="text-muted-foreground">You can connect it to Lectio later.</span></span></label>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm"><RadioGroupItem value="lectio" className="mt-1" /><span><span className="block font-medium">Sastra and Lectio</span><span className="text-muted-foreground">Create a new Lectio project or connect to an existing one.</span></span></label>
            </RadioGroup>
          </fieldset>
          {syncLectio && defaults.length > 1 ? <><label htmlFor="new-project-lectio" className="text-sm font-medium">Lectio team</label>
          <select id="new-project-lectio" disabled={pending} className="min-h-11 w-full rounded-md border bg-background px-3 text-sm" value={lectioConnectionId} onChange={e => {
            setLectioConnectionId(e.target.value);
            reviewChoice.current = null;
          }}><option value="">Choose a team</option>{props.lectioOptions.map(c => <option key={c.id} value={c.id}>{c.teamName}</option>)}</select>
          </> : syncLectio && defaults.length === 1 ? <p className="text-sm text-muted-foreground">You’ll review projects in {defaults[0].teamName} before creating anything.</p> : null}
        </div> : null}
        <nav aria-label="Other ways to create a project" className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {[{ href: "/projects/new/proposal-budget", label: "Build a proposal budget" }, { href: "/projects/import", label: "Import from document" }, { href: "/projects/plan", label: "Plan with AI" }].map(method => (
            <Link key={method.href} href={method.href} className="text-primary underline underline-offset-4" onClick={async event => {
              if (pending) { event.preventDefault(); return; }
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              event.preventDefault();
              if (dirty && !(await confirmDialog("Leave this creation form? Your unsaved project details will be lost."))) return;
              router.push(method.href);
            }}>{method.label}</Link>
          ))}
        </nav>
        {mode === "guided" ? <NewProjectGuided {...props} onUseForm={() => { if (!pending) setMode("form"); }} /> : <>
          <div className="flex justify-end">
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setMode("guided")}><Sparkles className="size-4" />Use guided setup</Button>
          </div>
          <NewProjectForm {...props} />
        </>}
      </div>
      {matches.open ? <ProjectMatchDialog {...matches.dialog} templateId={draft.planTemplateId} projectKind={draft.kind}
        teamName={defaults.find(c => c.id === lectioConnectionId)?.teamName || ""}
        onConfigure={props.canConfigureLectio ? () => { matches.close(); setSetupOpen(true); } : undefined}
        onCreateLocal={() => {
          reviewChoice.current = { key: reviewKey, choice: { type: "local" } }; setSyncLectio(false); matches.close(); startTransition(() => action());
        }} onRetry={() => void checkMatches()} onConfirm={choice => {
        reviewChoice.current = { key: reviewKey, choice }; matches.close(); startTransition(() => action());
      }} /> : null}
      {setupOpen ? <Dialog open onOpenChange={setSetupOpen}><DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl"><DialogHeader>
        <DialogTitle>Set up connected projects</DialogTitle><DialogDescription>Review the template and workflow for new connected projects. Your project details stay saved in this form.</DialogDescription>
      </DialogHeader><SetupSettings connectionId={lectioConnectionId} onSaved={version => {
        reviewChoice.current = null;
        setSetupOpen(false);
        void checkMatches(version);
      }} /></DialogContent></Dialog> : null}
    </ProjectDraftContext.Provider>
  );
}
