"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/lib/dialog-requests";
import { listLectioSetup, saveLectioSetup } from "@/lib/lectio/actions";
import type { MappingChange } from "@/lib/lectio/project-profiles";
import type { SetupProfile } from "@/lib/lectio/protocol/profile";
import { MappingSelect, publishingStages } from "./mapping-select";

type Options = Exclude<Awaited<ReturnType<typeof listLectioSetup>>, { error: string }>;
type Props = { connectionId: string; onSaved?: (version: number) => void };

export function SetupSettings({ connectionId, onSaved }: Props) {
  const [options, setOptions] = useState<Options | null>(null);
  const [editing, setEditing] = useState<SetupProfile | "new" | null>(null);
  const [pending, setPending] = useState<"load" | "refresh" | "save" | "remove" | null>(onSaved ? "load" : null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (pending !== "load") return;
    let active = true;
    async function load() {
      try {
        const result = await listLectioSetup(connectionId);
        if (!active) return;
        if ("error" in result) throw new Error(result.error);
        setOptions(result);
        setEditing(result.profiles.length ? null : "new");
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Could not load mappings. Try again.");
      } finally { if (active) setPending(null); }
    }
    void load();
    return () => { active = false; };
  }, [connectionId, pending]);

  async function commit(change: MappingChange) {
    if (pending || !options) return;
    setPending(change.type);
    setError(null);
    try {
      const result = await saveLectioSetup(connectionId, change);
      if ("error" in result) throw new Error(result.error);
      setOptions({ ...options, ...result });
      setEditing(null);
      toast.success(change.type === "save" ? "Mapping saved. Existing projects stay unchanged." : "Mapping removed.");
      if (change.type === "save") onSaved?.(result.revision);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update mappings. Try again."); }
    finally { setPending(null); }
  }

  return <div className="mt-4 space-y-4 border-t pt-4">
    {options && (options.allowCreate === false || !options.remote.length) && <div className="space-y-2 text-sm">
      {options.allowCreate === false && <p>Ask a Lectio team administrator to allow Sastra to create projects.{" "}
        <a href={`${options.teamUrl}?focus=sastra#security`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">Open Lectio security settings</a>
      </p>}
      {!options.remote.length && <p>Add a team workflow before saving a mapping.{" "}
        <a href={`${options.teamUrl}#workflows`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">Open Lectio workflows</a>
      </p>}
      <Button type="button" variant="outline" size="sm" disabled={!!pending} onClick={async () => {
        setPending("refresh");
        try {
          const result = await listLectioSetup(connectionId);
          if ("error" in result) throw new Error(result.error);
          setOptions({ ...options, allowCreate: result.allowCreate, remote: result.remote });
          setError(null);
        } catch { setError("Could not check Lectio. Try again."); }
        finally { setPending(null); }
      }}>{pending === "refresh" ? "Checking…" : "Check again"}</Button>
    </div>}
    {!options ? <Button type="button" variant="outline" disabled={!!pending} onClick={() => { setError(null); setPending("load"); }}>
      {pending ? "Loading mappings…" : "Manage project mappings"}
    </Button> : editing ? <MappingEditor options={options} profile={editing === "new" ? null : editing}
      pending={pending} onSave={commit} onCancel={() => { setEditing(null); setError(null); }} /> :
      <div className="space-y-3">
        <h4 className="font-medium">Project mappings</h4>
        <p className="text-sm text-muted-foreground">Project creators can choose any saved mapping. Projects started in Lectio use the default.</p>
        <ul className="divide-y">
          {options.profiles.map((profile, index) => {
            const template = options.templates.find(t => t.id === profile.planTemplateId);
            const workflow = options.remote.find(t => t.id === profile.teamWorkflowId);
            const name = `${template?.name || "Unavailable template"} → ${workflow?.name || "Unavailable workflow"}`;
            return <li key={profile.version} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0 text-sm">
                <p className="break-words font-medium">{name}</p>
                <p className="text-muted-foreground">{index === 0 ? "Default · " : ""}{profile.kind === "book" ? "Book" : "Article"}{profile.deliverFiles ? " · Deliver files" : ""}</p>
              </div>
              <div className="flex gap-1">
                <Button type="button" variant="outline" aria-label={`Edit ${name}`} disabled={!!pending}
                  onClick={() => { setError(null); setEditing(profile); }}>Edit</Button>
                {index > 0 && <Button type="button" variant="ghost" aria-label={`Remove ${name}`} disabled={!!pending}
                  data-agent-confirm="Remove this mapping from future project choices" onClick={async () => {
                    if (await confirmDialog(`Remove ${name} from future project choices? Existing projects stay unchanged.`,
                      { title: "Remove mapping?", confirmLabel: "Remove mapping", destructive: true })) {
                      await commit({ type: "remove", revision: options.revision, editing: profile.version });
                    }
                  }}>Remove</Button>}
              </div>
            </li>;
          })}
        </ul>
        <Button type="button" variant="outline" disabled={!!pending} onClick={() => { setError(null); setEditing("new"); }}>Add mapping</Button>
        {pending === "remove" && <p role="status" className="text-sm">Removing mapping…</p>}
      </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

function MappingEditor({ options, profile, pending, onSave, onCancel }: {
  options: Options; profile: SetupProfile | null; pending: string | null;
  onSave: (change: MappingChange) => void; onCancel: () => void;
}) {
  const saving = !!pending;
  const [templateId, setTemplateId] = useState(profile?.planTemplateId ?? "");
  const [workflowId, setWorkflowId] = useState(profile?.teamWorkflowId ?? (options.remote.length === 1 ? options.remote[0].id : ""));
  const [handoff, setHandoff] = useState(profile?.handoffPhaseTemplateId ?? "manual");
  const [mapping, setMapping] = useState<Record<string, string>>(() =>
    Object.fromEntries((profile?.stageMap ?? []).map(m => [m.stepKey, m.phaseId || "ignore"])));
  const [kind, setKind] = useState(profile?.kind ?? "book");
  const [files, setFiles] = useState(profile?.deliverFiles ?? false);
  const [automatic, setAutomatic] = useState(options.autoCreate);
  const primary = !options.profiles.length || profile?.version === options.profiles[0].version;
  const [makeDefault, setMakeDefault] = useState(primary);
  const workflow = options.remote.find(t => t.id === workflowId);
  const stages = options.stages.filter(s => s.templateId === templateId);
  const steps = workflow?.steps ?? [];
  const nextStages = publishingStages(stages, mapping);
  const validStage = nextStages.some(s => s.id === handoff);
  const complete = options.templates.some(t => t.id === templateId) && steps.length > 0 &&
    steps.every(s => mapping[s.key] === "ignore" || stages.some(p => p.id === mapping[s.key])) &&
    steps.some(s => mapping[s.key] !== "ignore");
  const duplicate = options.profiles.some(p => p.version !== profile?.version && p.planTemplateId === templateId && p.teamWorkflowId === workflowId);
  function suggestPhases(template: string, workflow: string) {
    const steps = options.remote.find(w => w.id === workflow)?.steps ?? [];
    const phases = options.stages.filter(p => p.templateId === template);
    const suggested: Record<string, string> = {};
    for (const step of steps) {
      const matches = phases.filter(p => p.name.trim().toLowerCase() === step.name.trim().toLowerCase());
      if (matches.length === 1) suggested[step.key] = matches[0].id;
    }
    setMapping(suggested);
  }
  function save() {
    if (!workflow || !complete || !validStage || duplicate) return;
    onSave({ type: "save", revision: options.revision, editing: profile?.version ?? null, makeDefault,
      automatic: makeDefault ? automatic : options.autoCreate,
      profile: { version: 1, planTemplateId: templateId, teamWorkflowId: workflowId, kind,
        deliverFiles: files, handoffPhaseTemplateId: handoff === "manual" ? null : handoff,
        stageMap: steps.map(s => ({ stepKey: s.key, phaseId: mapping[s.key] === "ignore" ? null : mapping[s.key] })) } });
  }
  return <div className="@container/mapping space-y-4">
    <h4 className="font-medium">{profile ? "Edit mapping" : "Add mapping"}</h4>
    <div className="grid gap-3 @md/mapping:grid-cols-2">
      <MappingSelect label="Sastra project template" value={templateId} placeholder="Choose a template" options={options.templates}
        disabled={saving} onChange={v => { if (v !== templateId) { setTemplateId(v); suggestPhases(v, workflowId); setHandoff("manual");
          const key = options.templates.find(t => t.id === v)?.key;
          if (key) setKind(key.startsWith("article-") ? "article" : "book"); } }} />
      <MappingSelect label="Lectio team workflow" value={workflowId} placeholder="Choose a workflow" options={options.remote}
        disabled={saving} onChange={v => { if (v !== workflowId) { setWorkflowId(v); suggestPhases(templateId, v); } }} />
    </div>
    {duplicate ? <p className="text-sm text-destructive">This pair already has a mapping. Cancel and edit the saved mapping.</p> :
      workflow && templateId ? <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Review the matching phase names. Choose a phase for each remaining step or keep it in Lectio.</p>
        {steps.map(s => <MappingSelect key={s.key} inline label={s.name} value={mapping[s.key] || ""} placeholder="Choose a phase"
          options={[{ id: "ignore", name: "Keep only in Lectio" }, ...stages]} disabled={saving}
          onChange={v => setMapping(m => ({ ...m, [s.key]: v }))} />)}
      </div> : null}
    <div className="grid gap-3 @md/mapping:grid-cols-2">
      <MappingSelect label="Project type" value={kind} options={[{ id: "book", name: "Book" }, { id: "article", name: "Article" }]}
        disabled={saving} onChange={v => setKind(v === "article" ? "article" : "book")} />
      <MappingSelect label="Next publishing stage" value={validStage ? handoff : ""} placeholder="Choose a later stage" options={nextStages}
        disabled={saving} onChange={setHandoff} />
    </div>
    <label className="flex items-start gap-3 text-sm pointer-coarse:min-h-11">
      <Checkbox className="mt-0.5" disabled={saving} checked={files} onCheckedChange={setFiles} />
      Deliver completed translations to the Sastra project and its next-stage tasks.
    </label>
    {!primary && <label className="flex items-start gap-3 text-sm pointer-coarse:min-h-11">
      <Checkbox className="mt-0.5" disabled={saving} checked={makeDefault} onCheckedChange={setMakeDefault} />
      Make this the default mapping for this team.
    </label>}
    {makeDefault && <div className="space-y-3 border-t pt-3 text-sm">
      <p className="text-muted-foreground">This is the default for projects started in Lectio. In Sastra, you can choose a mapping each time.</p>
      <label className="flex items-start gap-3 pointer-coarse:min-h-11">
        <Checkbox className="mt-0.5" disabled={saving} checked={automatic} onCheckedChange={setAutomatic} />
        Use this connection by default for new Sastra projects and accept new projects from Lectio.
      </label>
    </div>}
    {!validStage && <p role="status" className="text-sm text-muted-foreground">Choose a publishing stage after all mapped phases or manage it manually.</p>}
    {!duplicate && !complete && <p className="text-sm text-muted-foreground">{!templateId || !workflow
      ? "Choose a template and a workflow to see the steps."
      : !steps.length ? "Add steps to this workflow in Lectio."
      : steps.some(s => !mapping[s.key]) ? `${steps.filter(s => mapping[s.key]).length} of ${steps.length} steps matched. Choose an option for each step.`
      : "Map at least one step to a current Sastra phase."}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" disabled={saving || !complete || !validStage || duplicate} onClick={save}>{pending === "save" ? "Saving mapping…" : "Save mapping"}</Button>
      <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
    </div>
  </div>;
}
