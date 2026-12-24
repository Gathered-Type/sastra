"use server";

import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { requireRole } from "@/lib/auth/operation-actor";
import { db } from "@/lib/db";
import { partnerContacts, partners } from "@/lib/db/schema";
import { findOrCreatePartnerContact } from "./find-or-create";
import { refreshPartnerInvoices } from "@/lib/budget/actions";

const orgSchema = z.object({
  name: z.string().trim().min(1).max(200),
  website: z.string().trim().max(300).optional(),
  billingAddress: z.string().trim().max(1000).optional(),
  notes: z.string().trim().max(2000).optional(),
});

const contactSchema = z.object({
  firstName: z.string().trim().max(120).optional(),
  lastName: z.string().trim().max(120).optional(),
  email: z.string().trim().max(320).optional(),
  phone: z.string().trim().max(60).optional(),
  role: z.string().trim().max(120).optional(),
  isPrimary: z.boolean().optional(),
});
const createSchema = orgSchema.extend({ contact: contactSchema.optional() });
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function createPartner(input: z.input<typeof createSchema>) {
  const { user } = await requireRole("manager");
  const data = createSchema.parse(input);
  const link = await db.transaction((tx) => findOrCreatePartnerContact(tx, {
    org: data.name,
    website: data.website,
    billingAddress: data.billingAddress,
    notes: data.notes,
    createdBy: user.id,
    ...data.contact,
  }));
  revalidatePath("/settings/partners");
  return { id: link.partnerId, contactId: link.partnerContactId };
}

const orgUpdateSchema = orgSchema.partial();

export async function updatePartner(
  id: string,
  input: z.input<typeof orgUpdateSchema>
) {
  await requireRole("manager");
  const data = orgUpdateSchema.parse(input);
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (data.name !== undefined) set.name = data.name;
  if (data.billingAddress !== undefined) set.billingAddress = data.billingAddress || null;
  if (data.website !== undefined) set.website = data.website || null;
  if (data.notes !== undefined) set.notes = data.notes || null;
  await db.update(partners).set(set).where(eq(partners.id, id));
  revalidatePath("/settings/partners");
  if (data.billingAddress !== undefined || data.name !== undefined) {
    return refreshPartnerInvoices(id);
  }
  return {};
}

export async function deletePartner(id: string) {
  await requireRole("manager");
  await db.delete(partners).where(eq(partners.id, id));
  revalidatePath("/settings/partners");
  return {};
}

export async function addPartnerContact(
  partnerId: string,
  input: z.input<typeof contactSchema>
) {
  await requireRole("manager");
  const data = contactSchema.parse(input);
  const row = await db.transaction(async (tx) => {
    const [contact] = await tx
      .insert(partnerContacts)
      .values({
        partnerId,
        firstName: data.firstName || null,
        lastName: data.lastName || null,
        email: data.email || null,
        phone: data.phone || null,
        role: data.role || null,
      })
      .returning({ id: partnerContacts.id });
    if (data.isPrimary) await makePrimary(tx, contact.id, partnerId);
    return contact;
  });
  revalidatePath("/settings/partners");
  return { id: row.id };
}

export async function updatePartnerContact(
  id: string,
  input: z.input<typeof contactSchema>
) {
  await requireRole("manager");
  const data = contactSchema.parse(input);
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (data.firstName !== undefined) set.firstName = data.firstName || null;
  if (data.lastName !== undefined) set.lastName = data.lastName || null;
  if (data.email !== undefined) set.email = data.email || null;
  if (data.phone !== undefined) set.phone = data.phone || null;
  if (data.role !== undefined) set.role = data.role || null;
  await db.update(partnerContacts).set(set).where(eq(partnerContacts.id, id));
  revalidatePath("/settings/partners");
  return {};
}

export async function deletePartnerContact(id: string) {
  await requireRole("manager");
  await db.delete(partnerContacts).where(eq(partnerContacts.id, id));
  revalidatePath("/settings/partners");
  return {};
}

/** Serialize primary changes for this partner and update all flags together. */
async function makePrimary(tx: Tx, contactId: string, partnerId: string) {
  await tx.select({ id: partners.id }).from(partners)
    .where(eq(partners.id, partnerId)).for("no key update");
  const updated = await tx
    .update(partnerContacts)
    .set({ isPrimary: sql`${partnerContacts.id} = ${contactId}`, updatedAt: new Date() })
    .where(eq(partnerContacts.partnerId, partnerId))
    .returning({ id: partnerContacts.id });
  if (!updated.some((contact) => contact.id === contactId)) {
    throw new Error("This contact is no longer available.");
  }
}

export async function setPrimaryPartnerContact(id: string) {
  await requireRole("manager");
  await db.transaction(async (tx) => {
    const [contact] = await tx
      .select({ partnerId: partnerContacts.partnerId })
      .from(partnerContacts)
      .where(eq(partnerContacts.id, id))
      .limit(1);
    if (!contact) throw new Error("This contact is no longer available.");
    await makePrimary(tx, id, contact.partnerId);
  });
  revalidatePath("/settings/partners");
  return {};
}
