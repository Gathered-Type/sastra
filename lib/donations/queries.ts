import "server-only";

import { and, asc, desc, eq, gt, isNull, ne, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  budgetItems,
  bookSeries,
  bookSeriesBooks,
  bookSeriesCampaigns,
  bookSeriesGifts,
  bookSeriesTransfers,
  bookSeriesTransferSources,
  donationAllocations,
  donationCsvFormats,
  donationImports,
  donations,
  fundingReceipts,
  invoices,
  mouPayments,
  projectBudgetSettings,
  projectPartnerQuotations,
  projects,
  proposalSubmissions,
  sharedMouGroups,
  sharedMouMemberships,
  sponsorships,
  sponsorshipReceipts,
  sponsorshipReceiptAllocations,
  user,
} from "@/lib/db/schema";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { campaignKey } from "@/lib/book-series/model";
import { expectedPaymentTriggerLabel } from "@/lib/budget/funding-path";
import { PAYMENT_EPISODE_MILESTONE } from "@/lib/episodes/queries";
import { formatDate } from "@/lib/format";
import { buildDonationSuggestion, buildSeriesDonationSuggestion } from "./match";
import { donationInvoiceCandidates } from "./invoice-match";
import type {
  DonationAllocationDraft,
  DonationSeriesDraft,
  DonationSeriesRefundSource,
  DonationWorkspaceDTO,
} from "./types";

function cents(value: string | number | null | undefined): number {
  return Math.round(Number(value ?? 0) * 100);
}

export async function listDonationFundingReceiptLinks(
  projectId: string
): Promise<
  {
    allocationId: string;
    receiptId: string;
    mouPaymentId: string | null;
    invoiceId: string | null;
    sharedMouGroupId: string | null;
  }[]
> {
  const rows = await db
    .select({
      allocationId: donationAllocations.id,
      receiptId: donationAllocations.fundingReceiptId,
      mouPaymentId: donationAllocations.mouPaymentId,
      invoiceId: donationAllocations.invoiceId,
      sharedMouGroupId: donationAllocations.sharedMouGroupId,
    })
    .from(donationAllocations)
    .where(eq(donationAllocations.projectId, projectId));
  return rows.filter((row): row is typeof row & { receiptId: string } => row.receiptId !== null);
}

/** Complete admin donation ledger plus deterministic match suggestions. */
export async function getDonationWorkspace(): Promise<DonationWorkspaceDTO> {
  const workspace = await getWorkspaceSettings();
  const [
    donationRows,
    allocationRows,
    importRows,
    projectRows,
    budgetRows,
    receiptRows,
    receivableRows,
    sharedPaymentRows,
    sharedMemberRows,
    invoiceRows,
    sponsorshipReceivedRows,
    formatRows,
    proposalRows,
    series,
    campaignMatches,
    giftRows,
    refundBookRows,
  ] = await Promise.all([
    db
      .select({
        id: donations.id,
        importId: donations.importId,
        sourceRowNumber: donations.sourceRowNumber,
        donor: donations.donor,
        donorKey: donations.donorKey,
        campaign: donations.campaign,
        campaignExternalId: donations.campaignExternalId,
        formatName: donationImports.formatName,
        updatedAt: donations.updatedAt,
        amount: donations.amount,
        currency: donations.currency,
        donationDate: donations.donationDate,
        notes: donations.notes,
        reviewStatus: donations.reviewStatus,
        duplicateOfId: donations.duplicateOfId,
        duplicateResolutionNote: donations.duplicateResolutionNote,
        sourceFilename: donationImports.sourceFilename,
      })
      .from(donations)
      .innerJoin(donationImports, eq(donationImports.id, donations.importId))
      .where(ne(donations.reviewStatus, "duplicate"))
      .orderBy(desc(donations.donationDate), desc(donations.createdAt)),
    db
      .select({
        id: donationAllocations.id,
        donationId: donationAllocations.donationId,
        projectId: donationAllocations.projectId,
        projectTitle: projects.title,
        amount: donationAllocations.amount,
        mouPaymentId: donationAllocations.mouPaymentId,
        sharedMouGroupId: donationAllocations.sharedMouGroupId,
        note: donationAllocations.note,
        invoiceId: donationAllocations.invoiceId,
        invoiceNumber: invoices.invoiceNumber,
        invoiceStatus: invoices.status,
        sponsorshipId: invoices.sponsorshipId,
        actualNetAmount: sponsorshipReceiptAllocations.actualNetAmount,
      })
      .from(donationAllocations)
      .innerJoin(projects, eq(projects.id, donationAllocations.projectId))
      .leftJoin(invoices, eq(invoices.id, donationAllocations.invoiceId))
      .leftJoin(sponsorshipReceiptAllocations, and(
        eq(sponsorshipReceiptAllocations.receiptId, donationAllocations.sponsorshipReceiptId),
        eq(sponsorshipReceiptAllocations.projectId, donationAllocations.projectId)
      ))
      .orderBy(asc(projects.title)),
    db
      .select({
        id: donationImports.id,
        sourceFilename: donationImports.sourceFilename,
        formatName: donationImports.formatName,
        currency: donationImports.currency,
        rowCount: donationImports.rowCount,
        successfulRows: donationImports.successfulRows,
        failedRows: donationImports.failedRows,
        newRows: donationImports.newRows,
        exactDuplicateRows: donationImports.exactDuplicateRows,
        possibleDuplicateRows: donationImports.possibleDuplicateRows,
        successfulAmount: donationImports.successfulAmount,
        createdAt: donationImports.createdAt,
        createdByName: user.name,
      })
      .from(donationImports)
      .leftJoin(user, eq(user.id, donationImports.createdBy))
      .orderBy(desc(donationImports.createdAt)),
    db
      .select({
        id: projects.id,
        title: projects.title,
        slug: projects.slug,
        partnerName: projectBudgetSettings.partnerName,
      })
      .from(projects)
      .leftJoin(
        projectBudgetSettings,
        eq(projectBudgetSettings.projectId, projects.id)
      )
      .where(ne(projects.status, "cancelled"))
      .orderBy(asc(projects.title)),
    db
      .select({
        projectId: budgetItems.projectId,
        total: sql<string>`coalesce(sum(${budgetItems.amount}), 0)`,
      })
      .from(budgetItems)
      .groupBy(budgetItems.projectId),
    db
      .select({
        projectId: fundingReceipts.projectId,
        total: sql<string>`coalesce(sum(${fundingReceipts.amount}), 0)`,
      })
      .from(fundingReceipts)
      .groupBy(fundingReceipts.projectId),
    db
      .select({
        id: mouPayments.id,
        projectId: mouPayments.projectId,
        projectTitle: projects.title,
        amount: mouPayments.amount,
        currency: mouPayments.currency,
        trigger: mouPayments.trigger,
        fundingBasis: mouPayments.fundingBasis,
        dueDate: mouPayments.dueDate,
        notes: mouPayments.notes,
        counterparty: sql<string | null>`coalesce(nullif(trim(${mouPayments.partnerName}), ''), ${projectBudgetSettings.partnerName})`,
        invoiceNumber: invoices.invoiceNumber,
      })
      .from(mouPayments)
      .innerJoin(projects, eq(projects.id, mouPayments.projectId))
      .leftJoin(
        projectBudgetSettings,
        eq(projectBudgetSettings.projectId, projects.id)
      )
      .leftJoin(
        invoices,
        and(
          eq(invoices.mouPaymentId, mouPayments.id),
          ne(invoices.status, "void")
        )
      )
      .where(
        and(
          isNull(mouPayments.paidAt),
          isNull(mouPayments.sharedMouGroupId)
        )
      )
      .orderBy(asc(mouPayments.dueDate), asc(mouPayments.createdAt)),
    db
      .select({
        paymentId: mouPayments.id,
        groupId: sharedMouGroups.id,
        groupName: sharedMouGroups.name,
        counterparty: sharedMouGroups.counterparty,
        amount: mouPayments.amount,
        currency: mouPayments.currency,
      })
      .from(mouPayments)
      .innerJoin(
        sharedMouGroups,
        eq(sharedMouGroups.id, mouPayments.sharedMouGroupId)
      )
      .where(isNull(mouPayments.paidAt))
      .orderBy(asc(mouPayments.dueDate), asc(mouPayments.createdAt)),
    db
      .select({
        groupId: sharedMouMemberships.groupId,
        projectId: sharedMouMemberships.projectId,
        projectTitle: projects.title,
        allocationAmount: sharedMouMemberships.allocationAmount,
      })
      .from(sharedMouMemberships)
      .innerJoin(projects, eq(projects.id, sharedMouMemberships.projectId))
      .where(eq(sharedMouMemberships.active, true)),
    db.select({
      id: invoices.id, invoiceNumber: invoices.invoiceNumber, currency: invoices.currency,
      recipientName: invoices.recipientName, status: invoices.status, amount: invoices.amount,
      projectId: invoices.projectId, mouPaymentId: invoices.mouPaymentId,
      sharedMouGroupId: invoices.sharedMouGroupId, sponsorshipId: invoices.sponsorshipId,
      lineItems: invoices.lineItems, paidAt: mouPayments.paidAt, deductionBps: sponsorships.deductionBps,
    }).from(invoices)
      .leftJoin(mouPayments, eq(mouPayments.id, invoices.mouPaymentId))
      .leftJoin(sponsorships, eq(sponsorships.id, invoices.sponsorshipId))
      .where(eq(invoices.status, "sent")),
    db.select({ invoiceId: sponsorshipReceipts.invoiceId, projectId: sponsorshipReceiptAllocations.projectId, amount: sponsorshipReceiptAllocations.amount })
      .from(sponsorshipReceiptAllocations)
      .innerJoin(sponsorshipReceipts, eq(sponsorshipReceipts.id, sponsorshipReceiptAllocations.receiptId))
      .where(isNull(sponsorshipReceipts.reversedAt)),
    db
      .select({
        id: donationCsvFormats.id,
        name: donationCsvFormats.name,
        mapping: donationCsvFormats.mapping,
        createdAt: donationCsvFormats.createdAt,
        lastUsedAt: donationCsvFormats.lastUsedAt,
        createdByName: user.name,
      })
      .from(donationCsvFormats)
      .leftJoin(user, eq(user.id, donationCsvFormats.createdBy))
      .orderBy(asc(donationCsvFormats.name)),
    // Proposals a donation may answer: still waiting, or answered "donation".
    db
      .select({
        proposalId: proposalSubmissions.id,
        projectId: proposalSubmissions.projectId,
        projectTitle: projects.title,
        partner: sql<string | null>`coalesce(nullif(${proposalSubmissions.partnerName}, ''), nullif(${projectPartnerQuotations.partnerName}, ''), ${proposalSubmissions.recipientName})`,
        status: proposalSubmissions.status,
        currency: proposalSubmissions.currency,
        agreedAmount: proposalSubmissions.agreedAmount,
        received: sql<string>`coalesce((select sum(${fundingReceipts.amount}) from ${fundingReceipts} where ${fundingReceipts.proposalId} = ${proposalSubmissions.id}), 0)`,
      })
      .from(proposalSubmissions)
      .innerJoin(projects, eq(projects.id, proposalSubmissions.projectId))
      .leftJoin(
        projectPartnerQuotations,
        eq(projectPartnerQuotations.id, proposalSubmissions.partnerQuotationId)
      )
      .where(
        and(
          isNull(proposalSubmissions.printRunId),
          ne(projects.status, "cancelled"),
          or(
            eq(proposalSubmissions.status, "sent"),
            and(
              eq(proposalSubmissions.status, "accepted"),
              eq(proposalSubmissions.fundingPath, "donation")
            )
          )
        )
      ),
    db.select({ id: bookSeries.id, name: bookSeries.name, currency: bookSeries.currency, status: bookSeries.status })
      .from(bookSeries).orderBy(asc(bookSeries.name)),
    db.select().from(bookSeriesCampaigns),
    db.select({
      id: bookSeriesGifts.id, seriesId: bookSeriesGifts.seriesId, donationId: bookSeriesGifts.donationId,
      gross: bookSeriesGifts.gross, net: bookSeriesGifts.net, refundOfId: bookSeriesGifts.refundOfId,
      date: bookSeriesGifts.donationDate, donor: donations.donor,
    }).from(bookSeriesGifts).innerJoin(donations, eq(donations.id, bookSeriesGifts.donationId))
      .where(isNull(bookSeriesGifts.voidedAt)).orderBy(desc(bookSeriesGifts.donationDate)),
    db.select({
      giftId: bookSeriesTransferSources.giftId, id: bookSeriesBooks.id, title: projects.title,
      balance: sql<string>`sum(${bookSeriesTransferSources.net})`,
    }).from(bookSeriesTransferSources)
      .innerJoin(bookSeriesGifts, eq(bookSeriesGifts.id, bookSeriesTransferSources.giftId))
      .innerJoin(bookSeriesTransfers, eq(bookSeriesTransfers.id, bookSeriesTransferSources.transferId))
      .innerJoin(bookSeriesBooks, eq(bookSeriesBooks.id, bookSeriesTransfers.bookId))
      .innerJoin(projects, eq(projects.id, bookSeriesBooks.projectId))
      .where(and(isNull(bookSeriesGifts.voidedAt), gt(bookSeriesGifts.gross, "0")))
      .groupBy(bookSeriesTransferSources.giftId, bookSeriesBooks.id, projects.title)
      .orderBy(asc(bookSeriesBooks.createdAt), asc(bookSeriesBooks.id)),
  ]);
  const seriesById = new Map(series.map(row => [row.id, row]));
  const mappingByKey = new Map(campaignMatches.map(row => [row.key, row]));
  const giftsByDonation = Map.groupBy(giftRows, row => row.donationId);
  const refundsByGift = Map.groupBy(giftRows, row => row.refundOfId);
  const refundBooksByGift = Map.groupBy(refundBookRows, row => row.giftId);
  const seriesRefundSources: DonationSeriesRefundSource[] = donationRows.some(row => Number(row.amount) < 0)
    ? giftRows.flatMap(row => {
      if (row.refundOfId) return [];
      const refunds = refundsByGift.get(row.id) ?? [];
      const grossCents = refunds.reduce((sum, refund) => sum + cents(refund.gross), cents(row.gross));
      if (grossCents <= 0) return [];
      const netCents = refunds.reduce((sum, refund) => sum + cents(refund.net), cents(row.net));
      const books = (refundBooksByGift.get(row.id) ?? []).map(book => ({ id: book.id, title: book.title, balanceCents: cents(book.balance) }))
        .filter(book => book.balanceCents > 0);
      return [{
        id: row.id, seriesId: row.seriesId, donor: row.donor, date: row.date,
        grossCents, netCents, availableCents: netCents - books.reduce((sum, book) => sum + book.balanceCents, 0), books,
      }];
    }) : [];
  const promises = proposalRows.map((row) => ({
    proposalId: row.proposalId,
    projectId: row.projectId,
    projectTitle: row.projectTitle,
    partner: row.partner,
    currency: row.currency,
    answered: row.status === "accepted",
    outstandingCents:
      row.status === "accepted" && row.agreedAmount != null
        ? Math.max(0, cents(row.agreedAmount) - cents(row.received))
        : null,
  }));

  const allocationsByDonation = new Map<string, DonationAllocationDraft[]>();
  for (const row of allocationRows) {
    const list = allocationsByDonation.get(row.donationId) ?? [];
    list.push({
      key: row.id,
      projectId: row.projectId,
      projectTitle: row.projectTitle,
      amount: row.amount,
      mouPaymentId: row.mouPaymentId,
      sharedMouGroupId: row.sharedMouGroupId,
      evidence: row.note ? [row.note] : [],
      invoiceId: row.invoiceId,
      invoiceNumber: row.invoiceNumber,
      invoiceStatus: row.invoiceStatus,
      sponsorshipId: row.sponsorshipId,
      actualNetAmount: row.actualNetAmount,
    });
    allocationsByDonation.set(row.donationId, list);
  }

  const budgetByProject = new Map(
    budgetRows.map((row) => [row.projectId, cents(row.total)])
  );
  const receivedByProject = new Map(
    receiptRows.map((row) => [row.projectId, cents(row.total)])
  );
  const priorByDonorProject = new Map<string, number>();
  for (const row of donationRows) {
    for (const allocation of allocationsByDonation.get(row.id) ?? []) {
      const key = `${row.donorKey}\u001f${allocation.projectId}`;
      priorByDonorProject.set(key, (priorByDonorProject.get(key) ?? 0) + 1);
    }
  }

  const sharedMembersByGroup = new Map<
    string,
    {
      projectId: string;
      projectTitle: string;
      allocationCents: number;
    }[]
  >();
  for (const member of sharedMemberRows) {
    const list = sharedMembersByGroup.get(member.groupId) ?? [];
    list.push({
      projectId: member.projectId,
      projectTitle: member.projectTitle,
      allocationCents: cents(member.allocationAmount),
    });
    sharedMembersByGroup.set(member.groupId, list);
  }

  const receivables = receivableRows.map((row) => ({
    id: row.id,
    projectId: row.projectId,
    projectTitle: row.projectTitle,
    amountCents: cents(row.amount),
    counterparty: row.counterparty,
    invoiceNumber: row.invoiceNumber,
    currency: row.currency,
  }));
  const sharedReceivables = sharedPaymentRows.map((row) => ({
    paymentId: row.paymentId,
    groupId: row.groupId,
    groupName: row.groupName,
    counterparty: row.counterparty,
    amountCents: cents(row.amount),
    members: sharedMembersByGroup.get(row.groupId) ?? [],
    currency: row.currency,
  }));
  const invoiceCandidates = donationInvoiceCandidates(
    invoiceRows.filter(row => !row.sponsorshipId || workspace.enabledModules.includes("sponsorships")),
    new Map(projectRows.map(row => [row.id, row.title])), sharedMembersByGroup, sponsorshipReceivedRows
  );

  let needsReviewCount = 0;
  let needsReviewCents = 0;
  let unallocatedCount = 0;
  let unallocatedCents = 0;
  let postedCount = 0;
  let postedCents = 0;

  const donationById = new Map(donationRows.map((row) => [row.id, row]));
  const rows = donationRows.map((row) => {
    const currentAllocations = allocationsByDonation.get(row.id) ?? [];
    const seriesAllocations: DonationSeriesDraft[] = (giftsByDonation.get(row.id) ?? []).map(gift => ({
      key: gift.id, seriesId: gift.seriesId, seriesTitle: seriesById.get(gift.seriesId)!.name,
      amount: gift.gross, netAmount: gift.net, refundOfId: gift.refundOfId,
    }));
    const allocatedCents = currentAllocations.reduce(
      (sum, allocation) => sum + cents(allocation.amount),
      0
    ) + seriesAllocations.reduce((sum, allocation) => sum + cents(allocation.amount), 0);
    const donationCents = cents(row.amount);
    const remainingCents = donationCents - allocatedCents;
    if (
      row.reviewStatus === "needs_review" ||
      row.reviewStatus === "possible_duplicate"
    ) {
      needsReviewCount += 1;
      needsReviewCents += donationCents;
    }
    if (
      (row.reviewStatus === "unallocated" ||
        row.reviewStatus === "partially_allocated") &&
      remainingCents !== 0
    ) {
      unallocatedCount += 1;
      unallocatedCents += remainingCents;
    }
    if (allocatedCents !== 0) {
      postedCount += 1;
      postedCents += allocatedCents;
    }

    const matchProjects = projectRows.map((project) => ({
      id: project.id,
      title: project.title,
      partnerName: project.partnerName,
      budgetCents: budgetByProject.get(project.id) ?? 0,
      receivedCents: receivedByProject.get(project.id) ?? 0,
      priorAllocationCount:
        priorByDonorProject.get(`${row.donorKey}\u001f${project.id}`) ?? 0,
    }));
    const suggestion = currentAllocations.length || seriesAllocations.length ? {
      confidence: "none" as const, summary: "Funding links already saved.",
      evidence: [], allocations: [], candidateProjectIds: [],
    } : buildDonationSuggestion({
      donation: {
        id: row.id,
        donor: row.donor,
        amountCents: donationCents,
        currency: row.currency,
        notes: row.notes,
      },
      projects: matchProjects,
      receivables: receivables.filter(payment => payment.currency === row.currency),
      sharedReceivables: sharedReceivables.filter(payment => payment.currency === row.currency),
      invoices: invoiceCandidates,
      promises: promises.filter((promise) => promise.currency === row.currency),
    });
    const key = campaignKey(row.formatName, row.campaignExternalId, row.campaign);
    const mapping = key ? mappingByKey.get(key) : null;
    const seriesMatch = mapping ? seriesById.get(mapping.seriesId) : null;
    const seriesSuggestion = donationCents > 0 && !currentAllocations.length && !seriesAllocations.length ? buildSeriesDonationSuggestion({
      notes: row.notes,
      series: series.filter(item => item.status !== "archived" && item.currency === row.currency),
      campaignMatch: mapping && seriesMatch && seriesMatch.status !== "archived" && seriesMatch.currency === row.currency
        ? { id: seriesMatch.id, name: seriesMatch.name, label: row.campaign ?? mapping.label } : undefined,
      projectTitles: matchProjects.map(project => project.title),
      hasPaymentMatch: Boolean(suggestion.expectedPaymentIds?.length) ||
        suggestion.allocations.some(allocation => Boolean(allocation.invoiceId || allocation.mouPaymentId)),
    }) : undefined;
    return {
      id: row.id,
      importId: row.importId,
      sourceRowNumber: row.sourceRowNumber,
      donor: row.donor,
      campaign: row.campaign,
      amount: row.amount,
      currency: row.currency,
      donationDate: row.donationDate,
      notes: row.notes,
      reviewStatus: row.reviewStatus,
      duplicateOfId: row.duplicateOfId,
      duplicateOf: (() => {
        const match =
          row.reviewStatus === "possible_duplicate" && row.duplicateOfId
            ? donationById.get(row.duplicateOfId)
            : undefined;
        return match
          ? {
              donor: match.donor,
              donationDate: match.donationDate,
              amount: match.amount,
              currency: match.currency,
              sourceFilename: match.sourceFilename,
              sourceRowNumber: match.sourceRowNumber,
              reviewStatus: match.reviewStatus,
            }
          : null;
      })(),
      duplicateResolutionNote: row.duplicateResolutionNote,
      sourceFilename: row.sourceFilename,
      allocations: currentAllocations,
      allocatedAmount: (allocatedCents / 100).toFixed(2),
      unallocatedAmount: (remainingCents / 100).toFixed(2),
      suggestion,
      seriesAllocations, seriesSuggestion,
      campaignMatchLabel: key ? row.campaign || row.campaignExternalId : null,
      reviewedVersion: row.updatedAt.toISOString(),
    };
  });

  return {
    donations: rows,
    imports: importRows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    })),
    formats: formatRows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    })),
    series,
    seriesRefundSources,
    projects: projectRows.map((project) => ({
      id: project.id,
      title: project.title,
      slug: project.slug,
      partnerName: project.partnerName,
    })),
    mouPayments: receivableRows.map((payment) => ({
      id: payment.id,
      projectId: payment.projectId,
      amount: payment.amount,
      currency: payment.currency,
      label: [
        payment.trigger === "on_52_episodes"
          ? `After ${PAYMENT_EPISODE_MILESTONE} episodes are published`
          : expectedPaymentTriggerLabel(payment.trigger, payment.fundingBasis),
        payment.dueDate && `Expected ${formatDate(payment.dueDate)}`,
        payment.invoiceNumber && `Invoice ${payment.invoiceNumber}`,
        payment.notes?.trim(),
      ].filter(Boolean).join(" · "),
    })),
    summary: {
      needsReviewCount,
      needsReviewAmount: (needsReviewCents / 100).toFixed(2),
      unallocatedCount,
      unallocatedAmount: (unallocatedCents / 100).toFixed(2),
      postedCount,
      postedAmount: (postedCents / 100).toFixed(2),
      currency: workspace.defaultCurrency,
    },
  };
}
