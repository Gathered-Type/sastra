import { isEpisodicKind } from "@/lib/projects/kinds";
import { isBookProjectKind } from "@/lib/projects/print-funding";
import { plural } from "./steps";

export type ProjectGuideStep = {
  title: string;
  instruction: string;
  destination: string;
  href: string;
  /** Only skip ahead on evidence in saved records. Browsing never completes work. */
  recorded?: boolean;
  request?: string;
};

export type ProjectPath = {
  key: string;
  title: string;
  fact: string;
  steps: ProjectGuideStep[];
  start: number;
};

export type ProjectFacts = {
  slug: string;
  kind: string | null;
  status: string;
  printFundingStatus?: string;
  canPlan: boolean;
  people: number;
  open: number;
  mine: number;
  unassigned: number;
  undated: number;
  taskCount: number;
  management?: {
    hasBudget?: boolean;
    costs: number;
    agreements: string | null;
    mou: string | null;
    license: string | null;
    copyright: boolean;
    quotes: boolean;
    selectedCopies: number | null;
    shipping: boolean;
    reviewedPrice: boolean;
    reprint: boolean;
  };
};

export function projectPaths(f: ProjectFacts): ProjectPath[] {
  const base = `/projects/${f.slug}`;
  const paths: ProjectPath[] = [];
  function add(key: string, title: string, fact: string, steps: ProjectGuideStep[]) {
    const next = steps.findIndex(s => !s.recorded);
    paths.push({ key, title, fact, steps, start: next < 0 ? 0 : next });
  }
  const step = (title: string, instruction: string, destination: string, suffix: string, recorded?: boolean, request?: string) =>
    ({ title, instruction, destination, href: base + suffix, recorded, request });
  const closed = ["completed", "cancelled"].includes(f.status);
  const m = f.management;
  const episodic = isEpisodicKind(f.kind);
  const book = isBookProjectKind(f.kind) && f.printFundingStatus !== "not_required";
  const work = plural(f.open, "open task");
  if (closed) {
    add("history", "Review the project record", f.status === "completed" ? "Completed project" : "Cancelled project", [
      step("Read the project record", "Check recent activity and the final project details.", "Open record", "#record"),
      step("Find the files", "Look through project resources for the files you need.", "Open resources", "#resources"),
      ...(m?.reprint && !episodic ? [step("Check the reprint", "Use the reprint’s own tasks, quotes and funding.", "Open Print", "/print")] : []),
    ]);
    return paths;
  }

  if (f.canPlan) {
    add("plan", "Set up the work", `${plural(f.people, "team role")} · ${work}`, [
      step("Choose the team", "Add the people doing the work and choose their project roles.", "Open People", "/members", f.people > 0,
        m ? "Check this project’s team. Ask which person and role to add, then prepare the change for my review." : undefined),
      step("Build the task list", "Add the work that still needs doing. Check existing tasks first to avoid duplicates.", "Open Tasks", "/tasks", f.taskCount > 0,
        "Read the saved tasks. Help me add missing work one task at a time, with a preview before saving."),
      step("Assign the work", f.unassigned ? `${plural(f.unassigned, "open task")} without an owner. Choose someone for each one.` : "Check who owns each open task.", "Review tasks", "/tasks", f.taskCount > 0 && !f.unassigned,
        "Find open tasks without an owner. Ask me who should take each one and prepare assignments for review."),
      step("Check the schedule", f.undated ? `${plural(f.undated, "open task")} without a due date. Start with the first deadline.` : "Review dates and dependencies before the team starts.", "Check schedule", "/tasks", f.taskCount > 0 && !f.undated,
        "Check this project’s schedule and help me set missing task dates. Ask before proposing a date."),
    ]);
  }
  add("tasks", "Work through my tasks", `${f.mine} assigned to me · ${work}`, [
    step("Find my next task", "Open your assigned work. Check the due date and whether another task must finish first.", "Open Tasks", "/tasks", false,
      "Look at my open tasks on this project. Show me one next action and flag any dependencies you can verify."),
    step("Check the details", "Read the task description and files. Ask in project chat if you need a decision.", "Open Chat", "/chat", false,
      "Help me write a short project chat message about a blocker. Ask for the missing details first."),
    step("Update progress", "Open the task and choose its current status. Leave a comment if someone else needs to act.", "Update a task", "/tasks", false,
      "Find my tasks on this project. Ask which task and status I mean, then prepare that update for review."),
  ]);
  if (episodic) {
    const label = f.kind === "podcast" ? "episode" : "video";
    add("episodes", `Work on a ${label}`, "Production stages and handoff", [
      step(`Find the ${label}`, `Open the ${label} list and choose the one you are working on.`, "Open production", "/episodes"),
      step("Check the stage", "Review the current stage and identify who needs to act next.", "Review stages", "/episodes"),
      step("Coordinate the handoff", "Check the next task and agree on a due date with its owner.", "Open Tasks", "/tasks"),
    ]);
  }
  if (!m) return paths;
  add("rights", "Check rights and agreements", m.agreements === "mou_only" ? "MoU only" : m.agreements === "license_only" ? "License only" : m.agreements ? "MoU and license" : "Check which agreements apply", [
    step("Check the agreement type", "Use the source document to confirm whether the project needs an MoU, a license or both.", "Open Rights & MOUs", "/rights", !!m.agreements),
    ...(m.agreements !== "license_only" ? [step("Review the MoU", "Check the holder, status and dates against the agreement. Record a signature only if you have it.", "Review MoU", "/rights#rights-mou", m.mou === "signed" || m.mou === "not_needed")] : []),
    ...(m.agreements !== "mou_only" ? [step("Review the license", "Confirm the permitted formats, territory and dates against the license.", "Review license", "/rights#rights-license", m.license === "signed" || m.license === "not_needed",
      "Read the saved rights record and walk me through any missing license details. Use only terms I supply for changes.")] : []),
    step("Check copyright", "Compare the saved notice with the exact wording supplied by the rights holder.", "Open copyright", "/rights#rights-copyright", m.copyright,
      "Check the saved copyright notice. Ask me for exact wording before preparing any change."),
    step("Track obligations", "Check reporting dates, required copies and other commitments in the signed documents.", "Review obligations", "/rights#obligations", false,
      "List this project’s obligations. Help me record one missing obligation using the exact wording I provide."),
  ]);

  const printStep = step("Review printing", "Compare quantities and select a planning price if this project will be printed.", "Compare estimates", "/print#print-budget-estimate", !!m.selectedCopies || m.reviewedPrice);
  const shippingStep = step("Check shipping", "Review freight and handling for the selected quantity. Confirm the total before using it in the budget.", "Review shipping", "/print#print-budget-estimate", m.shipping,
    "Show the shipping estimate for the selected quantity on this book’s main budget. If shipping is missing, prepare it for my review.");
  const hasBudget = m.hasBudget ?? m.costs > 0;
  add("budget", "Prepare a quotation", `${plural(m.costs, "priced cost line")} in the main budget`, [
    step(hasBudget ? "Review costs" : "Set up the budget",
      hasBudget ? "Choose a cost, check its quantity and rate, then review the new total." : "Start with the costs you know. You can choose a funding partner later.",
      hasBudget ? "Update budget" : "Create budget",
      hasBudget ? "/budget?run=main#update-budget" : "/budget?run=main#budget-setup", m.costs > 0,
      "Read the main budget. Help me review quantities and unit prices, then ask which cost to change."),
    ...(book && !m.reviewedPrice && (m.selectedCopies || m.quotes) ? [printStep, shippingStep] : []),
    step("Check the partner quote", "Review the costs the partner will see. Confirm the partner and amount before preparing a proposal.", "Partners & proposals", "/budget?run=main#partner-proposals", false,
      "Compare the working costs with partner-facing amounts. Flag differences for review without changing them."),
    step("Review approvals", "Check the approval status and any requested changes before sharing a quotation.", "Open Approvals", "/budget?run=main#decisions"),
    step("Follow the money", "Check scheduled payments against receipts. A promise of funding is separate from cash received.", "Open Cash flow", "/budget?run=main#cash-reconciliation"),
  ]);
  if (!episodic && (f.printFundingStatus !== "not_required" || m.reprint)) {
    add("print", "Plan printing and delivery", m.reprint ? "Reprint in progress" : m.reviewedPrice ? "Reviewed print run price" : m.selectedCopies ? `${plural(m.selectedCopies, "copy", "copies")} selected` : m.quotes ? "Prices available to review" : "Start with a printer price", [
      ...(m.reprint ? [step("Open the reprint", "Choose the reprint and confirm its quantity. Keep its costs separate from the main budget.", "Open Print", "/print")] : [
        step("Get a price", "Request an estimate or add an existing printer quote. Check the title and specifications against the source.", "Open estimates", "/print#print-budget-estimate", m.quotes || m.reviewedPrice),
        printStep,
        ...(book && !m.reviewedPrice ? [shippingStep] : []),
      ]),
      step("Review the print run", "Follow Printing steps to check the actual quote, proof and payment status. A planning estimate places no order.", "Open Print", "/print"),
    ]);
  }
  const inbox = `/correspondence?project=${encodeURIComponent(f.slug)}`;
  add("email", "Review project email", "Linked threads, suggestions and replies", [
    { title: "Find the conversation", instruction: "Open the thread and check the project link before acting on a suggestion.", destination: "Open project email", href: inbox },
    { title: "Resolve suggestions", instruction: "Use Finish email review to check each suggestion against the original message. Dismiss anything you do not need.", destination: "See reviews", href: inbox + "&bucket=review" },
    { title: "Prepare a reply", instruction: "Confirm who owes the reply. Review recipients and wording before sending.", destination: "Review email", href: inbox,
      request: "Help me find a project email and draft a reply. Ask which thread and what to say. Let me review the draft before sending." },
  ]);
  return paths;
}

export function homePaths(open: number, due: number, manager: boolean): ProjectPath[] {
  const paths: ProjectPath[] = [
    {
      key: "tasks", title: "Plan my day", start: 0,
      fact: `${plural(open, "open task")} · ${due} due today or earlier`,
      steps: [
        { title: "Check what’s due", instruction: "Start with overdue tasks and today’s deadlines. Choose one task you can move forward.",
          href: "/tasks?view=agenda", destination: "Open my agenda",
          request: "Check my deadlines and follow-ups. Suggest one priority for today and explain why." },
        { title: "Choose my next task", instruction: "Check Next up for your priorities and make sure the work is ready to start.",
          href: "/tasks?view=focus#next-up", destination: "Open Next up",
          request: "Find my next task. Ask me which one to start and prepare its status change for review." },
        { title: "Follow up on delays", instruction: "Review waiting work. Check who can unblock it before sending a reminder.",
          href: "/tasks?view=focus#waiting", destination: "Open waiting work",
          request: "Check what I’m waiting on. Help me decide who needs a reminder." },
      ],
    },
    {
      key: "plan", title: "Find my way around a project", start: 0,
      fact: "People, tasks and project guides",
      steps: [
        { title: "Find the project", instruction: "Search by title. Open the project and choose Project guide beside its name.",
          href: "/projects", destination: "Find a project" },
        { title: "Check my assignments", instruction: "In My Work, open a task to check its owner, due date and instructions.",
          href: "/tasks", destination: "Open My Work" },
        { title: "Find team instructions", instruction: "Search the Wiki for the procedure or example your team uses.",
          href: "/wiki", destination: "Search Wiki", request: "Help me find a published team procedure in the Wiki. Ask which process I mean." },
      ],
    },
  ];
  if (manager) paths.push(
    {
      key: "budget", title: "Start a project or proposal", start: 0, fact: "Choose the right starting point",
      steps: [
        { title: "Check for an existing project", instruction: "Search by title first. For an existing project, use its Budget tab to prepare another quotation.",
          href: "/projects", destination: "Search projects" },
        { title: "Start with a price", instruction: "If the new project needs a quotation first, start with a proposal budget. Skip this step if you already have a plan.",
          href: "/projects/new/proposal-budget", destination: "New proposal budget" },
        { title: "Start with a plan", instruction: "For a new project without a proposal budget, choose Create project and use guided setup. If you saved a proposal, continue in that project.",
          href: "/projects/new", destination: "Create project",
          request: "Help me set up a new project. Check for duplicates, ask one question at a time, and prepare the project for review." },
      ],
    },
    {
      key: "email", title: "Clear email reviews", start: 0, fact: "Shared reviews and personal replies",
      steps: [
        { title: "Open a thread", instruction: "Start in Needs review. Read the message and check which projects it belongs to.",
          destination: "Open Needs review", href: "/correspondence?bucket=review" },
        { title: "Resolve each suggestion", instruction: "Under Finish email review, check each item against the message. Setting a thread to Done leaves suggestions open.",
          destination: "Review suggestions", href: "/correspondence?bucket=review" },
        { title: "Check replies", instruction: "Look for replies you owe in My Work. Confirm the recipient and wording before sending.",
          destination: "Open My Work", href: "/tasks", request: "List the replies I owe. Help me prepare a draft for the thread I choose." },
      ],
    },
  );
  return paths;
}
