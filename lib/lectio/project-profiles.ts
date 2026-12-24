import { IntegrationError, type StageMapping } from "./protocol/contract";
import { parseProfile, type SetupProfile } from "./protocol/profile";

export type MappingOption = Pick<SetupProfile, "version" | "planTemplateId" | "kind" | "deliverFiles"> & {
  templateName: string;
  workflowName: string;
};

export type MappingChange = { revision: number } & (
  | { type: "save"; editing: number | null; makeDefault: boolean; profile: SetupProfile; automatic: boolean }
  | { type: "remove"; editing: number }
);

// The top-level profile stays compatible with Lectio and existing single-mapping connections.
export function projectProfiles(raw: Record<string, unknown>) {
  const profiles: SetupProfile[] = [];
  if (raw.version !== undefined) profiles.push(parseProfile(raw));
  if (Array.isArray(raw.alternatives)) profiles.push(...raw.alternatives.map(parseProfile));
  return { profiles, revision: Number(raw.mappingRevision ?? raw.version ?? 0) };
}

function changed() {
  return new IntegrationError("mapping_changed", "The saved mappings changed. Reload and choose a mapping again.", 409);
}

export function changeProjectProfiles(raw: Record<string, unknown>, change: MappingChange) {
  const { profiles, revision } = projectProfiles(raw);
  if ((change.type !== "save" && change.type !== "remove") || change.revision !== revision) throw changed();
  const index = profiles.findIndex(p => p.version === change.editing);
  if (change.editing !== null && index < 0) throw changed();
  const next = revision + 1;
  let publish: SetupProfile | null = null;
  if (change.type === "remove") {
    if (index < 1) throw new IntegrationError("default_required", "Choose another default before removing this mapping.");
    profiles.splice(index, 1);
  } else {
    const saved = { ...parseProfile(change.profile), version: next };
    if (profiles.some((p, i) => i !== index && p.planTemplateId === saved.planTemplateId && p.teamWorkflowId === saved.teamWorkflowId)) {
      throw new IntegrationError("duplicate_mapping", "This template and workflow already have a mapping. Edit that mapping instead.");
    }
    if (index >= 0) profiles.splice(index, 1);
    if (!profiles.length || index === 0 || change.makeDefault === true) {
      profiles.unshift(saved);
      publish = saved;
    } else {
      profiles.splice(index < 0 ? profiles.length : index, 0, saved);
    }
  }
  const [primary, ...alternatives] = profiles;
  return { stored: { ...raw, ...primary, alternatives, mappingRevision: next }, publish };
}

export function selectedProfile(raw: Record<string, unknown>, version: string | null) {
  const { profiles } = projectProfiles(raw);
  const profile = version === null && profiles.length === 1
    ? profiles[0] : profiles.find(p => String(p.version) === version);
  if (!profile) throw changed();
  return profile;
}

export function suggestedMapping(options: MappingOption[], templateId?: string, kind?: string | null) {
  return options.find(p => p.planTemplateId === templateId) ?? options.find(p => p.kind === kind) ?? options[0];
}

type ProjectPhase = { id: string; name: string; sourcePhaseTemplateId: string | null };
type TemplatePhase = { id: string; name: string; planTemplateId: string };

const phaseAliases = [["editing", "first edit"], ["proofreading", "proofread"]];
function phaseByName(name: string, phases: ProjectPhase[]) {
  const normalized = name.trim().toLowerCase();
  const exact = phases.filter(p => p.name.trim().toLowerCase() === normalized);
  if (exact.length) return exact.length === 1 ? exact[0].id : undefined;
  const aliases = phaseAliases.find(group => group.includes(normalized));
  const matches = phases.filter(p => aliases?.includes(p.name.trim().toLowerCase()));
  return matches.length === 1 ? matches[0].id : undefined;
}

type MappingSource = { selected: SetupProfile } | { profiles: SetupProfile[]; kind: string | null };

// Projects can predate template tracking. Never infer a match from the order of steps.
export function suggestProjectPhases(source: MappingSource,
  steps: { key: string; name: string; templateKey: string | null }[], phases: ProjectPhase[], templates: TemplatePhase[]) {
  const templateIds = new Set(phases.map(p => p.sourcePhaseTemplateId));
  const planIds = new Set(templates.filter(t => templateIds.has(t.id)).map(t => t.planTemplateId));
  const candidates = "selected" in source ? [source.selected] : source.profiles.filter(p =>
    (!source.kind || p.kind === source.kind) && (!planIds.size || planIds.has(p.planTemplateId)));

  function match(id: string) {
    const linked = phases.filter(p => p.sourcePhaseTemplateId === id);
    if (linked.length) return linked.length === 1 ? linked[0].id : undefined;
    const template = templates.find(t => t.id === id);
    return template && phaseByName(template.name, phases);
  }
  const mapping = steps.flatMap<StageMapping>(step => {
    const choices = candidates.flatMap(profile => profile.stageMap.filter(m => m.stepKey === step.templateKey));
    if (choices.length > 1) return [];
    const saved = choices[0];
    const phaseId = !saved ? phaseByName(step.name, phases) : saved.phaseId === null ? null : match(saved.phaseId);
    return phaseId === undefined ? [] : [{ stepKey: step.key, phaseId }];
  });
  // Only an explicitly selected creation profile can preselect a handoff that creates tasks.
  const handoff = "selected" in source && source.selected.handoffPhaseTemplateId;
  const targets = handoff ? phases.filter(p => p.sourcePhaseTemplateId === handoff) : [];
  return { mapping, handoffPhaseId: targets.length === 1 ? targets[0].id : null };
}
