import { and, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { getSession } from "@/lib/auth/guards";
import { checkConnectorAccess } from "@/lib/connector/access";
import { getConnectorSettings } from "@/lib/connector/settings";
import { readStagedFile } from "@/lib/connector/uploads";
import { db } from "@/lib/db";
import { connectorActions as actions, oauthConsent } from "@/lib/db/schema";
import { fileContentDisposition } from "@/lib/files/document-name";

// An owner-only attachment download, never a preview rendered on our origin.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  const { id } = await params;
  const unavailable = () => new Response("File unavailable", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!session || !z.uuid().safeParse(id).success || !(await getConnectorSettings()).enabled) return unavailable();
  const [row] = await db.select({ request: actions, clientId: oauthConsent.clientId }).from(actions)
    .innerJoin(oauthConsent, eq(oauthConsent.id, actions.consentId))
    .where(and(eq(actions.id, id), eq(oauthConsent.userId, session.user.id), inArray(actions.operation, ["project_file", "direct_message", "project_setup"]),
      eq(actions.status, "pending"), gt(actions.expiresAt, new Date())));
  if (!row) return unavailable();
  const operation = row.request.operation;
  const access = await checkConnectorAccess({ userId: session.user.id, clientId: row.clientId });
  if (!access.ok || row.request.consentId !== access.consentId || row.request.revision !== access.revision ||
    !access.permissions.includes(operation === "project_setup" ? "setup" : operation === "direct_message" ? "direct" : "uploads")) return unavailable();
  try {
    const metadata = operation === "project_file" ? row.request.input : row.request.input.attachment;
    if (!metadata) return unavailable();
    const { file, bytes } = await readStagedFile(id, metadata as Record<string, unknown>);
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Disposition": fileContentDisposition(file.originalName),
      "Content-Type": "application/octet-stream", "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
    } });
  } catch {
    return unavailable();
  }
}
