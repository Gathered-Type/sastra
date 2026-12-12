import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  invoiceDeliveries,
  invoices,
  mouPayments,
  tasks,
  type InvoiceDeliveryChannel,
} from "@/lib/db/schema";
import { clearOverdueNotifications } from "@/lib/notifications";
import { revalidateForTask } from "@/lib/tasks/create";
import { reevaluateSharedMouPayments } from "@/lib/agreements/readiness-engine";

export type InvoiceDelivery = {
  invoiceId: string;
  sentByUserId: string | null;
  recipientEmail: string;
  ccEmails?: string[] | null;
  subject: string;
  emailThreadId?: string | null;
  emailMessageId?: string | null;
  evidence?: Array<{ requirement: string; url: string; fileId?: string }>;
  sentAt?: Date;
  channel: InvoiceDeliveryChannel;
};

/**
 * Record that an invoice reached the partner and do what follows: the invoice
 * becomes sent, its invoice task is done, and a shared MoU re-checks its
 * payments. Only an invoice still in `from` moves, so the same invoice is
 * never recorded twice. Returns null when it changed meanwhile.
 */
export async function finishInvoiceDelivery(
  delivery: InvoiceDelivery,
  options: { from: "issued" | "sending"; actorId: string | null; revalidate?: boolean }
) {
  const sent = await db.transaction(async (tx) => {
    const [invoice] = await tx
      .update(invoices)
      .set({ status: "sent" })
      .where(and(eq(invoices.id, delivery.invoiceId), eq(invoices.status, options.from)))
      .returning({
        projectId: invoices.projectId,
        paymentId: invoices.mouPaymentId,
        groupId: invoices.sharedMouGroupId,
        sponsorshipId: invoices.sponsorshipId,
      });
    if (!invoice) return null;
    await tx.insert(invoiceDeliveries).values({
      invoiceId: delivery.invoiceId,
      sentByUserId: delivery.sentByUserId,
      recipientEmail: delivery.recipientEmail,
      ccEmails: delivery.ccEmails?.length ? delivery.ccEmails : null,
      subject: delivery.subject,
      emailThreadId: delivery.emailThreadId ?? null,
      emailMessageId: delivery.emailMessageId ?? null,
      evidence: delivery.evidence ?? [],
      channel: delivery.channel,
      ...(delivery.sentAt ? { sentAt: delivery.sentAt } : {}),
    });
    return invoice;
  });
  if (!sent) return null;

  if (sent.paymentId && !sent.groupId) {
    const [payment] = await db
      .select({ taskId: mouPayments.invoiceTaskId })
      .from(mouPayments)
      .where(eq(mouPayments.id, sent.paymentId))
      .limit(1);
    if (payment?.taskId) {
      await db
        .update(tasks)
        .set({ status: "done", completedAt: new Date(), updatedAt: new Date() })
        .where(eq(tasks.id, payment.taskId));
      await clearOverdueNotifications(payment.taskId);
      if (options.revalidate !== false) await revalidateForTask(sent.projectId);
    }
  }
  if (sent.groupId) {
    await reevaluateSharedMouPayments({ groupId: sent.groupId, actorId: options.actorId });
  }
  return sent;
}
