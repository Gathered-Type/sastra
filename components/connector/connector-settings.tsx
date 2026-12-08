"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";

import { CopyAddressButton } from "@/components/settings/copy-address-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePropState } from "@/hooks/use-prop-state";
import {
  addAssistantConnectorHost,
  removeAssistantConnectorHost,
  revokeAssistantConnection,
} from "@/lib/connector/actions";
import { normalizeConnectorHost } from "@/lib/connector/config";
import type { AssistantConnection } from "@/lib/connector/connections";
import { confirmDialog } from "@/lib/dialog-requests";

function connectedOn(iso: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(iso));
}

export function ConnectorSettings({
  address,
  allowedHosts,
  connections,
}: {
  address: string;
  allowedHosts: string[];
  connections: AssistantConnection[];
}) {
  const router = useRouter();
  const [hosts, setHosts] = usePropState(allowedHosts);
  const [visibleConnections, setVisibleConnections] = usePropState(connections);
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [, start] = useTransition();

  function addHost(event: React.FormEvent) {
    event.preventDefault();
    const host = normalizeConnectorHost(value);
    if (!host) {
      setFieldError("Enter a website address like chatgpt.com.");
      return;
    }
    setFieldError(null);
    if (hosts.includes(host)) {
      setValue("");
      return;
    }
    const previous = hosts;
    setHosts([...hosts, host].sort());
    setValue("");
    start(async () => {
      try {
        const result = await addAssistantConnectorHost({ host });
        if (result.error) throw new Error(result.error);
        if (result.hosts) setHosts(result.hosts);
        router.refresh();
      } catch (error) {
        setHosts(previous);
        setValue(host);
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : "Couldn't allow that address. Check your internet and try again."
        );
      }
    });
  }

  async function removeHost(host: string) {
    const affected = visibleConnections.filter((connection) => connection.hosts.includes(host));
    const confirmed = await confirmDialog(
      affected.length
        ? `Stop allowing ${host}? This disconnects ${affected.length} connected ${affected.length === 1 ? "assistant" : "assistants"}.`
        : `Stop allowing ${host}?`,
      { confirmLabel: "Stop allowing", destructive: true }
    );
    if (!confirmed) return;
    const previousHosts = hosts;
    const previousConnections = visibleConnections;
    setHosts(hosts.filter((item) => item !== host));
    setVisibleConnections(visibleConnections.filter((connection) => !connection.hosts.includes(host)));
    start(async () => {
      try {
        const result = await removeAssistantConnectorHost({ host });
        if (result.error) throw new Error(result.error);
        if (result.hosts) setHosts(result.hosts);
        router.refresh();
      } catch (error) {
        setHosts(previousHosts);
        setVisibleConnections(previousConnections);
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : "Couldn't remove that address. Check your internet and try again."
        );
      }
    });
  }

  async function disconnect(connection: AssistantConnection) {
    const name = connection.assistantName ?? "this assistant";
    const confirmed = await confirmDialog(
      `Disconnect ${name} for ${connection.teammateName}? It loses access right away.`,
      { confirmLabel: "Disconnect", destructive: true }
    );
    if (!confirmed) return;
    const previous = visibleConnections;
    setVisibleConnections(visibleConnections.filter((item) => item.id !== connection.id));
    start(async () => {
      try {
        const result = await revokeAssistantConnection({ id: connection.id });
        if (result.error) throw new Error(result.error);
        router.refresh();
      } catch (error) {
        setVisibleConnections(previous);
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : "Couldn't disconnect the assistant. Check your internet and try again."
        );
      }
    });
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-xl border bg-card p-4 md:p-5">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">1. Allow the assistant&apos;s address</h3>
          <p className="max-w-2xl text-sm text-muted-foreground">
            An assistant can connect only if its sign-in answer goes to an address on this list.
            ChatGPT uses chatgpt.com. If another assistant is refused, its sign-in page shows the
            address to add.
          </p>
        </div>
        {hosts.length ? (
          <ul className="flex flex-wrap gap-2" aria-label="Allowed addresses">
            {hosts.map((host) => (
              <li
                key={host}
                className="flex items-center gap-1 rounded-lg border bg-background py-1 pl-3 pr-1 text-sm"
              >
                <span className="break-all font-medium">{host}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-9"
                  aria-label={`Stop allowing ${host}`}
                  onClick={() => removeHost(host)}
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No address is allowed yet, so no assistant can connect.
          </p>
        )}
        <form onSubmit={addHost} className="grid max-w-md gap-2" noValidate>
          <Label htmlFor="connector-host">Address to allow</Label>
          <div className="flex gap-2">
            <Input
              id="connector-host"
              className="h-10"
              value={value}
              placeholder="chatgpt.com"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? "connector-host-error" : undefined}
              onChange={(event) => {
                setValue(event.target.value);
                if (fieldError) setFieldError(null);
              }}
            />
            <Button type="submit" variant="outline" className="shrink-0">
              <Plus className="size-4" aria-hidden /> Allow address
            </Button>
          </div>
          {fieldError ? (
            <p id="connector-host-error" role="alert" className="text-sm text-destructive">
              {fieldError}
            </p>
          ) : null}
        </form>
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4 md:p-5">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">2. Add the connector in your assistant</h3>
          <p className="max-w-2xl text-sm text-muted-foreground">
            In the assistant, add a custom connector (also called a custom MCP server) and paste
            this address. The assistant then opens Sastra so a manager or admin can sign in and
            approve it.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <code className="break-all rounded-lg border bg-background px-3 py-2 text-sm">{address}</code>
          <CopyAddressButton address={address} />
        </div>
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4 md:p-5">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">Connected assistants</h3>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Each assistant reads with one teammate&apos;s approval. Disconnecting ends its access right
            away.
          </p>
        </div>
        {visibleConnections.length ? (
          <ul className="divide-y rounded-lg border bg-background">
            {visibleConnections.map((connection) => (
              <li key={connection.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0 space-y-0.5 text-sm">
                  <p className="break-words font-medium">
                    {connection.assistantName ?? "Unnamed assistant"}
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · {connection.hosts.join(", ") || "unknown address"}
                    </span>
                  </p>
                  <p className="text-muted-foreground">
                    Approved by {connection.teammateName} on {connectedOn(connection.connectedAt)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9"
                  data-agent-confirm={`Disconnects ${connection.assistantName ?? "this assistant"}`}
                  onClick={() => disconnect(connection)}
                >
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No assistant is connected.</p>
        )}
      </section>
    </div>
  );
}
