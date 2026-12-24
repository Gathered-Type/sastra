"use client";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { linkLectioProject, previewLectioProject, refreshLectioProject, resolveLectioReopen, disconnectLectioProject, previewLectioMapping, updateLectioMapping } from "@/lib/lectio/actions";
import { createLectioProjectForReview } from "@/lib/lectio/match-actions";
import Link from "next/link";
import { MappingSelect, publishingStages } from "./mapping-select";
import { SetupSettings } from "./setup-settings";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ProjectMatchDialog, useProjectMatches } from "./project-match-dialog";
import type { ProjectSnapshot, StageMapping } from "@/lib/lectio/protocol/contract";
type Props = {
  existingUnits: { id: string; name: string }[];
  projectId: string; canManage: boolean; phases: { id: string; name: string; templateId: string | null }[];
  projectKind: string | null; canConfigure: boolean;
  projectName: string; sourceLanguage: string; targetLanguage: string;
  settingsHref?: string; initialConnectionId?: string; initialRemoteProjectId?: string;
  connections: { id: string; teamName: string }[];
  link: { id: string; generation: number; state: string; href: string | null; lastAppliedAt: string | null; lastError: string | null; snapshot: ProjectSnapshot | null; reviewRequired: boolean } | null;
  reopens: { id: string; title: string }[];
};
const selectClass = "min-h-11 w-full rounded-md border bg-background px-3 text-sm";
export function ProjectTranslation({ settingsHref, projectId, projectKind, canConfigure, projectName, sourceLanguage, targetLanguage, initialConnectionId, initialRemoteProjectId, canManage, existingUnits, phases, connections, link: providedLink, reopens }: Props) {
  const router = useRouter();
  const link = providedLink && ["active", "linking"].includes(providedLink.state) ? providedLink : null;
  const [connectionId, setConnectionId] = useState(connections.some(c => c.id === initialConnectionId) ? initialConnectionId! : connections.length === 1 ? connections[0].id : "");
  const [remoteId, setRemoteId] = useState(initialRemoteProjectId || ""), [setupOpen, setSetupOpen] = useState(!!initialRemoteProjectId);
  const matches = useProjectMatches();
  const [configureOpen, setConfigureOpen] = useState(false);
  const [preview, setPreview] = useState<ProjectSnapshot | null>(null), [mapping, setMapping] = useState<Record<string, string>>({});
  const [review, setReview] = useState<ProjectSnapshot | null>(null), [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [adoptions, setAdoptions] = useState<Record<string, string>>({});
  const [deliverFiles, setDeliverFiles] = useState(false);
  const [handoffPhaseId, setHandoffPhaseId] = useState("");
  const [pending, setPending] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  async function work(key: string, action: () => Promise<void>) {
    if (pending) return; setPending(key); setError(null);
    try { await action(); } catch (error) { setError(error instanceof Error ? error.message : "Could not complete this operation. Please retry."); }
    finally { setPending(null); }
  }
  function checkMatches(savedVersion?: number) {
    setError(null);
    return matches.check(connectionId, { name: projectName, sourceLanguage, targetLanguage }, projectId, savedVersion);
  }
  function loadChoices(choices: StageMapping[]) {
    setMapping(Object.fromEntries(choices.map(m => [m.stepKey, m.phaseId ?? "ignore"])));
  }
  async function loadPreview(id = remoteId) { await work("preview", async () => {
    const result = await previewLectioProject(projectId, connectionId, id);
    if ("error" in result) throw new Error(result.error);
    setPreview(result.snapshot);
    loadChoices(result.mapping);
    setAdoptions({});
    setHandoffPhaseId("");
    setDeliverFiles(false);
  }); }
  async function linkProject() { if (!preview) return; await work("link", async () => {
    const result = await linkLectioProject(projectId, connectionId, remoteId,
      preview.steps.map(s => ({ stepKey: s.key, phaseId: mapping[s.key] === "ignore" ? null : mapping[s.key] })), handoffPhaseId || null, deliverFiles, Object.entries(adoptions).filter(([, unitId]) => unitId).map(([documentId, unitId]) => ({ documentId, unitId })));
    if ("error" in result) throw new Error(result.error); toast.success("Translation workflow connected"); router.refresh();
  }); }
  async function loadMapping() {
    const result = await previewLectioMapping(projectId);
    if ("error" in result) throw new Error(result.error);
    setReview(result.snapshot);
    setHandoffPhaseId(result.handoffPhaseId ?? "");
    loadChoices(result.mapping);
  }
  const formId = useId();
  const workflow = link ? review : preview;
  const steps = workflow?.steps ?? [];
  const phaseIds = new Set(phases.map(p => p.id));
  const missing = steps.filter(s => mapping[s.key] !== "ignore" && !phaseIds.has(mapping[s.key]));
  const hasStage = steps.some(s => phaseIds.has(mapping[s.key]));
  const nextStages = publishingStages(phases, Object.fromEntries(steps.map(s => [s.key, mapping[s.key]])));
  const invalidHandoff = (!link || link.reviewRequired) && !!handoffPhaseId && !nextStages.some(s => s.id === handoffPhaseId);
  const reason = !steps.length ? "Add steps to this workflow in Lectio before connecting."
    : !phases.length ? "Add a stage to this Sastra project before connecting."
    : missing.length ? `${missing.length === 1 ? "One step needs" : `${missing.length} steps need`} a choice. Choose a stage for “${missing[0].name}” or keep it only in Lectio.`
    : !hasStage ? "Choose a Sastra stage for at least one step. The other steps can stay in Lectio."
    : invalidHandoff ? "Choose a later publishing stage or select “Manage manually”."
    : null;
  const target = missing[0] ?? (!hasStage ? steps[0] : null);
  const feedback = error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>;
  const guidance = <div className={reason ? "flex flex-wrap items-center gap-x-3 gap-y-1" : "sr-only"}>
    <p id={formId} role="status" className="min-w-0 break-words text-sm">{reason}</p>
    {reason && steps.length > 0 && phases.length > 0 && <Button type="button" variant="link" size="sm" className="px-0"
      onClick={() => document.getElementById(target ? `${formId}-step-${target.key}` : `${formId}-handoff`)?.focus()}>
      {target ? "Go to step" : "Go to publishing stage"}
    </Button>}
  </div>;
  const handoffField = <MappingSelect label="Next publishing stage" triggerId={`${formId}-handoff`}
    value={invalidHandoff ? "" : handoffPhaseId || "manual"} placeholder="Choose a later stage"
    disabled={!!pending} options={nextStages} onChange={v => setHandoffPhaseId(v === "manual" ? "" : v)} />;
  const stepFields = <div className="@container/mapping space-y-3">{steps.map(s =>
    <MappingSelect inline key={s.key} label={s.name} triggerId={`${formId}-step-${s.key}`}
      value={missing.includes(s) ? "" : mapping[s.key]} placeholder="Choose a stage"
      disabled={!!pending} options={[{ id: "ignore", name: "Keep only in Lectio" }, ...phases]}
      onChange={v => setMapping(m => ({ ...m, [s.key]: v }))} />)}</div>;
  const snapshot = link?.snapshot;
  return <div className="space-y-5">
    {!settingsHref && <header className="space-y-1"><h2 className="text-xl font-semibold">Translation</h2>
      <p className="max-w-2xl text-sm text-muted-foreground">Translate and review in Lectio. Manage the publishing schedule in Sastra.</p>
    </header>}
    {(canManage || link) && <section aria-label="Lectio project connection" className={settingsHref ? "space-y-3" : "space-y-3 rounded-xl border bg-card p-4"}>
      <h3 className="text-sm font-semibold">{link ? link.reviewRequired ? "Lectio · Review needed" : link.state === "linking" ? "Connecting to Lectio" : "Connected to Lectio" : "Lectio"}</h3>
      {!link && (connections.length ? <>
        <p className="text-sm text-muted-foreground">Connect this project to share translation progress and dates with Lectio.</p>
        {connections.length > 1 && <MappingSelect label="Lectio team" placeholder="Choose a team" value={connectionId}
          options={connections.map(c => ({ id: c.id, name: c.teamName }))} disabled={!!pending}
          onChange={id => { setConnectionId(id); setRemoteId(""); setPreview(null); setSetupOpen(false); }} />}
        <Button type="button" variant="outline" disabled={!connectionId || !!pending} onClick={() => void checkMatches()}>
          {pending === "create" ? "Creating Lectio project…" : "Connect to Lectio"}
        </Button>
      </> : <p className="text-sm text-muted-foreground">{canConfigure
        ? <Link className="underline underline-offset-4" href="/settings/lectio">Connect or resume a team in Lectio settings</Link>
        : "Ask a Sastra administrator to connect or resume a Lectio team."}</p>)}
      {link && <>
        <p className="text-sm text-muted-foreground">{link.reviewRequired ? "Confirm the workflow below to start syncing."
          : link.state === "linking" ? "Setup is in progress. Check again to see if the project is ready."
          : "This project shares translation progress and schedules with Lectio."}</p>
        <div className="flex flex-wrap gap-2">
          {settingsHref && <Button nativeButton={false} render={<Link href={settingsHref} />} variant="outline">Open Translation</Button>}
          {link.href && <Button nativeButton={false} render={<a href={link.href} target="_blank" rel="noopener noreferrer" />} variant="outline">Open in Lectio ↗</Button>}
          {canManage && !link.reviewRequired && <Button type="button" variant="outline" disabled={!!pending} onClick={() => work("sync", async () => {
            const result = await refreshLectioProject(projectId); if ("error" in result) throw new Error(result.error);
            router.refresh();
            if ("prepared" in result && result.prepared) await loadMapping();
            else toast.success("Translation progress synchronized");
          })}>{pending === "create" ? "Preparing workflow…" : pending === "sync" ? "Synchronizing…" : link.state === "linking" ? "Check progress" : "Sync now"}</Button>}
          {canManage && <Button type="button" variant="ghost" disabled={!!pending} onClick={() => setConfirmDisconnect(true)}>Disconnect</Button>}
        </div>
      </>}
    </section>}
    {!workflow && feedback}
    {link ? <>
      {canManage && link.href && !review && (!settingsHref || link.reviewRequired) ? <Button variant={link.reviewRequired ? "default" : "outline"} disabled={!!pending} onClick={() => work("mapping", loadMapping)}>{pending === "mapping" ? "Loading workflow…" : link.reviewRequired ? "Review mapping" : "Review workflow mapping"}</Button> : null}
      {confirmDisconnect ? <section className="space-y-3 rounded-lg border border-destructive/30 p-4" role="alert">
        <p className="text-sm">Disconnect this translation workflow? Sastra keeps its files, tasks, dates, and history. Translation tasks become editable here. Lectio keeps its project and translations.</p>
        <div className="flex gap-2"><Button variant="destructive" disabled={pending === "disconnect"} onClick={() => work("disconnect", async () => {
          const result = await disconnectLectioProject(projectId, { id: link.id, generation: link.generation }); if ("error" in result) throw new Error(result.error);
          setConfirmDisconnect(false); setPreview(null); setReview(null); setSetupOpen(false); setRemoteId(""); setMapping({}); setAdoptions({});
          toast.success("Project disconnected. Lectio will receive the change automatically."); router.refresh();
        })}>{pending === "disconnect" ? "Disconnecting…" : "Confirm disconnect"}</Button><Button variant="outline" onClick={() => setConfirmDisconnect(false)}>Cancel</Button></div>
      </section> : null}
      {review ? <section className="max-w-3xl space-y-4 rounded-xl border bg-card p-5"><h3 className="font-semibold">{link.reviewRequired ? "Review workflow mapping" : "Review changed workflow"}</h3>
        <p className="text-sm text-muted-foreground">{link.reviewRequired ? "Review the suggested stages. You can change any choice before connecting." : "Keep a stage to reuse its tasks and dates. A new stage creates new tasks. Previous tasks stay in project history."}</p>
        {stepFields}
        {link.reviewRequired && handoffField}
        {feedback}
        {guidance}
        <div className="flex flex-wrap gap-2"><Button aria-describedby={formId} disabled={!!pending || !!reason} onClick={() => work("save-mapping", async () => {
          const result = await updateLectioMapping(projectId, review.steps.map(s => ({ stepKey: s.key, phaseId: mapping[s.key] === "ignore" ? null : mapping[s.key] })), review.version, link.reviewRequired ? handoffPhaseId || null : undefined);
          if ("error" in result) throw new Error(result.error); setReview(null); toast.success(link.reviewRequired ? "Connected to Lectio" : "Workflow mapping updated"); router.refresh();
        })}>{pending === "save-mapping" ? "Updating workflow…" : link.reviewRequired ? "Confirm and connect" : "Confirm mapping"}</Button><Button variant="outline" onClick={() => setReview(null)}>Cancel</Button></div>
      </section> : null}
      {((!settingsHref && !link.reviewRequired) || link.lastError) && <div className="text-sm">
        {!link.reviewRequired && <p className="mt-1 text-muted-foreground">{link.lastAppliedAt ? `Last synchronized ${new Date(link.lastAppliedAt).toLocaleString()}` : "Waiting for the first complete workflow snapshot."}</p>}
        {link.lastError ? <p className="mt-2 text-destructive">Synchronization needs attention. Review the connection and workflow mapping, then retry.</p> : null}
        {snapshot?.allRequiredWorkComplete ? <p className="mt-2 font-medium text-success">Translation work is complete. Review the next publishing stage; the Sastra project remains open.</p> : null}</div>}
      {reopens.map(task => <section key={task.id} className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-warning/40 p-4">
        <div><h3 className="font-medium">{task.title}</h3><p className="text-sm text-muted-foreground">This work reopened in Lectio. Review any downstream work before changing the Sastra task.</p></div>
        {canManage ? <div className="flex gap-2">{(["reopen", "keep"] as const).map(decision => <Button key={decision} variant="outline" disabled={pending === task.id} onClick={() => work(task.id, async () => {
          const result = await resolveLectioReopen(projectId, task.id, decision, snapshot!.version); if ("error" in result) throw new Error(result.error); router.refresh();
        })}>{decision === "reopen" ? "Reopen Sastra task" : "Keep completed"}</Button>)}</div> : null}</section>)}
      {snapshot ? <div className="overflow-x-auto rounded-xl border"><table className="w-full text-left text-sm"><caption className="sr-only">Translation progress by document and workflow step</caption>
        <thead className="bg-muted/40"><tr><th className="min-w-48 p-3">Document</th>{snapshot.steps.map(s => <th className="min-w-32 p-3" key={s.key}>{s.name}</th>)}</tr></thead>
        <tbody>{snapshot.documents.map(doc => <tr key={doc.id} className="border-t"><th scope="row" className="p-3 font-medium"><a className="text-primary hover:underline" href={`${link.href}?documentId=${encodeURIComponent(doc.id)}`} target="_blank" rel="noopener noreferrer">{doc.name}</a><p className="mt-1 font-normal text-muted-foreground">{doc.sourceWordCount.toLocaleString()} words</p></th>
          {doc.steps.map(s => <td key={s.key} className="p-3 align-top"><span className={s.state === "completed" ? "text-success" : s.state === "active" ? "font-medium" : "text-muted-foreground"}>{s.state === "completed" ? "Complete" : s.state === "active" ? "In progress" : "Not started"}</span>
            {s.assigneeIds.length ? <p className="mt-1 text-xs text-muted-foreground">{s.assigneeIds.map(id => snapshot.people.find(p => p.id === id)?.name).filter(Boolean).join(", ")}</p> : null}</td>)}</tr>)}</tbody></table>
        {!snapshot.documents.length ? <p className="p-6 text-sm text-muted-foreground">Upload the first document in Lectio to see its translation stages here.</p> : null}</div> : null}
    </> : canManage && setupOpen ? <section className="max-w-3xl space-y-4 rounded-xl border bg-card p-5">
      <h3 className="font-semibold">Review the project connection</h3>
      <>
        {remoteId && !preview ? <Button className="ml-2" disabled={!connectionId || !!pending} variant="outline" onClick={() => void loadPreview()}>{pending === "preview" ? "Loading workflow…" : "Review the selected Lectio project"}</Button> : null}
        {preview ? <div className="space-y-4 border-t pt-4"><h4 className="font-medium">Match Lectio steps to Sastra stages</h4>
          <p className="text-sm text-muted-foreground">Review the suggestions for <strong className="break-words font-medium text-foreground">{preview.project.name}</strong>. You can change any choice. A stage finishes when all its steps finish. Choose “Keep only in Lectio” to skip creating a Sastra task.</p>
          {stepFields}
          <div className="space-y-2">{handoffField}
            <p className="text-xs text-muted-foreground">Choosing a stage creates one task per document there. New translation completions notify its coordinator and fill an empty deadline; existing dates stay as set.</p></div>
          <label className="flex items-start gap-3 text-sm pointer-coarse:min-h-11"><Checkbox className="mt-1" checked={deliverFiles} onCheckedChange={setDeliverFiles} /><span>Deliver completed translations to Sastra. Files attach to this project and its next-stage tasks. IDML sources deliver a DOCX translation; native IDML exports remain in Lectio.</span></label>
          {existingUnits.length && preview.documents.length ? <fieldset className="space-y-3"><legend className="text-sm font-medium">Reuse existing project units</legend>
            <p className="text-sm text-muted-foreground">Choose an existing unit for each matching document, or create a new one. A single existing task in each mapped stage is reused with its dates, comments, time, and financial history. Lectio takes over its progress and assignment. Ambiguous task matches require review.</p>
            {preview.documents.map(doc => <div key={doc.id} className="grid gap-2 sm:grid-cols-2"><Label htmlFor={`adopt-${doc.id}`}>{doc.name}</Label><select id={`adopt-${doc.id}`} className={selectClass} value={adoptions[doc.id] || ""} onChange={e => setAdoptions(old => ({ ...old, [doc.id]: e.target.value }))}><option value="">Create a new unit</option>{existingUnits.filter(u => adoptions[doc.id] === u.id || !Object.values(adoptions).includes(u.id)).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>)}
          </fieldset> : null}
          <p className="rounded-lg bg-muted/40 p-3 text-sm">{preview.documents.length === 1 ? "1 document" : `${preview.documents.length} documents`} will connect. Dates and project status stay the same. No one gets notified about past work.</p>
          {feedback}
          {guidance}
          <Button aria-describedby={formId} disabled={!!pending || !!reason} onClick={linkProject}>{pending === "link" ? "Connecting workflow…" : "Confirm mapping and connect"}</Button>
        </div> : null}
      </>
    </section> : !canManage ? <p className="text-sm text-muted-foreground">This project has no connected translation workflow yet.</p> : null}
    {configureOpen && <Dialog open onOpenChange={setConfigureOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>Set up connected projects</DialogTitle>
          <DialogDescription>Save a mapping for this team, then review the project connection.</DialogDescription>
        </DialogHeader>
        <SetupSettings connectionId={connectionId} onSaved={version => { setConfigureOpen(false); void checkMatches(version); }} />
      </DialogContent>
    </Dialog>}
    {matches.open && <ProjectMatchDialog {...matches.dialog} templateId={phases.find(p => p.templateId)?.templateId ?? undefined} projectKind={projectKind}
      onConfigure={canConfigure ? () => { matches.close(); setConfigureOpen(true); } : undefined}
      teamName={connections.find(c => c.id === connectionId)?.teamName || ""} onRetry={() => void checkMatches()} onConfirm={choice => {
        matches.close();
        if (choice.type === "existing") {
          setSetupOpen(true); setPreview(null); setRemoteId(choice.projectId); void loadPreview(choice.projectId);
        } else void work("create", async () => {
          const result = await createLectioProjectForReview(projectId, connectionId, String(choice.mapping.version));
          if ("error" in result) throw new Error(result.error);
          setSetupOpen(false); setPreview(null);
          // The durable request can finish in the background even if the user leaves this view.
          try {
            const progress = await refreshLectioProject(projectId);
            if ("prepared" in progress && progress.prepared) await loadMapping();
            else if ("error" in progress) toast.info("Creation requested. Check progress to finish the connection.");
          } finally { router.refresh(); }
        });
      }} />}
  </div>;
}
