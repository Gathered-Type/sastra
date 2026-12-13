import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { AuthCardShell } from "@/components/auth/auth-card-shell";
import { ConnectApproval } from "@/components/connector/connect-approval";
import { auth } from "@/lib/auth/auth";
import { getSession } from "@/lib/auth/guards";
import { isAdminRole } from "@/lib/auth/policy";
import {
  canUseConnector,
  isConnectorHostAllowed,
  redirectHost,
} from "@/lib/connector/config";
import { verifiedConsentRequest } from "@/lib/connector/consent-request";
import { getConnectorSettings } from "@/lib/connector/settings";
import { getWorkspaceSettings } from "@/lib/workspace/queries";

export const metadata = { title: "Connect an AI assistant" };
export const dynamic = "force-dynamic";

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <AuthCardShell title={title} description="No assistant was connected.">
      <div className="grid gap-4 text-sm">
        {children}
        <Link href="/dashboard" className="font-medium text-primary underline underline-offset-4">
          Go to Sastra
        </Link>
      </div>
    </AuthCardShell>
  );
}

/** The assistant chose its own name, so it is shown as a claim, never as proof. */
function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export default async function ConnectAssistantPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const connector = await getConnectorSettings();
  if (!connector.enabled) notFound();

  const session = await getSession();
  if (!session) redirect("/login");

  const request = await verifiedConsentRequest(await searchParams);
  if (!request) {
    return (
      <Notice title="This request has expired">
        <p>Go back to your AI assistant and connect again.</p>
      </Notice>
    );
  }

  if (!canUseConnector(session.user)) {
    return (
      <Notice title="Ask a manager to connect">
        <p>
          Only a manager or admin can connect an AI assistant. The assistant can read payment
          amounts.
        </p>
      </Notice>
    );
  }

  const redirectUri = request.get("redirect_uri");
  const host = redirectHost(redirectUri);
  if (!isConnectorHostAllowed(redirectUri, connector.allowedHosts)) {
    return (
      <Notice title="This assistant is not allowed yet">
        <p>The assistant wants to send its answer to this address:</p>
        <p className="rounded-lg border bg-muted/40 px-3 py-2 font-semibold [overflow-wrap:anywhere]">
          {host ?? "An address Sastra does not accept"}
        </p>
        <p>It is not on this workspace&apos;s allowed list.</p>
        {host && isAdminRole(session.user) ? (
          <p>
            If you trust it, add it in{" "}
            <Link
              href="/settings/assistant-connector"
              className="font-medium text-primary underline underline-offset-4"
            >
              Settings
            </Link>
            . Then go back to the assistant and connect again.
          </p>
        ) : (
          <p>Ask an admin to allow it in Settings. Then connect again.</p>
        )}
      </Notice>
    );
  }

  let clientName: string | null = null;
  try {
    const client = await auth.api.getOAuthClientPublic({
      query: { client_id: request.get("client_id") ?? "" },
      headers: await headers(),
    });
    clientName = clean(client?.client_name, 80);
  } catch {
    return (
      <Notice title="This assistant is not known">
        <p>Go back to your AI assistant and connect again.</p>
      </Notice>
    );
  }

  const workspace = await getWorkspaceSettings();
  const workspaceName = clean(workspace.orgName, 80) ?? "this workspace";
  const clientId = request.get("client_id") ?? "";
  // These standard scopes let the assistant ask who approved it.
  const scopes = (request.get("scope") ?? "").split(/\s+/);
  const sharesIdentity = scopes.includes("profile") || scopes.includes("email");
  const clientHost = /^https:\/\//i.test(clientId) ? redirectHost(clientId) : null;

  return (
    <AuthCardShell
      title="Connect an AI assistant"
      description={`An assistant wants to read project information from ${workspaceName}.`}
    >
      <div className="grid gap-5 text-sm">
        <dl className="grid gap-3 rounded-lg border bg-muted/40 p-3">
          <div className="grid gap-0.5">
            <dt className="text-muted-foreground">Answers go to</dt>
            <dd className="text-base font-semibold [overflow-wrap:anywhere]">{host}</dd>
          </div>
          {clientHost && clientHost !== host ? (
            <div className="grid gap-0.5">
              <dt className="text-muted-foreground">Assistant address</dt>
              <dd className="font-medium [overflow-wrap:anywhere]">{clientHost}</dd>
            </div>
          ) : null}
          <div className="grid gap-0.5">
            <dt className="text-muted-foreground">It calls itself</dt>
            <dd className="break-words font-medium">{clientName ?? "No name given"}</dd>
          </div>
        </dl>
        <p className="text-muted-foreground">
          Check the address. The name is chosen by the assistant and can be copied by anyone.
        </p>

        <section className="grid gap-2">
          <h2 className="font-semibold">It can read</h2>
          <ul className="grid list-disc gap-1 pl-5">
            <li>Project titles, status, stages, and dates</li>
            <li>Partner names</li>
            <li>Project payments with amounts: expected payments, funding received, sponsorships, and invoices</li>
            {sharesIdentity ? <li>Your name and email address</li> : null}
          </ul>
        </section>
        <section className="grid gap-2">
          <h2 className="font-semibold">New connections cannot</h2>
          <ul className="grid list-disc gap-1 pl-5">
            <li>Change anything in Sastra</li>
            <li>Read donor records, email, chat, files, or tasks</li>
          </ul>
        </section>
        <p className="text-muted-foreground">
          Manage extra permissions in Settings → AI connector. Reconnecting an existing assistant may keep permissions you already gave it. Channel messages and email always require your approval. An admin can disconnect it at any time.
        </p>

        <ConnectApproval />
      </div>
    </AuthCardShell>
  );
}
