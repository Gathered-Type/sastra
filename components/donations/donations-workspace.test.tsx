// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  DonationRowDTO,
  DonationWorkspaceDTO,
} from "@/lib/donations/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/donations/actions", () => ({
  confirmDonationAllocations: vi.fn(),
  resolveDonationDuplicate: vi.fn(),
  resolveDonationDuplicates: vi.fn(),
  reopenDonationDuplicates: vi.fn(),
  setDonationUnallocated: vi.fn(),
  setDonationsUnallocated: vi.fn(),
}));
import { DonationsWorkspace } from "./donations-workspace";
import { confirmDonationAllocations } from "@/lib/donations/actions";

const row: DonationRowDTO = {
  id: "donation",
  importId: "import",
  sourceRowNumber: 1,
  donor: "Example Funding Partner",
  campaign: null,
  amount: "900.00",
  currency: "USD",
  donationDate: "2035-04-09",
  notes: null,
  reviewStatus: "allocated",
  duplicateOfId: null,
  duplicateOf: null,
  duplicateResolutionNote: null,
  sourceFilename: "review.csv",
  allocations: [
    {
      key: "saved",
      projectId: "project",
      projectTitle: "Sample Bridge Atlas",
      amount: "900.00",
      mouPaymentId: null,
      sharedMouGroupId: null,
      evidence: [],
    },
  ],
  allocatedAmount: "900.00",
  unallocatedAmount: "0.00",
  suggestion: {
    confidence: "possible",
    summary: "Possible match to an unrelated project.",
    evidence: ["Recomputed evidence"],
    allocations: [],
    candidateProjectIds: [],
  },
};
const data: DonationWorkspaceDTO = {
  donations: [row],
  imports: [],
  formats: [],
  projects: [
    {
      id: "project",
      title: "Sample Bridge Atlas",
      slug: "sample-bridge-atlas",
      partnerName: "Example Funding Partner",
    },
  ],
  mouPayments: [
    {
      id: "unpaid",
      projectId: "project",
      amount: "900.00",
      currency: "USD",
      label: "On completion",
    },
  ],
  summary: {
    needsReviewCount: 0,
    needsReviewAmount: "0.00",
    unallocatedCount: 0,
    unallocatedAmount: "0.00",
    postedCount: 1,
    postedAmount: "900.00",
    currency: "USD",
  },
};

describe("donation search", () => {
  it("searches all statuses by default and narrows results by status tab", async () => {
    // Finding the wrong received amount can lead an admin to review the wrong gift.
    const donation = (id: string, donor: string, amount: string): DonationRowDTO => ({
      ...row,
      id,
      donor,
      amount,
      reviewStatus: "needs_review",
      allocations: [],
      allocatedAmount: "0.00",
      unallocatedAmount: amount,
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    try {
      await act(() => root.render(<DonationsWorkspace data={{
        ...data,
        donations: [
          donation("whole", "Whole gift", "3275.00"),
          donation("cents", "Gift with cents", "3275.68"),
          donation("larger", "Larger gift", "83275.00"),
          donation("refund", "Refund", "-3275.00"),
          { ...donation("posted", "Already posted", "3275.00"), reviewStatus: "allocated" },
          { ...donation("unallocated", "Unallocated gift", "25.00"), reviewStatus: "unallocated" },
        ],
        summary: {
          ...data.summary,
          needsReviewCount: 4,
          needsReviewAmount: "86550.68",
          unallocatedCount: 1,
          unallocatedAmount: "25.00",
        },
      }} />));
      const input = container.querySelector<HTMLInputElement>('[aria-label="Search donations"]')!;
      const search = async (query: string) => {
        await act(() => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      };
      const donors = () => [...container.querySelectorAll('tbody button[aria-controls]')]
        .map((button) => button.textContent);
      const tab = (label: string) =>
        [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
          .find((button) => button.textContent?.startsWith(label))!;

      expect(tab("All").getAttribute("aria-selected")).toBe("true");
      await search("3,275");
      expect(donors()).toEqual(["Whole gift", "Already posted"]);
      const posted = container.querySelector('[aria-label="Review donation from Already posted"]')!.closest("tr")!;
      await act(() => posted.cells[2].click());
      const current = container.querySelector('tbody button[aria-current="true"]')!;
      const panel = document.getElementById(current.getAttribute("aria-controls")!);
      expect(current.textContent).toBe("Already posted");
      expect(panel?.querySelector("h2")?.textContent).toBe("Already posted");
      await search("3275");
      expect(donors()).toEqual(["Whole gift", "Already posted"]);
      await search(" $3,275.68 ");
      expect(donors()).toEqual(["Gift with cents"]);
      await search("-$3,275.00");
      expect(donors()).toEqual(["Refund"]);
      await search("LARGER");
      expect(donors()).toEqual(["Larger gift"]);
      await search("");
      expect(donors()).toEqual([
        "Whole gift", "Gift with cents", "Larger gift", "Refund",
        "Already posted", "Unallocated gift",
      ]);

      const url = window.location.href;
      await act(() => tab("Needs review").click());
      expect(donors()).toEqual(["Whole gift", "Gift with cents", "Larger gift", "Refund"]);
      const checkbox = container.querySelector<HTMLElement>('tbody [aria-label="Select donation from Gift with cents"]')!;
      await act(() => checkbox.click());
      expect(checkbox.getAttribute("aria-checked")).toBe("true");
      expect(panel?.querySelector("h2")?.textContent).toBe("Whole gift");

      await act(() => tab("Posted").click());
      expect(tab("Posted").getAttribute("aria-selected")).toBe("true");
      expect(container.querySelector('[aria-label="Search donations"]')).toBe(input);
      expect(donors()).toEqual(["Already posted"]);
      await act(() => tab("Import history").click());
      expect(tab("Import history").getAttribute("aria-selected")).toBe("true");
      expect(container.querySelector('[aria-label="Search donations"]')).toBeNull();
      expect(window.location.href).toBe(url);
    } finally {
      await act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe("manual donation allocations", () => {
  it("starts with the full amount but requires a project and explicit confirmation", () => {
    const html = renderToStaticMarkup(<DonationsWorkspace data={{
      ...data,
      donations: [{ ...row, reviewStatus: "needs_review", allocations: [], allocatedAmount: "0.00", unallocatedAmount: "900.00" }],
      summary: { ...data.summary, needsReviewCount: 1, needsReviewAmount: "900.00" },
    }} />);
    expect(html).toMatch(/type="number"[^>]*value="900.00"/);
    expect(html).toMatch(/role="combobox"[^>]*aria-label="Destination for allocation 1"|aria-label="Destination for allocation 1"[^>]*role="combobox"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm allocation<\/button>/);
    expect(confirmDonationAllocations).not.toHaveBeenCalled();
  });

  it("requires an installment decision and keeps the chosen payment available after a failed post", async () => {
    const signing = { ...data.mouPayments[0], id: "signing", label: "On signing · Expected Apr 6, 2035" };
    const completion = { ...data.mouPayments[0], id: "completion", label: "On completion · Expected Aug 11, 2035" };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const confirm = vi.mocked(confirmDonationAllocations);
    const postButton = () => Array.from(container.querySelectorAll("button"))
      .find((button) => ["Confirm allocation", "Posting funding…"].includes(button.textContent ?? ""))!;
    const option = (label: string) => Array.from(container.querySelectorAll("label"))
      .find((item) => item.textContent?.endsWith(label))!;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    try {
      await act(() => root.render(<DonationsWorkspace data={{
        ...data,
        mouPayments: [signing, completion],
        donations: [{
          ...row,
          reviewStatus: "needs_review",
          allocations: [],
          allocatedAmount: "0.00",
          unallocatedAmount: row.amount,
          suggestion: {
            ...row.suggestion,
            summary: "Sample Bridge Atlas · 2 matching expected payments",
            evidence: [],
            allocations: [{ ...row.allocations[0], key: "project-suggestion" }],
            candidateProjectIds: [signing.projectId],
            expectedPaymentIds: [signing.id, completion.id],
          },
        }],
      }} />));

      expect(postButton().disabled).toBe(true);
      expect(option(signing.label).textContent).toContain("$900.00");
      expect(option(completion.label).textContent).toContain("$900.00");
      await act(() => option("Post to project only").click());
      expect(postButton().disabled).toBe(false);
      await act(() => option(signing.label).click());
      expect(confirm).not.toHaveBeenCalled();

      let finishPost!: (result: Awaited<ReturnType<typeof confirmDonationAllocations>>) => void;
      confirm.mockImplementationOnce(() => new Promise((resolve) => { finishPost = resolve; }));
      await act(() => postButton().click());
      expect(postButton().textContent).toBe("Posting funding…");
      expect(postButton().disabled).toBe(true);
      expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({
        allocations: [expect.objectContaining({ projectId: signing.projectId, amount: 900, mouPaymentId: signing.id })],
      }));

      await act(() => finishPost({ error: "Refresh and review the payment again." }));
      expect(option(signing.label).querySelector('[role="radio"]')?.getAttribute("aria-checked")).toBe("true");
      expect(postButton().disabled).toBe(false);
      confirm.mockResolvedValueOnce({});
      await act(() => postButton().click());
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(confirm.mock.calls[1]).toEqual(confirm.mock.calls[0]);
      expect(postButton().textContent).toBe("Confirm allocation");
    } finally {
      await act(() => root.unmount());
      container.remove();
      confirm.mockReset();
      vi.unstubAllGlobals();
    }
  });

  it("keeps a partial invoice share locked without offering to fill its remainder", () => {
    const html = renderToStaticMarkup(<DonationsWorkspace data={{
      ...data,
      donations: [{ ...row, reviewStatus: "needs_review", allocations: [], suggestion: {
        ...row.suggestion,
        allocations: [{ ...row.allocations[0], amount: "500.00", invoiceId: "invoice", invoiceNumber: "INV-1" }],
      } }],
      summary: { ...data.summary, needsReviewCount: 1, needsReviewAmount: "900.00" },
    }} />);
    const amountInput = html.match(/<input\b[^>]*id="allocation-saved"[^>]*>/)?.[0];
    expect(amountInput).toContain('type="number"');
    expect(amountInput).toContain('disabled=""');
    expect(amountInput).toContain('value="500.00"');
    expect(html).toContain("Remove its match to");
    expect(html).not.toContain("Use remaining");
  });
});

describe("saved donation allocations", () => {
  it("shows saved links and an explicit edit action without suggesting reconfirmation", () => {
    const html = renderToStaticMarkup(<DonationsWorkspace data={data} preferPosted />);
    expect(html).toContain("Saved project links");
    expect(html).toContain("Linked projects");
    expect(html).toContain("Edit allocations");
    expect(html).toContain("No confirmation is needed.");
    expect(html).toContain("Project funding posted.");
    expect(html).toContain("/projects/sample-bridge-atlas/budget");
    for (const text of [
      "Suggested project links",
      "Possible match",
      "Recomputed evidence",
      "Confirm allocation",
      "Reason for change",
      "Exact expected payment match",
    ])
      expect(html).not.toContain(text);
  });
  it("shows a saved payment as received without offering to link it again", () => {
    const html = renderToStaticMarkup(
      <DonationsWorkspace
        data={{
          ...data,
          donations: [
            {
              ...row,
              allocations: [
                { ...row.allocations[0], mouPaymentId: "received" },
              ],
            },
          ],
        }}
      />
    );
    expect(html).toContain("Scheduled payment linked and marked received.");
    expect(html).not.toContain("will mark that payment received");
  });
  it("shows sponsorship funds separately and reports partial invoice status truthfully", () => {
    const html = renderToStaticMarkup(
      <DonationsWorkspace
        data={{
          ...data,
          donations: [
            {
              ...row,
              allocations: [
                {
                  ...row.allocations[0],
                  sponsorshipId: "sponsor",
                  actualNetAmount: "810.00",
                  invoiceNumber: "INV-100",
                  invoiceStatus: "sent",
                },
              ],
            },
          ],
        }}
      />
    );
    expect(html).toContain("/sponsorships/sponsor");
    expect(html).toContain("Sponsorship funds");
    expect(html).toContain("$810.00 net recorded");
    expect(html).toContain("payment recorded");
    expect(html).not.toContain("INV-100 · received");
  });

});

describe("duplicate review", () => {
  const original: DonationRowDTO = {
    ...row,
    id: "original",
    donor: "Anonymous Donor",
    reviewStatus: "needs_review",
    allocations: [],
    sourceFilename: "sample-gifts.csv",
    sourceRowNumber: 12,
  };
  const lookalike = (id: string): DonationRowDTO => ({
    ...row,
    id,
    donor: "Anonymous",
    reviewStatus: "possible_duplicate",
    allocations: [],
    duplicateOfId: "original",
    duplicateOf: {
      donor: "Anonymous Donor",
      donationDate: "2035-04-09",
      amount: "900.00",
      currency: "USD",
      sourceFilename: "sample-gifts.csv",
      sourceRowNumber: 12,
      reviewStatus: "needs_review",
    },
    sourceFilename: "fund-manager.csv",
  });
  const review: DonationWorkspaceDTO = {
    ...data,
    donations: [lookalike("dup-1"), lookalike("dup-2"), original],
    summary: { ...data.summary, needsReviewCount: 3, needsReviewAmount: "2700.00" },
  };

  it("shows the earlier donation and makes confirming the main action", () => {
    const html = renderToStaticMarkup(<DonationsWorkspace data={review} />);
    expect(html).toContain("Already in Sastra");
    expect(html).toContain("Anonymous Donor");
    expect(html).toContain("sample-gifts.csv · row 12 · Needs review");
    expect(html).toContain("Confirm duplicate");
    expect(html).toContain("It is a separate gift");
    expect(html).not.toContain("Why is this a separate gift?");
  });

  it("offers bulk duplicate review and restores the queue when the last possible duplicate is resolved", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const button = (label: string) =>
      [...container.querySelectorAll("button")].find(
        (element) => element.textContent === label
      );
    const donors = () =>
      [...container.querySelectorAll("tbody tr td:nth-child(3) button")].map(
        (element) => element.textContent
      );
    const resolved = (id: string): DonationRowDTO => ({
      ...lookalike(id),
      reviewStatus: "duplicate",
    });
    const render = (donations: DonationRowDTO[], needsReviewCount: number) =>
      act(() => root.render(<DonationsWorkspace data={{
        ...review,
        donations,
        summary: { ...review.summary, needsReviewCount },
      }} />));

    try {
      await render(review.donations, 3);
      const reviewTab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
        .find((element) => element.textContent?.startsWith("Needs review"))!;
      await act(() => reviewTab.click());
      expect(container.textContent).toContain("2 possible duplicates");
      expect(button("Mark all 2 as duplicates")).toBeDefined();
      expect(container.textContent).toContain("Same as sample-gifts.csv, row 12");
      expect(container.querySelector('[aria-label="Select all donations on this page"]')).not.toBeNull();
      await act(() => button("Show only these")!.click());
      expect(donors()).toEqual(["Anonymous", "Anonymous"]);

      await render([resolved("dup-1"), lookalike("dup-2"), original], 2);
      expect(donors()).toEqual(["Anonymous"]);

      await render([resolved("dup-1"), resolved("dup-2"), original], 1);
      expect(donors()).toEqual(["Anonymous Donor"]);

      await render([resolved("dup-1"), lookalike("dup-2"), original], 2);
      expect(donors()).toEqual(["Anonymous", "Anonymous Donor"]);
    } finally {
      await act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
