"use client";

import { useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { findLectioProjectMatches } from "@/lib/lectio/match-actions";
import type { ProjectMatch, ProjectMatchInput } from "@/lib/lectio/protocol/project-matches";

import { suggestedMapping, type MappingOption } from "@/lib/lectio/project-profiles";
import { MappingSelect } from "./mapping-select";

export type ProjectConnectionChoice = { type: "new"; mapping: MappingOption } | { type: "existing"; projectId: string };
type Choice = { type: "new" | "local" } | { type: "existing"; projectId: string };

type MatchResult = Exclude<Awaited<ReturnType<typeof findLectioProjectMatches>>, { error: string }>;

export function useProjectMatches() {
  const request = useRef(0);
  const [savedVersion, setSavedVersion] = useState<number>();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  function close() {
    request.current++;
    setOpen(false);
  }
  async function check(connectionId: string, input: ProjectMatchInput, projectId?: string, version?: number) {
    setSavedVersion(version);
    const id = ++request.current;
    setOpen(true);
    setResult(null);
    setError(null);
    try {
      const data = await findLectioProjectMatches(connectionId, input, projectId);
      if (request.current !== id) return;
      if ("error" in data) setError(data.error!);
      else setResult(data);
    } catch {
      if (request.current === id) setError("Could not check Lectio projects. Your details are still here. Try again.");
    }
  }
  return { open, close, check, dialog: {
    open, savedVersion, onClose: close, projects: result?.projects ?? null, error, mappings: result?.mappings ?? [],
    allowNew: result?.allowNew ?? false, newProjectBlockedReason: result?.newProjectBlockedReason, approvalUrl: result?.approvalUrl,
  } };
}

export function ProjectMatchDialog({ open, savedVersion, onClose, projects, error, teamName, allowNew, mappings, templateId, projectKind, approvalUrl,
  newProjectBlockedReason, onConfigure, onCreateLocal, onRetry, onConfirm }: {
  open: boolean; savedVersion?: number; onClose: () => void; projects: ProjectMatch[] | null; error: string | null; teamName: string;
  approvalUrl?: string | null; mappings: MappingOption[]; templateId?: string; projectKind?: string | null;
  allowNew: boolean; newProjectBlockedReason?: string | null; onConfigure?: () => void; onCreateLocal?: () => void;
  onRetry: () => void; onConfirm: (choice: ProjectConnectionChoice) => void;
}) {
  const [choice, setChoice] = useState<Choice | null>(savedVersion ? { type: "new" } : null);
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState(savedVersion ? String(savedVersion) : "");
  const suggested = suggestedMapping(mappings, templateId, projectKind);
  const mapping = selection ? mappings.find(m => String(m.version) === selection)
    : onCreateLocal && templateId && templateId !== "none" && suggested?.planTemplateId !== templateId ? undefined : suggested;
  const visible = projects?.filter(p => `${p.name || ""} ${p.sourceLanguage} ${p.targetLanguage} ${p.id}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const canContinue = choice?.type === "local" ? !!onCreateLocal : !error && !!projects && (
    choice?.type === "new" ? allowNew && !!mapping : choice?.type === "existing" && visible?.slice(0, 50).some(p => p.id === choice.projectId)
  );
  const supportsCreation = ["book", "article"].includes(projectKind ?? "book");
  const optionClass = "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-data-checked:border-primary";
  const newLabel = onCreateLocal ? "Create in Sastra and Lectio" : "Create a new Lectio project";

  return <Dialog open={open} onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{onCreateLocal ? "Choose where to create this project" : "Connect to a Lectio project"}</DialogTitle>
        <DialogDescription>Choose a project in {teamName || "the connected team"}. Check the title and languages to avoid duplicates.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 min-w-0 space-y-4 overflow-y-auto">
        <RadioGroup
          aria-label="Project creation options"
          name="lectio-project-choice"
          className="gap-3"
          value={choice?.type === "existing" ? `existing:${choice.projectId}` : choice?.type ?? null}
          onValueChange={value => {
            if (value === "local" || value === "new") setChoice({ type: value });
            else if (value?.startsWith("existing:")) setChoice({ type: "existing", projectId: value.slice("existing:".length) });
          }}
        >
          {onCreateLocal ? <label className={optionClass}>
            <RadioGroupItem value="local" className="mt-1" />
            <span><span className="block font-medium">Create in Sastra only</span><span className="block text-muted-foreground">No Lectio project is created or connected. You can connect it later.</span></span>
          </label> : null}
          {supportsCreation ? <div className="space-y-2">
            <label className={`${optionClass} ${!projects || !!error || !allowNew ? "cursor-default text-muted-foreground" : ""}`}>
              <RadioGroupItem value="new" className="mt-1" disabled={!projects || !!error || !allowNew} />
              <span><span className="block font-medium">{newLabel}</span><span className="block text-muted-foreground">Choose a saved mapping for this project.</span></span>
            </label>
            {choice?.type === "new" && projects && !error && allowNew && <div className="space-y-2 px-1 py-2">
              <MappingSelect label="Project mapping" value={mapping ? String(mapping.version) : ""} onChange={setSelection}
                placeholder="Choose a mapping" options={mappings.map(m => ({
                  id: String(m.version), name: `${m.templateName} → ${m.workflowName}`,
                }))} />
              <p className="text-sm text-muted-foreground">
                {onCreateLocal ? !mapping ? "Choose a mapping to use its Sastra template for this project."
                  : mapping.planTemplateId !== templateId ? `This project will use the ${mapping.templateName} template. Your selected project type stays the same.`
                  : "This choice applies only to this project."
                  : "Your Sastra phases stay the same. Review how they match the workflow after creation."}
                {mapping?.deliverFiles ? " Lectio will deliver completed translations to Sastra." : ""}
              </p>
              {onConfigure && <Button type="button" size="sm" variant="outline" onClick={onConfigure}>Manage project mappings</Button>}
            </div>}
            {projects && !error && !allowNew ? <div className="space-y-2 text-sm text-muted-foreground">
              <p>{newProjectBlockedReason === "previous_connection"
                ? "This project was previously connected. Choose its existing Lectio project to reconnect."
                : newProjectBlockedReason === "defaults_required"
                  ? "A Sastra administrator needs to review the mappings in Settings → Lectio."
                  : newProjectBlockedReason === "mapping_check_failed"
                  ? "Could not check the team's workflows. Try again."
                  : null}</p>
              {approvalUrl && <p>A Lectio team administrator must allow Sastra to create projects.{" "}
                <a className="font-medium text-foreground underline underline-offset-4" href={approvalUrl} target="_blank" rel="noopener noreferrer">Open Lectio security settings</a>
              </p>}
              <div className="flex flex-wrap gap-2">
                {newProjectBlockedReason === "defaults_required" && onConfigure && <Button type="button" variant="outline" onClick={onConfigure}>Set up connected projects</Button>}
                {newProjectBlockedReason !== "previous_connection" && <Button type="button" variant="outline" onClick={onRetry}>Check again</Button>}
              </div>
            </div> : null}
          </div> : <p className="text-sm text-muted-foreground">You can connect an existing Lectio project. Creating a new one from Sastra is available for books and article collections.</p>}
          {!projects && !error ? <p role="status" className="text-sm">Checking Lectio projects…</p> : null}
          {error ? <p role="alert" className="text-sm text-destructive">{error} <button type="button" className="underline" onClick={onRetry}>Retry</button></p> : null}
          {projects?.length ? <div className="space-y-2">
            <p className="text-sm font-medium">Connect to an existing Lectio project</p>
            <Input aria-label="Find an existing Lectio project" value={search} onChange={e => setSearch(e.target.value)} className="min-h-11" placeholder="Search by title, language or ID" />
            <div className="max-h-[30vh] space-y-2 overflow-y-auto">
              {visible?.length ? visible.slice(0, 50).map(p => <label key={p.id} className={optionClass}>
                <RadioGroupItem value={`existing:${p.id}`} className="mt-1" />
                <span className="min-w-0"><span className="block break-words font-medium">{p.name || "Untitled project"}</span><span className="block break-words text-muted-foreground">{p.sourceLanguage} → {p.targetLanguage} · {p.id.slice(-8)}</span>
                  {p.match === "same_title" || p.match === "similar_title" ? <span className="block text-xs text-muted-foreground">{p.match === "same_title" ? "Same title" : "Similar title"} — check the languages and project before connecting.</span> : null}
                </span>
              </label>) : <p className="text-sm text-muted-foreground">No available projects match this search.</p>}
            </div>
            {visible && visible.length > 50 ? <p className="text-xs text-muted-foreground">Showing the first 50 results. Narrow your search to find another project.</p> : null}
            <p className="text-xs text-muted-foreground">Review the workflow before connecting. The project keeps its owner.</p>
          </div> : projects && !error ? <p className="text-sm text-muted-foreground">No existing Lectio projects are available to connect.</p> : null}
        </RadioGroup>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="button" className="min-h-11 whitespace-normal" disabled={!canContinue} onClick={() => {
          if (!canContinue || !choice) return;
          if (choice.type === "local") onCreateLocal?.();
          else if (choice.type === "existing") onConfirm(choice);
          else if (mapping) onConfirm({ type: "new", mapping });
        }}>{choice?.type === "local" ? "Create in Sastra only" : choice?.type === "new" ? onCreateLocal ? "Create in both apps" : "Create Lectio project" : choice?.type === "existing" ? "Review existing project" : "Continue"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
