import "server-only";

import { db } from "@/lib/db";
import { readOnlyDb } from "@/lib/db/read-only";

/** The read surface connector queries are written against. */
export type ConnectorReader = Pick<typeof db, "select" | "selectDistinct">;

/**
 * Run connector reads so that the database itself refuses any write.
 *
 * - When the deployment has a dedicated read-only database role
 *   (`ASSISTANT_DATABASE_RO_URL`), reads go through that connection.
 * - Otherwise they run on the app's own connection inside a `READ ONLY`
 *   transaction. PostgreSQL rejects every insert, update, delete, and schema
 *   change in such a transaction, so no extra database user is needed.
 *
 * Either way all queries of one tool call share one snapshot (`REPEATABLE
 * READ`), so the amounts in an answer agree with each other.
 */
export function connectorRead<T>(run: (reader: ConnectorReader) => Promise<T>): Promise<T> {
  const source = process.env.ASSISTANT_DATABASE_RO_URL ? readOnlyDb : db;
  return source.transaction((tx) => run(tx), {
    accessMode: "read only",
    isolationLevel: "repeatable read",
  });
}
