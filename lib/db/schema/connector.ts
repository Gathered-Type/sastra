import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { oauthConsent } from "./oauth";

/** No row means read-only. A change invalidates requests from the previous grant. */
export const connectorGrants = pgTable("connector_grants", {
  consentId: text("consent_id").primaryKey().references(() => oauthConsent.id, { onDelete: "cascade" }),
  permissions: text("permissions").array().notNull(),
  revision: uuid("revision").defaultRandom().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/** Separate from assistant conversations. Only the owner can decide a single request. */
export const connectorActions = pgTable("connector_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  consentId: text("consent_id").notNull().references(() => connectorGrants.consentId, { onDelete: "cascade" }),
  requestKey: text("request_key").notNull(),
  revision: uuid("revision").notNull(),
  operation: text("operation").notNull(),
  input: jsonb("input").$type<Record<string, unknown>>().notNull(),
  preview: jsonb("preview").$type<{ label: string; value: string }[]>().notNull(),
  fingerprint: text("fingerprint").notNull(),
  status: text("status").notNull().default("pending"),
  resultId: text("result_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  decidedAt: timestamp("decided_at"),
}, (t) => [
  uniqueIndex("connector_actions_key").on(t.consentId, t.requestKey),
  index("connector_actions_queue").on(t.consentId, t.status, t.createdAt),
]);
