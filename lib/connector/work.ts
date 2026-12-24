import "server-only";

import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import { db } from "@/lib/db";
import { setProjectDueDate, updateProjectSchedule } from "@/lib/schedule/actions";
import { blockers, projects, licenseObligations, phases, projectMembers, projectRoles, projectUpdates, recurringTasks, taskComments,
  taskDependencies, tasks, units, user } from "@/lib/db/schema";
import { bulkCreateEpisodes, renameEpisode, setEpisodeOwner, setEpisodeSchedule, setEpisodeStatus } from "@/lib/episodes/actions";
import { completeProject, reopenProject, updateProjectKind, updateProjectStatus, updateProjectTitle } from "@/lib/projects/actions";
import { addProjectMember, removeProjectMember } from "@/lib/projects/member-actions";
import { updatePhaseDates } from "@/lib/projects/phase-actions";
import { postProjectUpdate } from "@/lib/projects/status-actions";
import { addTaskComment } from "@/lib/tasks/comment-actions";
import { deleteTask, moveTaskToProject, setTaskDependencies, setTaskNextUp } from "@/lib/tasks/actions";
import { logTime } from "@/lib/tasks/time-actions";
import { createRecurringTask, setRecurringTaskActive } from "@/lib/tasks/recurring-actions";
import type { workChange } from "./change-input";
import { describe, requireRow, resolveProject, showPerson, type Approved, type Review } from "./change-review";
import { RequestError } from "./operations";

export async function projectWork(slug: string, taskId?: string) {
  const project = await resolveProject(slug);
  const id = project.id;
  if (taskId) {
    const [task] = await db.select({ id: tasks.id, title: tasks.title, description: tasks.description, status: tasks.status,
      phaseId: tasks.phaseId, unitId: tasks.unitId, assignedTo: tasks.assignedTo, dueDate: tasks.dueDate, nextUp: tasks.isNextUp })
      .from(tasks).where(and(eq(tasks.projectId, id), eq(tasks.id, taskId)));
    requireRow(task);
    const comments = await db.select({ id: taskComments.id, author: user.name, content: taskComments.content,
      posted: taskComments.createdAt }).from(taskComments).leftJoin(user, eq(user.id, taskComments.userId))
      .where(eq(taskComments.taskId, taskId)).orderBy(desc(taskComments.createdAt)).limit(30);
    const dependsOn = await db.select({ id: tasks.id, title: tasks.title }).from(taskDependencies)
      .innerJoin(tasks, eq(tasks.id, taskDependencies.dependsOnTaskId))
      .where(and(eq(taskDependencies.taskId, taskId), eq(tasks.projectId, id)));
    return { project, task, dependsOn, comments };
  }
  const [roles, members, stages, chapters, recurring, updates, openBlockers, [schedule]] = await Promise.all([
    db.select({ id: projectRoles.id, label: projectRoles.label }).from(projectRoles).orderBy(projectRoles.label),
    db.select({ membershipId: projectMembers.id, memberId: user.id, name: user.name, roleId: projectMembers.projectRoleId })
      .from(projectMembers).innerJoin(user, eq(projectMembers.userId, user.id)).where(eq(projectMembers.projectId, id)),
    db.select({ id: phases.id, name: phases.name, startDate: phases.startDate, dueDate: phases.dueDate })
      .from(phases).where(eq(phases.projectId, id)).orderBy(phases.orderIndex),
    db.select({ id: units.id, name: units.name, status: units.status, scheduled: units.scheduledDate }).from(units)
      .where(eq(units.projectId, id)).orderBy(units.orderIndex).limit(200),
    db.select({ id: recurringTasks.id, title: recurringTasks.title, active: recurringTasks.isActive,
      frequency: recurringTasks.frequency, assigneeId: recurringTasks.assigneeId, anchorDate: recurringTasks.anchorDate })
      .from(recurringTasks).where(eq(recurringTasks.projectId, id)).limit(100),
    db.select({ body: projectUpdates.body, posted: projectUpdates.createdAt, author: user.name }).from(projectUpdates)
      .leftJoin(user, eq(projectUpdates.userId, user.id)).where(eq(projectUpdates.projectId, id))
      .orderBy(desc(projectUpdates.createdAt)).limit(15),
    db.select({ type: blockers.type, title: blockers.title, severity: blockers.severity, detectedAt: blockers.detectedAt })
      .from(blockers).where(and(eq(blockers.projectId, id), eq(blockers.isResolved, false))).limit(100),
    db.select({ startDate: projects.startDate, estimatedDurationMonths: projects.estimatedDurationMonths,
      lastHealthCheck: projects.healthComputedAt }).from(projects).where(eq(projects.id, id)),
  ]);
  return { project, roles, members, stages, chapters, recurring, updates, openBlockers, schedule };
}

export async function prepareWork(input: z.infer<typeof workChange>, actorId: string, review: Review): Promise<Approved> {
  const project = await resolveProject(input.project, review);
  const { id } = project;
  const c = input.change;
  describe(c, review);
  if ("taskId" in c) {
    const [task] = await db.select().from(tasks).where(and(eq(tasks.id, c.taskId), eq(tasks.projectId, id)));
    review.show("Task", requireRow(task).title);
    review.track(task);
  }
  switch (c.type) {
    case "schedule_project": {
      const [prior] = await db.select({ start: projects.startDate, duration: projects.estimatedDurationMonths })
        .from(projects).where(eq(projects.id, id));
      review.show("Previous schedule", (prior.start ?? "No start") + " · " + (prior.duration ?? "No estimate") + ". Task and stage dates stay in place.");
      return () => updateProjectSchedule(id, c);
    }
    case "project_due_date":
      review.show("Current due date", (project.dueDate ?? "None") + ". Agreement deadlines stay in place.");
      return () => setProjectDueDate(id, c.dueDate);
    case "create_episodes": {
      const current = await db.select({ id: units.id }).from(units).where(eq(units.projectId, id)).orderBy(units.id);
      review.track(current);
      review.show("Current episodes", String(current.length) + ". The new episodes will include their workflow tasks.");
      return () => bulkCreateEpisodes(id, c);
    }
    case "episode_owner": case "episode_status": case "episode_schedule": case "rename_episode": {
      const [episode] = await db.select().from(units).where(and(eq(units.id, c.episodeId), eq(units.projectId, id)));
      review.show("Episode", requireRow(episode).name + " · " + episode.status + " · " + (episode.scheduledDate ?? "Unscheduled"));
      review.track(episode);
      if (c.type === "episode_owner") {
        if (c.memberId) await showPerson(c.memberId, review);
        return () => setEpisodeOwner(c.episodeId, c.memberId);
      }
      if (c.type === "episode_status") {
        review.show("Effect", "Update the Sastra record. Milestones may trigger invoice reminders. Nothing is posted externally.");
        return () => setEpisodeStatus(c.episodeId, c.status);
      }
      if (c.type === "rename_episode") return () => renameEpisode(c.episodeId, c.title);
      return () => setEpisodeSchedule(c.episodeId, c.date);
    }
    case "rename_project": return () => updateProjectTitle(id, c.title);
    case "project_type":
      review.show("Current type", project.kind + ". Changing type resets the video production mode.");
      return () => updateProjectKind(id, c.kind);
    case "project_status": {
      review.show("Current status", project.status);
      const status = c.status;
      if (status === project.status) throw new RequestError("The project already has this status.");
      if (project.status === "completed") {
        if (status !== "active") throw new RequestError("Reopen this completed project as active first.");
        return () => reopenProject(id);
      }
      if (status === "completed") {
        review.show("Effect", "May create invoice tasks and notify teammates. No invoice will be sent.");
        return () => completeProject(id);
      }
      return () => updateProjectStatus(id, status);
    }
    case "post_update": return () => postProjectUpdate(id, project.slug, c.body);
    case "add_member": {
      await showPerson(c.memberId, review);
      const [role] = await db.select().from(projectRoles).where(eq(projectRoles.id, c.roleId));
      review.show("Project role", requireRow(role).label + ". Adds project and chat access.");
      return () => addProjectMember(id, c.memberId, c.roleId);
    }
    case "remove_role": {
      const [member] = await db.select({ name: user.name, role: projectRoles.label, userId: user.id })
        .from(projectMembers).innerJoin(projectRoles, eq(projectRoles.id, projectMembers.projectRoleId))
        .innerJoin(user, eq(user.id, projectMembers.userId))
        .where(and(eq(projectMembers.id, c.membershipId), eq(projectMembers.projectId, id)));
      review.show("Remove role", requireRow(member).name + " · " + member.role + ". Project access stays in place.");
      review.track(member);
      return () => removeProjectMember(c.membershipId);
    }
    case "schedule_phase": {
      const [stage] = await db.select().from(phases).where(and(eq(phases.projectId, id), eq(phases.id, c.phaseId)));
      if (c.dueDate < c.startDate) throw new RequestError("Check the stage dates.");
      review.show("Stage", requireRow(stage).name + " · " + [stage.startDate, stage.dueDate].join(" – "));
      review.track(stage);
      return () => updatePhaseDates(c.phaseId, c);
    }
    case "comment": return () => addTaskComment(c.taskId, c.body);
    case "log_time": return () => logTime(c);
    case "move_task": {
      const dest = await resolveProject(c.destination);
      review.track(dest);
      review.show("Move to", dest.title + ". Project-specific stage and unit links may be cleared.");
      return () => moveTaskToProject(c.taskId, { projectId: dest.id });
    }
    case "remove_task":
      review.show("Permanent deletion", "Remove this task and its comments. This cannot be undone.");
      return () => deleteTask(c.taskId);
    case "next_up": return () => setTaskNextUp(c.taskId, c.enabled);
    case "replace_dependencies": {
      const edges = await db.select({ task: taskDependencies.taskId, predecessor: taskDependencies.dependsOnTaskId })
        .from(taskDependencies).innerJoin(tasks, eq(tasks.id, taskDependencies.taskId))
        .where(eq(tasks.projectId, id)).orderBy(taskDependencies.taskId, taskDependencies.dependsOnTaskId);
      const old = edges.filter(e => e.task === c.taskId).map(e => e.predecessor);
      const ids = [...new Set([...old, ...c.dependsOnIds])];
      const choices = await db.select({ id: tasks.id, title: tasks.title }).from(tasks)
        .where(and(inArray(tasks.id, ids), eq(tasks.projectId, id))).orderBy(tasks.id);
      if (choices.length !== ids.length) throw new RequestError("Choose tasks from this project only.");
      const reachable = new Set(c.dependsOnIds);
      for (const item of reachable) {
        if (item === c.taskId) throw new RequestError("These dependencies form a cycle.");
        for (const edge of edges) if (edge.task === item) reachable.add(edge.predecessor);
      }
      const names = (ids: string[]) => choices.filter(t => ids.includes(t.id)).map(t => t.title).join(", ") || "None";
      review.show("Prerequisites", names(old) + " → " + names(c.dependsOnIds));
      review.track(edges);
      return () => setTaskDependencies(c.taskId, [...new Set(c.dependsOnIds)]);
    }
    case "recurring_task": {
      const assigneeId = c.assigneeId ?? actorId;
      if (c.endDate && c.endDate < c.anchorDate) throw new RequestError("Check the recurrence dates.");
      await showPerson(assigneeId, review);
      return () => createRecurringTask({ ...c, assigneeId, projectId: id, priority: "medium" });
    }
    case "set_recurring_active": {
      const [rule] = await db.select({ title: recurringTasks.title, updated: recurringTasks.updatedAt })
        .from(recurringTasks).leftJoin(licenseObligations, eq(licenseObligations.recurringTaskId, recurringTasks.id))
        .where(and(eq(recurringTasks.projectId, id), eq(recurringTasks.id, c.ruleId), isNull(licenseObligations.id)));
      review.show("Recurring task", requireRow(rule).title);
      review.track(rule);
      return () => setRecurringTaskActive(c.ruleId, c.active);
    }
  }
}
