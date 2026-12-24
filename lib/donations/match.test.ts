import { describe, expect, it } from "vitest";

import { buildDonationSuggestion, buildSeriesDonationSuggestion } from "./match";
import { initialDonationAllocationDrafts } from "./allocation-draft";

const projects = [
  {
    id: "project-a",
    title: "Example Marble Kite Library",
    partnerName: "Example Pinhole Foundation",
    budgetCents: 375_800,
    receivedCents: 0,
    priorAllocationCount: 0,
  },
  {
    id: "project-b",
    title: "Example Paper Planet Workshop",
    partnerName: "Example Pinhole Foundation",
    budgetCents: 149_200,
    receivedCents: 0,
    priorAllocationCount: 0,
  },
];

describe("donation matching", () => {
  it("suggests an exact series named in the note and flags a named book or payment", () => {
    const input = {
      notes: "For the Sample Stacking Blocks Series, volume two",
      series: [{ id: "sample-series", name: "Sample Stacking Blocks Series" }],
      projectTitles: ["Sample Stacking Blocks Series Volume One"],
      hasPaymentMatch: false,
    };
    expect(buildSeriesDonationSuggestion(input)).toMatchObject({ id: "sample-series", source: "note", conflict: false });
    expect(buildSeriesDonationSuggestion({ ...input, notes: "Sample Stacking Blocks Series Volume One" })).toMatchObject({ conflict: true });
    expect(buildSeriesDonationSuggestion({ ...input, hasPaymentMatch: true })).toMatchObject({ conflict: true });
    expect(buildSeriesDonationSuggestion({ ...input, notes: "A story told about stacking the blocks" })).toBeUndefined();
    expect(buildSeriesDonationSuggestion({ ...input, series: [...input.series, { id: "other", name: "Sample Stacking Blocks Series" }] })).toBeUndefined();
  });
  it("uses a reviewed shared MoU split for an exact payment", () => {
    const result = buildDonationSuggestion({
      donation: {
        id: "donation",
        donor: "Example Pinhole Foundation",
        amountCents: 792_500,
        notes: null,
      },
      projects,
      receivables: [],
      sharedReceivables: [
        {
          paymentId: "payment",
          groupId: "group",
          groupName: "Example Pinhole education agreement",
          counterparty: "Example Pinhole Foundation",
          amountCents: 792_500,
          currency: "USD",
          members: [
            {
              projectId: "project-a",
              projectTitle: "Example Marble Kite Library",
              allocationCents: 375_800,
            },
            {
              projectId: "project-b",
              projectTitle: "Example Paper Planet Workshop",
              allocationCents: 149_200,
            },
          ],
        },
      ],
    });
    expect(result.confidence).toBe("strong");
    const suggestedAllocations = structuredClone(result.allocations);
    expect(initialDonationAllocationDrafts({
      id: "donation", amount: "7925.00", currency: "USD",
      allocations: [], suggestion: result,
    }, [], [])).toEqual(suggestedAllocations);
    expect(result.allocations).toHaveLength(2);
    expect(
      result.allocations.reduce(
        (sum, allocation) => sum + Number(allocation.amount),
        0
      )
    ).toBe(7925);
    expect(
      result.allocations.every(
        (allocation) => allocation.mouPaymentId === "payment"
      )
    ).toBe(true);
  });

  it("finds a combination of unpaid project payments", () => {
    const result = buildDonationSuggestion({
      donation: {
        id: "donation",
        donor: "Example Pinhole Foundation",
        amountCents: 700_000,
        notes: null,
      },
      projects,
      sharedReceivables: [],
      receivables: [
        {
          id: "payment-a",
          projectId: "project-a",
          projectTitle: "Example Marble Kite Library",
          amountCents: 450_000,
          currency: "USD",
          counterparty: "Example Pinhole Foundation",
          invoiceNumber: "1001",
        },
        {
          id: "payment-b",
          projectId: "project-b",
          projectTitle: "Example Paper Planet Workshop",
          amountCents: 250_000,
          currency: "USD",
          counterparty: "Example Pinhole Foundation",
          invoiceNumber: "1002",
        },
      ],
    });
    expect(result.confidence).toBe("strong");
    const drafts = initialDonationAllocationDrafts({
      id: "donation", amount: "7000.00", currency: "USD",
      allocations: [], suggestion: result,
    }, [], []);
    expect(drafts.map((row) => row.amount)).toEqual([
      "4500.00",
      "2500.00",
    ]);
    expect(drafts.map((row) => row.mouPaymentId)).toEqual(["payment-a", "payment-b"]);
  });

  it("uses the project named in the note ahead of an unrelated exact amount", () => {
    const result = buildDonationSuggestion({
      donation: {
        id: "donation",
        donor: "Anonymous Donor",
        amountCents: 100_000,
        notes: "Please use this for the Example Marble Kite Library.",
      },
      projects,
      receivables: [{
        id: "unrelated-payment", projectId: projects[1].id, projectTitle: projects[1].title,
        amountCents: 100_000, currency: "USD", counterparty: null, invoiceNumber: null,
      }],
      sharedReceivables: [],
    });
    expect(result.confidence).toBe("possible");
    expect(result.allocations[0].projectId).toBe("project-a");
  });

  it("leaves the destination open when the note names a different book with overlapping title words", () => {
    const project = { ...projects[0], title: "Quinn and the Silver Fox Storybook" };
    const input = {
      donation: {
        id: "donation",
        donor: "Example Donor",
        amountCents: 123_400,
        notes: "For 40 Quinn Storybook Guides. We will arrange pickup.",
      },
      projects: [project],
      receivables: [],
      sharedReceivables: [],
    };
    for (const notes of [input.donation.notes, "For the Quinn and the Silver Fox Storybooklet."]) {
      const result = buildDonationSuggestion({ ...input, donation: { ...input.donation, notes } });
      expect(result.confidence).toBe("none");
      expect(result.candidateProjectIds).toEqual([]);
      expect(result.allocations).toEqual([]);
    }

    const named = buildDonationSuggestion({
      ...input,
      donation: { ...input.donation, notes: "For ‘QUINN AND THE SILVER FOX — Storybook’." },
    });
    expect(named.allocations).toMatchObject([{ projectId: project.id }]);
  });

  it("does not invent a split between several related projects", () => {
    const result = buildDonationSuggestion({
      donation: {
        id: "donation",
        donor: "Example Pinhole Foundation",
        amountCents: 792_500,
        notes: null,
      },
      projects,
      receivables: [],
      sharedReceivables: [],
    });
    expect(result.confidence).toBe("possible");
    expect(result.allocations).toEqual([]);
    expect(result.candidateProjectIds).toEqual(["project-a", "project-b"]);
  });

  // A missing partner used to hide these exact payments behind unrelated
  // donation history, forcing admins to find and enter the project manually.
  it.each([
    { title: "Weather Kites", amountCents: 385_147, amount: "3851.47" },
    { title: "Terracotta Studio Ledger", amountCents: 91_402, amount: "914.02" },
  ])("prefills the unique exact expected payment for $title without a saved partner", ({ title, amountCents, amount }) => {
    const target = { ...projects[0], id: "target", title, partnerName: null };
    const result = buildDonationSuggestion({
      donation: { id: "donation", donor: "Giving Platform", amountCents, currency: "USD", notes: null },
      projects: [...projects.map((project) => ({ ...project, priorAllocationCount: 1 })), target],
      receivables: [{
        id: "expected", projectId: target.id, projectTitle: title,
        amountCents, currency: "USD", counterparty: null, invoiceNumber: null,
      }],
      sharedReceivables: [],
      promises: [{
        proposalId: "unanswered", projectId: projects[0].id, projectTitle: projects[0].title,
        partner: "Giving Platform", answered: false, outstandingCents: null,
      }],
    });
    expect(result.confidence).toBe("possible");
    expect(result.candidateProjectIds).toEqual(["target"]);
    expect(initialDonationAllocationDrafts({
      id: "donation", amount, currency: "USD", allocations: [], suggestion: result,
    }, [], [])).toMatchObject([
      { projectId: "target", amount, mouPaymentId: "expected" },
    ]);
  });

  const exactInput = {
    donation: { id: "donation", donor: "Example Pinhole Foundation", amountCents: 50_000, currency: "USD", notes: null },
    projects,
    sharedReceivables: [],
    receivables: [{
      id: "payment-a", projectId: projects[0].id, projectTitle: projects[0].title,
      amountCents: 50_000, currency: "USD", counterparty: null, invoiceNumber: null,
    }],
  };

  it.each([null, "Example Pinhole Foundation"])("leaves tied exact payments unallocated (partner: %s)", (counterparty) => {
    const first = { ...exactInput.receivables[0], counterparty };
    const second = { ...first, id: "payment-b", projectId: projects[1].id, projectTitle: projects[1].title };
    for (const receivables of [[first, second], [second, first]]) {
      const result = buildDonationSuggestion({ ...exactInput, receivables });
      expect(result.confidence).toBe("possible");
      expect(result.allocations).toEqual([]);
      expect(result.candidateProjectIds.toSorted()).toEqual(["project-a", "project-b"]);
    }
  });

  it("offers both expected payments on one project without choosing which to settle", () => {
    const first = { ...exactInput.receivables[0], counterparty: exactInput.donation.donor };
    const result = buildDonationSuggestion({
      ...exactInput,
      receivables: [first, { ...first, id: "payment-b" }],
    });
    expect(result.candidateProjectIds).toEqual([first.projectId]);
    expect(result.expectedPaymentIds).toEqual([first.id, "payment-b"]);
    expect(result.allocations).toMatchObject([
      { projectId: first.projectId, amount: "500.00", mouPaymentId: null },
    ]);
  });

  it("uses donor or note evidence to resolve equal amounts", () => {
    const first = { ...exactInput.receivables[0], counterparty: "Example Pinhole Foundation" };
    const second = { ...first, id: "payment-b", projectId: projects[1].id, projectTitle: projects[1].title, counterparty: null };
    const result = buildDonationSuggestion({ ...exactInput, receivables: [second, first] });
    expect(result.confidence).toBe("strong");
    expect(result.allocations[0].mouPaymentId).toBe("payment-a");

    const withNote = buildDonationSuggestion({
      ...exactInput,
      donation: { ...exactInput.donation, notes: `For ${projects[1].title}` },
      receivables: [first, { ...second, counterparty: "Example Pinhole Foundation" }],
    });
    expect(withNote.confidence).toBe("strong");
    expect(withNote.allocations[0].mouPaymentId).toBe("payment-b");

    const withOverlap = buildDonationSuggestion({
      ...exactInput,
      donation: { ...exactInput.donation, notes: "For the paper lanterns and planet maps." },
      receivables: [first, { ...second, counterparty: "Example Pinhole Foundation" }],
    });
    expect(withOverlap.allocations).toEqual([]);
    expect(withOverlap.candidateProjectIds).toEqual(["project-a", "project-b"]);
  });

  it("does not link another currency or nonpositive payments", () => {
    const wrongCurrency = buildDonationSuggestion({
      ...exactInput,
      receivables: [{ ...exactInput.receivables[0], currency: "EUR", counterparty: "Example Pinhole Foundation" }],
    });
    expect(wrongCurrency.allocations).toEqual([]);
    for (const amountCents of [0, -50_000]) {
      const result = buildDonationSuggestion({
        ...exactInput,
        donation: { ...exactInput.donation, amountCents },
        receivables: [{ ...exactInput.receivables[0], amountCents, counterparty: "Example Pinhole Foundation" }],
      });
      expect(result.allocations.some((row) => row.mouPaymentId)).toBe(false);
    }
  });

  it("preserves a reviewed shared split for a unique amount and exposes collisions with individual payments", () => {
    const shared = {
      paymentId: "shared-payment", groupId: "group", groupName: "Shared agreement", counterparty: null,
      amountCents: 50_000, currency: "USD",
      members: projects.map((project) => ({ projectId: project.id, projectTitle: project.title, allocationCents: 25_000 })),
    };
    const result = buildDonationSuggestion({ ...exactInput, receivables: [], sharedReceivables: [shared] });
    expect(result.confidence).toBe("possible");
    expect(result.allocations).toMatchObject([
      { projectId: "project-a", amount: "250.00", mouPaymentId: "shared-payment", sharedMouGroupId: "group" },
      { projectId: "project-b", amount: "250.00", mouPaymentId: "shared-payment", sharedMouGroupId: "group" },
    ]);
    const ambiguous = buildDonationSuggestion({ ...exactInput, sharedReceivables: [shared] });
    expect(ambiguous.allocations).toEqual([]);
    expect(ambiguous.candidateProjectIds.toSorted()).toEqual(["project-a", "project-b"]);
  });

  it("keeps identity-backed payment combinations and promised amounts ahead of an unrelated exact amount", () => {
    const receivables = [
      exactInput.receivables[0],
      { ...exactInput.receivables[0], id: "part-a", amountCents: 30_000, counterparty: "Example Pinhole Foundation" },
      { ...exactInput.receivables[0], id: "part-b", amountCents: 20_000, counterparty: "Example Pinhole Foundation" },
    ];
    const split = buildDonationSuggestion({ ...exactInput, receivables });
    expect(split.confidence).toBe("strong");
    expect(split.allocations.map((row) => row.mouPaymentId)).toEqual(["part-a", "part-b"]);
    const promised = buildDonationSuggestion({
      ...exactInput,
      promises: [{
        proposalId: "promise", projectId: projects[1].id, projectTitle: projects[1].title,
        partner: "Example Pinhole Foundation", answered: true, outstandingCents: 50_000,
      }],
    });
    expect(promised.confidence).toBe("strong");
    expect(promised.allocations).toMatchObject([{ projectId: "project-b", amount: "500.00", mouPaymentId: null }]);
  });

  it("suggests the project whose proposal the donor answered with a donation", () => {
    const promise = {
      proposalId: "proposal-a",
      projectId: "project-a",
      projectTitle: "Example Marble Kite Library",
      partner: "Example Glasswheel Fund",
      answered: true,
      outstandingCents: 50_000,
    };
    const base = {
      donation: { id: "donation", donor: "Example Glasswheel Fund", amountCents: 50_000, notes: null },
      projects,
      receivables: [],
      sharedReceivables: [],
    };
    const promised = buildDonationSuggestion({ ...base, promises: [promise] });
    expect(promised.confidence).toBe("strong");
    expect(promised.allocations).toMatchObject([
      { projectId: "project-a", amount: "500.00", mouPaymentId: null },
    ]);

    // A proposal still waiting for an answer is only a possible match.
    const waiting = buildDonationSuggestion({
      ...base,
      promises: [{ ...promise, answered: false, outstandingCents: null }],
    });
    expect(waiting.confidence).toBe("possible");
    expect(waiting.allocations).toHaveLength(1);
  });

  it("splits one gift across books only when the promised donations add up", () => {
    const promises = [
      { proposalId: "a", projectId: "project-a", projectTitle: "A", partner: "Example Glasswheel Fund", answered: true, outstandingCents: 30_000 },
      { proposalId: "b", projectId: "project-b", projectTitle: "B", partner: "Example Glasswheel Fund", answered: true, outstandingCents: 20_000 },
    ];
    const suggest = (amountCents: number) =>
      buildDonationSuggestion({
        donation: { id: "donation", donor: "Example Glasswheel Fund", amountCents, notes: null },
        projects,
        receivables: [],
        sharedReceivables: [],
        promises,
      });
    expect(suggest(50_000).allocations.map((row) => row.amount)).toEqual(["300.00", "200.00"]);
    const unclear = suggest(45_000);
    expect(unclear.allocations).toEqual([]);
    expect(unclear.candidateProjectIds).toEqual(["project-a", "project-b"]);
  });
});
