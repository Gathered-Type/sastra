import "server-only";

import { addDays } from "date-fns";
import { asc, eq, inArray, sql } from "drizzle-orm";

import type { Db } from "@/lib/db";
import {
  phaseTemplates,
  phases,
  projectMembers,
  projectRoles,
  taskTemplates,
  tasks,
  units,
} from "@/lib/db/schema";
import type { ProposedPlan, ProposedTask } from "@/lib/ai/types";

/** The transaction handle drizzle passes to db.transaction(...). */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

type Unit = { id: string; name: string };
type PlanTask = {
  name: string;
  description?: string | null;
  isPerUnit?: boolean;
  offsetDays?: number | null;
  sourceTaskTemplateId?: string;
  assignedTo?: string | null;
};

// Bound each statement even when a stage expands across hundreds of chapters.
const INSERT_BATCH = 500;

async function insertUnits(tx: Tx, projectId: string, names?: string[]) {
  const rows = (names ?? []).map(name => name.trim()).filter(Boolean)
    .map((name, orderIndex) => ({ projectId, name, orderIndex }));
  const created = [];
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const batch = await tx.insert(units).values(rows.slice(i, i + INSERT_BATCH))
      .returning({ id: units.id, name: units.name, orderIndex: units.orderIndex });
    created.push(...batch);
  }
  return created.sort((a, b) => a.orderIndex - b.orderIndex);
}

function proposedTask({ name, description, offsetDays, isPerUnit }: ProposedTask): PlanTask {
  return { name, description, offsetDays, isPerUnit };
}

async function insertPhaseTasks(
  tx: Tx,
  phase: { projectId: string; phaseId: string; start: Date; createdBy?: string },
  unitRows: Unit[],
  templates: PlanTask[]
) {
  type TaskInput = Pick<typeof tasks.$inferInsert,
    "unitId" | "title" | "description" | "assignedTo" | "sourceTaskTemplateId" | "dueDate" | "orderIndex">;
  const batch: TaskInput[] = [];

  // Send one parameter for the varying fields instead of constructing a
  // full SQL values list with every default column repeated for each task.
  async function flush() {
    await tx.execute(sql`
      insert into ${tasks} (project_id, phase_id, created_by, unit_id, title, description,
        assigned_to, source_task_template_id, due_date, order_index, status, priority)
      select ${phase.projectId}, ${phase.phaseId}, ${phase.createdBy ?? null},
        "unitId", title, description, "assignedTo", "sourceTaskTemplateId", "dueDate", "orderIndex",
        'todo', 'medium'
      from jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) as input(
        "unitId" uuid, title text, description text, "assignedTo" text,
        "sourceTaskTemplateId" uuid, "dueDate" date, "orderIndex" integer
      )
    `);
    batch.length = 0;
  }

  let orderIndex = 0;
  for (const task of templates) {
    const dueDate = ymd(addDays(phase.start, task.offsetDays ?? 0));
    // A per-unit task without chapters still creates one project-wide task.
    for (const unit of task.isPerUnit && unitRows.length ? unitRows : [null]) {
      batch.push({
        sourceTaskTemplateId: task.sourceTaskTemplateId,
        assignedTo: task.assignedTo,
        unitId: unit?.id,
        title: unit ? `${task.name} — ${unit.name}` : task.name,
        description: task.description,
        dueDate,
        orderIndex: orderIndex++,
      });
      if (batch.length === INSERT_BATCH) await flush();
    }
  }
  if (batch.length) await flush();
}

/**
 * Materialize a plan template into a project's real phases + tasks. Per-unit task
 * templates fan out one task per chapter/unit; others become a single
 * project-wide task. Due dates are computed from each phase's start + the task's
 * offset; phases run sequentially using their default durations.
 */
export async function materializePlan(
  tx: Tx,
  opts: {
    projectId: string;
    planTemplateId: string;
    unitNames?: string[];
    startDate?: Date;
    createdBy?: string;
  }
) {
  const start = opts.startDate ?? new Date();

  const unitRows = await insertUnits(tx, opts.projectId, opts.unitNames);
  const pts = await tx
    .select()
    .from(phaseTemplates)
    .where(eq(phaseTemplates.planTemplateId, opts.planTemplateId))
    .orderBy(asc(phaseTemplates.orderIndex));

  if (!pts.length) return;
  const templates = await tx.select().from(taskTemplates)
    .where(inArray(taskTemplates.phaseTemplateId, pts.map(pt => pt.id)))
    .orderBy(asc(taskTemplates.orderIndex));
  const tasksByPhase = Map.groupBy(templates, task => task.phaseTemplateId);

  let phaseStart = start;

  for (const pt of pts) {
    const phaseDue = pt.defaultDurationDays
      ? addDays(phaseStart, pt.defaultDurationDays)
      : null;

    const [phaseRow] = await tx
      .insert(phases)
      .values({
        projectId: opts.projectId,
        name: pt.name,
        orderIndex: pt.orderIndex,
        color: pt.color,
        startDate: ymd(phaseStart),
        dueDate: phaseDue ? ymd(phaseDue) : null,
        sourcePhaseTemplateId: pt.id,
      })
      .returning({ id: phases.id });

    await insertPhaseTasks(tx, {
      projectId: opts.projectId, phaseId: phaseRow.id, start: phaseStart, createdBy: opts.createdBy,
    }, unitRows, (tasksByPhase.get(pt.id) ?? []).map(task => ({
      name: task.name,
      description: task.description,
      isPerUnit: task.isPerUnit,
      offsetDays: task.defaultOffsetDays,
      sourceTaskTemplateId: task.id,
    })));
    if (phaseDue) phaseStart = phaseDue;
  }
}

/**
 * Materialize an AI-generated ProposedPlan (JSON) into real phases + tasks,
 * with per-unit fan-out across the suggested chapters. Mirrors materializePlan
 * but reads from the in-memory plan rather than template tables.
 */
export async function materializeAiPlan(
  tx: Tx,
  opts: {
    projectId: string;
    plan: ProposedPlan;
    startDate?: Date;
    createdBy?: string;
  }
) {
  const start = opts.startDate ?? new Date();

  const unitRows = await insertUnits(tx, opts.projectId, opts.plan.suggestedUnits);

  let phaseStart = start;
  for (let pi = 0; pi < opts.plan.phases.length; pi++) {
    const ph = opts.plan.phases[pi];
    const phaseDue = ph.durationDays
      ? addDays(phaseStart, ph.durationDays)
      : null;

    const [phaseRow] = await tx
      .insert(phases)
      .values({
        projectId: opts.projectId,
        name: ph.name,
        orderIndex: pi,
        startDate: ymd(phaseStart),
        dueDate: phaseDue ? ymd(phaseDue) : null,
      })
      .returning({ id: phases.id });

    await insertPhaseTasks(tx, {
      projectId: opts.projectId, phaseId: phaseRow.id, start: phaseStart, createdBy: opts.createdBy,
    }, unitRows, ph.tasks.map(proposedTask));
    if (phaseDue) phaseStart = phaseDue;
  }
}

/**
 * Materialize an AI ProposedPlan into an EXISTING project (the pipeline wizard).
 * Reuses the project's chapters if it has any (else creates from suggestedUnits),
 * APPENDS phases after any existing ones, writes each phase's coordinator role +
 * duration, and auto-assigns every task to the project member holding that
 * stage's role (so the per-book coordinator is applied across all chapters).
 */
export async function materializeAiPlanIntoProject(
  tx: Tx,
  opts: {
    projectId: string;
    plan: ProposedPlan;
    startDate?: Date;
    createdBy?: string;
  }
) {
  const { projectId, plan } = opts;

  // Units: reuse existing, else create from the plan's chapter list.
  const existingUnits = await tx
    .select({ id: units.id, name: units.name })
    .from(units)
    .where(eq(units.projectId, projectId))
    .orderBy(asc(units.orderIndex));
  const unitRows = existingUnits.length
    ? existingUnits
    : await insertUnits(tx, projectId, plan.suggestedUnits);

  // Append after existing phases; anchor at the project start / last phase due.
  const existing = await tx
    .select({ orderIndex: phases.orderIndex, dueDate: phases.dueDate })
    .from(phases)
    .where(eq(phases.projectId, projectId))
    .orderBy(asc(phases.orderIndex));
  const startOrder = existing.length
    ? Math.max(...existing.map((p) => p.orderIndex)) + 1
    : 0;
  const lastDue = existing
    .map((p) => p.dueDate)
    .filter((d): d is string => !!d)
    .sort()
    .at(-1);
  let phaseStart = opts.startDate ?? (lastDue ? new Date(lastDue) : new Date());

  // Role → {id, default duration}; role → coordinator user.
  const roleRows = await tx
    .select({
      id: projectRoles.id,
      key: projectRoles.key,
      dur: projectRoles.defaultDurationDays,
    })
    .from(projectRoles);
  const roleByKey = new Map(roleRows.map((r) => [r.key, r]));
  const memberRows = await tx
    .select({ userId: projectMembers.userId, roleKey: projectRoles.key })
    .from(projectMembers)
    .innerJoin(projectRoles, eq(projectRoles.id, projectMembers.projectRoleId))
    .where(eq(projectMembers.projectId, projectId));
  const userByRole = new Map<string, string>();
  for (const m of memberRows) {
    if (!userByRole.has(m.roleKey)) userByRole.set(m.roleKey, m.userId);
  }

  for (let pi = 0; pi < plan.phases.length; pi++) {
    const ph = plan.phases[pi];
    const role = ph.roleKey ? roleByKey.get(ph.roleKey) : undefined;
    const durationDays = ph.durationDays ?? role?.dur ?? null;
    const phaseDue = durationDays ? addDays(phaseStart, durationDays) : null;

    const [phaseRow] = await tx
      .insert(phases)
      .values({
        projectId,
        name: ph.name,
        orderIndex: startOrder + pi,
        projectRoleId: role?.id ?? null,
        durationDays,
        startDate: ymd(phaseStart),
        dueDate: phaseDue ? ymd(phaseDue) : null,
      })
      .returning({ id: phases.id });

    await insertPhaseTasks(tx, {
      projectId, phaseId: phaseRow.id, start: phaseStart, createdBy: opts.createdBy,
    }, unitRows, ph.tasks.map(task => {
      const key = task.roleKey ?? ph.roleKey;
      return { ...proposedTask(task), assignedTo: key ? userByRole.get(key) ?? null : null };
    }));
    if (phaseDue) phaseStart = phaseDue;
  }
}
