import Link from "next/link";

import { ConnectorSettings } from "@/components/connector/connector-settings";
import { requireRole } from "@/lib/auth/guards";
import { listAssistantConnections } from "@/lib/connector/connections";
import { getConnectorSettings } from "@/lib/connector/settings";
import { CONNECTOR_MODULE } from "@/lib/connector/config";
import { moduleEnabled } from "@/lib/workspace/modules";
import { getWorkspaceSettings } from "@/lib/workspace/queries";

export const metadata = { title: "AI assistant connector" };

function Heading() {
  return (
    <header className="space-y-1">
      <h2 className="text-2xl font-semibold">AI assistant connector</h2>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Let an AI assistant, such as ChatGPT, read project status and project payments, so it can
        help draft replies to partners. It cannot change anything, and it cannot read donor
        records, email, chat, files, or tasks.{" "}
        <Link href="/help?topic=ai-assistant-connector" className="font-medium text-primary underline underline-offset-4">
          How it works
        </Link>
      </p>
    </header>
  );
}

export default async function AssistantConnectorSettingsPage() {
  await requireRole("admin");
  const workspace = await getWorkspaceSettings();
  if (!moduleEnabled(workspace.enabledModules, CONNECTOR_MODULE)) {
    return (
      <div className="space-y-3">
        <Heading />
        <p className="text-sm">
          Enable the AI assistant connector in{" "}
          <Link href="/settings/modules" className="font-medium text-primary underline underline-offset-4">
            Modules
          </Link>{" "}
          first.
        </p>
      </div>
    );
  }

  const connector = await getConnectorSettings();
  if (!connector.resource) {
    return (
      <div className="space-y-3">
        <Heading />
        <p className="max-w-2xl text-sm">
          The connector needs a secure web address. This Sastra does not use HTTPS, so an assistant
          cannot connect. Ask the person who hosts Sastra to set it up with HTTPS.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Heading />
      <ConnectorSettings
        address={connector.resource}
        allowedHosts={connector.allowedHosts}
        connections={await listAssistantConnections()}
      />
    </div>
  );
}
