import { describe, expect, it } from "vitest";

import {
  addressedOutsideTeam,
  analyzeAddressees,
  askIsForTeam,
  evidenceInText,
  greetingNames,
  inboundQualifiesForReplyTracking,
  isInternalAddress,
  isPrinterAddress,
  looksAutomatedSender,
  outboundTouchesItem,
  ownerPerspectiveSummary,
  qualifyProposalChoice,
  qualifyInboundResult,
  qualifyOutboundResult,
  resolveInboundOwner,
  shouldSkipInboundExtraction,
  shouldSkipOutboundReview,
  type ReplyTeammate,
} from "./reply-tracking-policy";

const jonah: ReplyTeammate = { id: "u-jonah", name: "Jonah Reyes", email: "jonah@example.org", role: "super_admin" };
const ines: ReplyTeammate = { id: "u-ines", name: "Ines Park", email: "ines@example.org", role: "admin" };
const theo: ReplyTeammate = { id: "u-theo", name: "Theo Lin", email: "theo@example.org", role: "member" };
const team = [jonah, ines, theo];

const inboundText = [
  "Hello Jonah,",
  "Thank you for this. I think 1,500 copies is right.",
  "Can you please clarify:",
  "* What is the delivery date?",
  "* I'll give through our foundation. How should I mark this project?",
  "Please also send me the print PDF when you are able.",
].join("\n");

describe("evidence must be quoted from the newest text", () => {
  it("accepts a quote despite curly quotes, bullets, and line breaks", () => {
    expect(evidenceInText("I’ll give through our foundation. How should I mark this project?", inboundText)).toBe(true);
    expect(evidenceInText("Can you please clarify: * What is the delivery date?", inboundText)).toBe(true);
  });

  it("rejects paraphrases, quoted history, and fragments too short to mean anything", () => {
    expect(evidenceInText("When will the books be delivered?", inboundText)).toBe(false);
    expect(evidenceInText("send the budget", inboundText)).toBe(false);
    expect(evidenceInText("PDF", inboundText)).toBe(false);
  });
});

describe("inbound asks", () => {
  it("keeps grounded, confident asks and ties the addressee to a real teammate", () => {
    const result = qualifyInboundResult(
      {
        items: [
          { kind: "question", summary: "Tell Mara how to mark her gift", evidence: "How should I mark this project?", addressedToEmail: "JONAH@example.org", canWait: false, duplicateOfOpenItemId: null, confidence: 0.95 },
          { kind: "request", summary: "Send Mara the print PDF", evidence: "Please also send me the print PDF when you are able.", addressedToEmail: "stranger@example.net", canWait: true, duplicateOfOpenItemId: "not-open", confidence: 0.9 },
          { kind: "question", summary: "Invented question from history", evidence: "Could you resend the contract?", addressedToEmail: null, canWait: false, duplicateOfOpenItemId: null, confidence: 0.99 },
          { kind: "question", summary: "Unsure about the delivery date", evidence: "What is the delivery date?", addressedToEmail: null, canWait: false, duplicateOfOpenItemId: null, confidence: 0.3 },
        ],
        proposalResponse: "Mara replied to the funding proposal: she chose 1,500 copies.",
      },
      { newestText: inboundText, teammates: team, openItemIds: ["open-1"] }
    );
    expect(result.items).toHaveLength(2);
    expect(result.items[0].addressedTo?.id).toBe("u-jonah");
    expect(result.items[1]).toMatchObject({ addressedTo: null, canWait: true, duplicateOfOpenItemId: null });
    expect(result.proposalResponse).toContain("1,500 copies");
  });

  it("only links a repeated ask to an item that is actually open", () => {
    const result = qualifyInboundResult(
      {
        items: [{ kind: "question", summary: "Tell Mara the delivery date", evidence: "What is the delivery date?", addressedToEmail: null, canWait: false, duplicateOfOpenItemId: "open-1", confidence: 0.9 }],
        proposalResponse: null,
      },
      { newestText: inboundText, teammates: team, openItemIds: ["open-1"] }
    );
    expect(result.items[0].duplicateOfOpenItemId).toBe("open-1");
  });
});

describe("a teammate's reply settles open asks", () => {
  const reply = "We can deliver in March. I'll let @Jonah Reyes respond about the foundation gift.";
  const ctx = { newestText: reply, teammates: team, openItemIds: ["date", "gift", "pdf"], sender: ines };

  it("moves a hand-off onto the original ask instead of adding a second item", () => {
    const result = qualifyOutboundResult(
      {
        resolutions: [
          { id: "date", outcome: "answered", handoffToEmail: null, note: "March" },
          { id: "gift", outcome: "still_open", handoffToEmail: null, note: "" },
        ],
        newItems: [
          { kind: "handoff", summary: "Respond about the foundation gift", evidence: "I'll let @Jonah Reyes respond about the foundation gift.", ownerEmail: "jonah@example.org", relatedOpenItemId: "gift", dueDate: null, confidence: 0.9 },
        ],
        asksRecipient: false,
      },
      ctx
    );
    expect(result.newItems).toEqual([]);
    expect(result.resolutions.find((item) => item.id === "gift")).toMatchObject({ outcome: "handed_off", handoffTo: { id: "u-jonah" } });
    expect(result.resolutions.find((item) => item.id === "date")?.outcome).toBe("answered");
    expect(result.asksRecipient).toBe(false);
  });

  it("never hands a reply to someone who cannot see correspondence, or to the sender", () => {
    const result = qualifyOutboundResult(
      {
        resolutions: [{ id: "pdf", outcome: "handed_off", handoffToEmail: "theo@example.org", note: "" }],
        newItems: [
          { kind: "handoff", summary: "Respond about the foundation gift", evidence: "I'll let @Jonah Reyes respond about the foundation gift.", ownerEmail: "ines@example.org", relatedOpenItemId: null, dueDate: "next week", confidence: 0.9 },
        ],
        asksRecipient: true,
      },
      ctx
    );
    expect(result.resolutions).toEqual([{ id: "pdf", outcome: "still_open", handoffTo: null, note: "" }]);
    expect(result.newItems).toEqual([]);
  });

  it("keeps an item answered when the model also reports a hand-off for it", () => {
    const result = qualifyOutboundResult(
      {
        resolutions: [{ id: "date", outcome: "answered", handoffToEmail: null, note: "March" }],
        newItems: [
          { kind: "handoff", summary: "Respond about the foundation gift", evidence: "I'll let @Jonah Reyes respond about the foundation gift.", ownerEmail: "jonah@example.org", relatedOpenItemId: "date", dueDate: null, confidence: 0.9 },
        ],
        asksRecipient: false,
      },
      ctx
    );
    expect(result.resolutions).toEqual([{ id: "date", outcome: "answered", handoffTo: null, note: "March" }]);
    expect(result.newItems).toEqual([]);
  });

  it("ignores resolutions for items that were not offered", () => {
    const result = qualifyOutboundResult(
      { resolutions: [{ id: "someone-else", outcome: "answered", handoffToEmail: null, note: "" }], newItems: [], asksRecipient: null },
      ctx
    );
    expect(result.resolutions).toEqual([]);
    expect(result.asksRecipient).toBeNull();
  });
});

describe("who owes the reply", () => {
  const base = { teammates: team, assigneeId: null, previousSenderId: null, threadOwnerId: null };

  it("prefers the addressed manager, then the assignee, the last sender, and the thread owner", () => {
    expect(resolveInboundOwner({ ...base, addressedTo: jonah, assigneeId: "u-ines" })).toEqual({ userId: "u-jonah", reason: "addressed" });
    expect(resolveInboundOwner({ ...base, addressedTo: null, assigneeId: "u-ines", previousSenderId: "u-jonah" })).toEqual({ userId: "u-ines", reason: "assignee" });
    expect(resolveInboundOwner({ ...base, addressedTo: null, previousSenderId: "u-jonah", threadOwnerId: "u-ines" })).toEqual({ userId: "u-jonah", reason: "previous_sender" });
    expect(resolveInboundOwner({ ...base, addressedTo: null, threadOwnerId: "u-ines" })).toEqual({ userId: "u-ines", reason: "thread_owner" });
  });

  it("skips a teammate who cannot see correspondence and leaves no owner rather than guessing", () => {
    expect(resolveInboundOwner({ ...base, addressedTo: theo, previousSenderId: "u-jonah" })).toEqual({ userId: "u-jonah", reason: "previous_sender" });
    expect(resolveInboundOwner({ ...base, addressedTo: theo })).toBeNull();
  });
});

describe("summaries read as instructions to the owner", () => {
  it("drops a leading instruction aimed at the owner", () => {
    expect(ownerPerspectiveSummary("Tell Ines to fill out the license request form", "Ines Park")).toBe("Fill out the license request form");
    expect(ownerPerspectiveSummary("Jonah should respond about the gift", "Jonah Reyes")).toBe("Respond about the gift");
  });

  it("leaves instructions about the outside person alone", () => {
    expect(ownerPerspectiveSummary("Tell Mara how to mark her gift", "Jonah Reyes")).toBe("Tell Mara how to mark her gift");
  });
});

describe("which mail is read", () => {
  it("skips machine mail and the organization's own domains", () => {
    expect(looksAutomatedSender("no-reply@printer.example")).toBe(true);
    expect(looksAutomatedSender("notifications+abc@service.example")).toBe(true);
    expect(looksAutomatedSender("mara@foundation.example")).toBe(false);
    expect(isInternalAddress("Director@Example.org", ["example.org"])).toBe(true);
    expect(isInternalAddress("mara@foundation.example", ["@example.org"])).toBe(false);
  });

  it("reads only conversations the team is part of", () => {
    const quiet = { projectLinked: false, recipients: ["projects@example.org"], teammates: team, threadHasTeammateMessage: false };
    expect(inboundQualifiesForReplyTracking(quiet)).toBe(false);
    expect(inboundQualifiesForReplyTracking({ ...quiet, recipients: ["Jonah@example.org"] })).toBe(true);
    expect(inboundQualifiesForReplyTracking({ ...quiet, projectLinked: true })).toBe(true);
    expect(inboundQualifiesForReplyTracking({ ...quiet, threadHasTeammateMessage: true })).toBe(true);
  });

  it("lets an answer sent as a new email settle the same person's asks on another thread", () => {
    expect(outboundTouchesItem({ threadId: "a", counterpartyEmail: "mara@foundation.example" }, { threadId: "b", recipients: ["Mara@Foundation.example"] })).toBe(true);
    expect(outboundTouchesItem({ threadId: "a", counterpartyEmail: "mara@foundation.example" }, { threadId: "b", recipients: ["sam@printer.example"] })).toBe(false);
  });

  it("runs the model when Jev is unavailable", () => {
    expect(shouldSkipInboundExtraction(null)).toBe(false);
    expect(shouldSkipOutboundReview(undefined)).toBe(false);
    expect(shouldSkipInboundExtraction({ asksTeam: { noul: 0.05 } })).toBe(true);
    expect(shouldSkipOutboundReview({ handsOff: { noul: 0.9 } })).toBe(false);
  });
});

describe("asks between outside people are not the team's", () => {
  const base = { teammates: team, internalDomains: ["example.org"], organizationNames: ["Lantern Press"] };

  it("reads who is greeted, ignoring greetings to everyone", () => {
    expect(greetingNames("Hi Ines and Mara,\nCould you confirm?")).toEqual(["Ines", "Mara"]);
    expect(greetingNames("Mara,\nPlease send the list.")).toEqual(["Mara"]);
    expect(greetingNames("Dear all,\nPlease send the list.")).toEqual([]);
  });

  it("skips mail where outside people write to each other and only copy the team", () => {
    const copied = { ...base, to: ["sam@publisher.example"], cc: ["jonah@example.org"] };
    expect(addressedOutsideTeam(analyzeAddressees({ ...copied, newestText: "Hi Sam,\nPlease ask the rights team for written permission." }))).toBe(true);
    expect(addressedOutsideTeam(analyzeAddressees({ ...copied, newestText: "Please send me the list of languages." }))).toBe(true);
  });

  it("still reads copied mail that names a teammate or the organization, and mail sent to the team", () => {
    const copied = { ...base, to: ["sam@publisher.example"], cc: ["jonah@example.org"] };
    expect(addressedOutsideTeam(analyzeAddressees({ ...copied, newestText: "Hi Sam,\nJonah, could you send Sam the print PDF?" }))).toBe(false);
    expect(addressedOutsideTeam(analyzeAddressees({ ...copied, newestText: "Hi Ines,\nCould you confirm the date?" }))).toBe(false);
    expect(addressedOutsideTeam(analyzeAddressees({ ...copied, newestText: "Lantern Press will need the files soon." }))).toBe(false);
    expect(addressedOutsideTeam(analyzeAddressees({ ...base, to: ["projects@example.org"], cc: [], newestText: "Hi Sam,\nPlease confirm." }))).toBe(false);
  });

  it("drops asks the model says are for someone else and keeps team asks unassigned", () => {
    const result = qualifyInboundResult(
      {
        items: [
          { kind: "request", summary: "Send Mara the print PDF", evidence: "Please also send me the print PDF when you are able.", askedOf: "someone_else", addressedToEmail: null, canWait: true, duplicateOfOpenItemId: null, confidence: 0.9 },
          { kind: "question", summary: "Tell Mara the delivery date", evidence: "What is the delivery date?", askedOf: "team", addressedToEmail: "jonah@example.org", canWait: false, duplicateOfOpenItemId: null, confidence: 0.9 },
        ],
        proposalResponse: null,
      },
      { newestText: inboundText, teammates: team, openItemIds: [] }
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ summary: "Tell Mara the delivery date", addressedTo: null });
  });

  it("drops an ask Jev says is for someone else, and keeps it when Jev is unavailable", () => {
    expect(askIsForTeam({ forTeam: { noul: 0.04 } })).toBe(false);
    expect(askIsForTeam({ forTeam: { noul: 0.6 } })).toBe(true);
    expect(askIsForTeam(null)).toBe(true);
  });
});

describe("printer email belongs to Print", () => {
  it("matches a printer by address or by the domain an admin saved, never by a shared mail domain", () => {
    const printers = [
      { email: "quotes@pressworks.example", domain: "pressworks.example" },
      { email: "sam.printer@webmail.example", domain: null },
    ];
    expect(isPrinterAddress("Billing@PressWorks.example", printers)).toBe(true);
    expect(isPrinterAddress("sam.printer@webmail.example", printers)).toBe(true);
    expect(isPrinterAddress("mara@webmail.example", printers)).toBe(false);
    expect(isPrinterAddress(null, printers)).toBe(false);
  });
});

describe("the printing option a partner chose in a reply", () => {
  const texts = [
    "Thanks. We are still comparing the options.",
    "Hello Jonah,\nI think 2,000 copies is the right number. When could it be ready?",
  ];
  const quantities = [1000, 2000, 3000];

  it("keeps a confident choice quoted from a reply and says which reply it came from", () => {
    expect(
      qualifyProposalChoice({ chosenQuantity: 2000, evidence: "I think 2,000 copies is the right number.", confidence: 0.9 }, { quantities, texts })
    ).toEqual({ quantity: 2000, evidence: "I think 2,000 copies is the right number.", messageIndex: 1 });
  });

  it("refuses quantities that were not offered, unsure answers, and words not in any reply", () => {
    expect(qualifyProposalChoice({ chosenQuantity: 1500, evidence: "I think 2,000 copies is the right number.", confidence: 0.9 }, { quantities, texts })).toBeNull();
    expect(qualifyProposalChoice({ chosenQuantity: 2000, evidence: "I think 2,000 copies is the right number.", confidence: 0.4 }, { quantities, texts })).toBeNull();
    expect(qualifyProposalChoice({ chosenQuantity: 2000, evidence: "We will take two thousand copies.", confidence: 0.95 }, { quantities, texts })).toBeNull();
    expect(qualifyProposalChoice({ chosenQuantity: null, evidence: null, confidence: 0 }, { quantities, texts })).toBeNull();
  });
});
