import { sql } from "drizzle-orm";
import { check, date, index, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { user } from "./auth";
import { donations } from "./donations";
import { projects } from "./projects";

export const bookSeries = pgTable("book_series", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  currency: text("currency").notNull(),
  status: text("status").$type<"open" | "closed" | "archived">().notNull().default("open"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  check("book_series_status_check", sql`${table.status} in ('open', 'closed', 'archived')`),
]);

export type SeriesCostLine = { id: string; label: string; amount: string; category: string };

export const bookSeriesBooks = pgTable("book_series_books", {
  id: uuid("id").primaryKey().defaultRandom(),
  seriesId: uuid("series_id").notNull().references(() => bookSeries.id, { onDelete: "restrict" }),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "restrict" }),
  scope: text("scope").notNull().default(""),
  costLines: jsonb("cost_lines").$type<SeriesCostLine[]>().notNull().default([]),
  estimatedCost: numeric("estimated_cost", { precision: 14, scale: 2 }),
  otherFunding: numeric("other_funding", { precision: 14, scale: 2 }).notNull().default("0"),
  coverageNote: text("coverage_note"),
  goal: numeric("goal", { precision: 14, scale: 2 }),
  status: text("status").$type<"active" | "funded" | "removed">().notNull().default("active"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  index("book_series_books_series_idx").on(table.seriesId),
  uniqueIndex("book_series_books_active_project_uq").on(table.projectId).where(sql`${table.status} = 'active'`),
  check("book_series_books_goal_check", sql`${table.goal} >= 0 and ${table.otherFunding} >= 0`),
  check("book_series_books_status_check", sql`${table.status} in ('active', 'funded', 'removed')`),
]);

export const bookSeriesCampaigns = pgTable("book_series_campaigns", {
  key: text("key").primaryKey(),
  seriesId: uuid("series_id").notNull().references(() => bookSeries.id, { onDelete: "restrict" }),
  label: text("label").notNull(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [index("book_series_campaigns_series_idx").on(table.seriesId)]);

/** One external ledger entry per confirmed donation share. */
export const bookSeriesGifts = pgTable("book_series_gifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  seriesId: uuid("series_id").notNull().references(() => bookSeries.id, { onDelete: "restrict" }),
  donationId: uuid("donation_id").notNull().references(() => donations.id, { onDelete: "restrict" }),
  gross: numeric("gross", { precision: 14, scale: 2 }).notNull(),
  net: numeric("net", { precision: 14, scale: 2 }).notNull(),
  refundOfId: uuid("refund_of_id").references((): AnyPgColumn => bookSeriesGifts.id, { onDelete: "restrict" }),
  donationDate: date("donation_date").notNull(),
  voidedAt: timestamp("voided_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  index("book_series_gifts_series_idx").on(table.seriesId),
  index("book_series_gifts_donation_idx").on(table.donationId),
  index("book_series_gifts_refund_idx").on(table.refundOfId),
  uniqueIndex("book_series_gifts_live_destination_uq").on(table.donationId, table.seriesId).where(sql`${table.voidedAt} is null`),
  check("book_series_gifts_amount_check", sql`(
    (${table.refundOfId} is null and ${table.gross} > 0 and ${table.net} between 0 and ${table.gross}) or
    (${table.refundOfId} is not null and ${table.gross} < 0 and ${table.net} between ${table.gross} and 0)
  )`),
]);

/** Internal money only. Book Budgets read this table separately from receipts. */
export const bookSeriesTransfers = pgTable("book_series_transfers", {
  id: uuid("id").primaryKey(),
  bookId: uuid("book_id").notNull().references(() => bookSeriesBooks.id, { onDelete: "restrict" }),
  net: numeric("net", { precision: 14, scale: 2 }).notNull(),
  scope: text("scope").notNull(),
  reason: text("reason"),
  refundId: uuid("refund_id").references(() => bookSeriesGifts.id, { onDelete: "restrict" }),
  bookedOn: date("booked_on").notNull(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  index("book_series_transfers_book_idx").on(table.bookId),
  check("book_series_transfers_amount_check", sql`${table.net} <> 0`),
]);

export const bookSeriesTransferSources = pgTable("book_series_transfer_sources", {
  transferId: uuid("transfer_id").notNull().references(() => bookSeriesTransfers.id, { onDelete: "restrict" }),
  giftId: uuid("gift_id").notNull().references(() => bookSeriesGifts.id, { onDelete: "restrict" }),
  net: numeric("net", { precision: 14, scale: 2 }).notNull(),
}, table => [
  primaryKey({ columns: [table.transferId, table.giftId] }),
  index("book_series_transfer_sources_gift_idx").on(table.giftId),
  check("book_series_transfer_sources_amount_check", sql`${table.net} <> 0`),
]);

export const bookSeriesChanges = pgTable("book_series_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  seriesId: uuid("series_id").notNull().references(() => bookSeries.id, { onDelete: "restrict" }),
  bookId: uuid("book_id").references(() => bookSeriesBooks.id, { onDelete: "restrict" }),
  event: text("event").notNull(),
  before: jsonb("before").$type<Record<string, unknown>>(),
  after: jsonb("after").$type<Record<string, unknown>>(),
  reason: text("reason"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [index("book_series_changes_series_idx").on(table.seriesId, table.createdAt)]);
