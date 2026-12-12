import { describe, expect, it } from "vitest";

import {
  buildFindProjectsResult,
  buildProjectPaymentsResult,
  buildProjectStatusResult,
  findProjectsOutput,
  projectPaymentsOutput,
  projectStatusOutput,
} from "./results";

const project = {
  id: "p1",
  slug: "example-book",
  title: "The Example Book",
  targetLanguageTitle: null,
  kind: "book",
  status: "active" as const,
  sourceLanguage: "English",
  targetLanguage: "Portuguese",
};

/**
 * An imported donation copies the donor's name and notes into the same ledgers
 * these results are built from. These rows carry that text in extra fields, as
 * they would if a query were widened later.
 */
const DONOR = "Private Donor Name";
const leaked = { source: DONOR, note: DONOR, notes: DONOR, recipientName: DONOR, donorKey: DONOR };

describe("payment results", () => {
  const result = buildProjectPaymentsResult({
    asOf: "2037-09-03",
    requested: ["example-book", "missing"],
    rows: [project],
    partners: [
      { projectId: "p1", name: "Example Kite Press", relation: "funding_partner", primary: true },
    ],
    expected: [
      { projectId: "p1", amount: "2000.00", currency: "USD", partnerName: null, fundingBasis: "mou", dueDate: "2037-06-14", publicDescription: "First installment", paidAt: new Date("2037-06-17T04:00:00Z"), printRunTitle: null, ...leaked },
      { projectId: "p1", amount: "1500.5", currency: "USD", partnerName: null, fundingBasis: "invoice_only", dueDate: "2037-09-17", publicDescription: null, paidAt: null, printRunTitle: null, ...leaked },
      { projectId: "p1", amount: "300", currency: "EUR", partnerName: "Other Partner", fundingBasis: null, dueDate: null, publicDescription: null, paidAt: null, printRunTitle: null, ...leaked },
    ],
    sharedMous: [],
    installments: [],
    received: [
      { projectId: "p1", amount: "2000.00", currency: "USD", receivedDate: "2037-06-17", printRunTitle: null, ...leaked },
      { projectId: "p1", amount: "0.10", currency: "USD", receivedDate: "2037-07-22", printRunTitle: null, ...leaked },
      { projectId: "p1", amount: "0.20", currency: "USD", receivedDate: "2037-07-29", printRunTitle: null, ...leaked },
    ],
    sponsorshipLines: [
      { projectId: "p1", sponsorshipId: "s1", title: "Example sponsorship", partnerName: "Example Kite Press", currency: "USD", status: "invoiced", dueDate: null, lineTotal: "900.00" },
    ],
    sponsorshipReceived: [{ projectId: "p1", sponsorshipId: "s1", received: "1000.00" }],
    invoices: [
      { projectId: "p1", sponsorshipId: null, invoiceNumber: "INV-7", amount: "1500.50", currency: "USD", issueDate: "2037-08-04", dueDate: null, status: "sent", ...leaked },
    ],
  });

  it("never carries donor text from the ledgers it reads", () => {
    expect(JSON.stringify(result)).not.toContain(DONOR);
    // The strict schema is the second guard: an unlisted field fails validation.
    expect(projectPaymentsOutput.safeParse(result).success).toBe(true);
    const widened = structuredClone(result) as unknown as {
      projects: Array<{ fundingReceived: Array<Record<string, unknown>> }>;
    };
    widened.projects[0].fundingReceived[0].source = DONOR;
    expect(projectPaymentsOutput.safeParse(widened).success).toBe(false);
  });

  it("totals money exactly, per currency", () => {
    const [entry] = result.projects;
    expect(entry.outstandingExpected).toEqual([
      { currency: "USD", amount: "1500.50" },
      { currency: "EUR", amount: "300.00" },
    ]);
    // 2000.00 + 0.10 + 0.20 would drift with floating-point addition.
    expect(entry.fundingReceivedTotal).toEqual([{ currency: "USD", amount: "2000.30" }]);
    expect(entry.expectedPayments[0]).toMatchObject({
      status: "received",
      receivedDate: "2037-06-17",
      partner: "Example Kite Press",
    });
    expect(entry.expectedPayments[2].partner).toBe("Other Partner");
    expect(entry.expectedPayments[1].basis).toBe("invoice_only");
    // An overpaid sponsorship owes nothing; it is never reported as negative.
    expect(entry.sponsorships[0].outstandingForProject).toBe("0.00");
    expect(result.notFound).toEqual(["missing"]);
  });
});

describe("status results", () => {
  it("names the first unfinished stage and never claims a release", () => {
    const result = buildProjectStatusResult({
      asOf: "2037-08-13",
      requested: ["example-book"],
      rows: [project],
      schedules: [
        { projectId: "p1", startDate: "2037-02-11", dueDate: "2037-12-13", proposedCompletionDate: null, agreementCompleteBy: "2038-01-24" },
      ],
      stages: [
        { projectId: "p1", phaseId: "b", name: "Editing", orderIndex: 2, dueDate: null, totalTasks: 4, doneTasks: 0 },
        { projectId: "p1", phaseId: "a", name: "Translation", orderIndex: 1, dueDate: null, totalTasks: 5, doneTasks: 5 },
        { projectId: "p1", phaseId: "c", name: "Printing", orderIndex: 3, dueDate: null, totalTasks: 0, doneTasks: 0 },
      ],
      taskCounts: [{ projectId: "p1", totalTasks: 9, doneTasks: 5 }],
      printRuns: [],
      snapshots: [],
    });
    const [entry] = result.projects;
    expect(entry.currentStage).toBe("Editing");
    expect(entry.stages.map((stage) => stage.state)).toEqual(["done", "in_progress", "no_tasks"]);
    expect(entry.progress).toEqual({ tasksDone: 5, tasksTotal: 9, percentDone: 56 });
    expect(entry.dates.agreementCompleteBy).toBe("2038-01-24");
    expect(entry.release.recorded).toBe(false);
    expect(projectStatusOutput.safeParse(result).success).toBe(true);
  });
});

describe("project search results", () => {
  it("reports a requested title that matched nothing", () => {
    const result = buildFindProjectsResult({
      asOf: "2037-08-13",
      titles: ["The Example Book (Jane Author)", "Unknown Book"],
      rows: [project],
      truncated: false,
      partners: [],
    });
    expect(result.titlesWithoutMatch).toEqual(["Unknown Book"]);
    expect(findProjectsOutput.safeParse(result).success).toBe(true);
  });
});
