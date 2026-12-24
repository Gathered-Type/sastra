"use client";

import { ChevronDown, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { groupEnabled, groups, methodFor, methods, type Method, type Permission } from "@/lib/connector/permissions";
import { submitConnectorDecision, submitConnectorPermissions } from "@/lib/connector/review-actions";
import type { OwnSettings } from "@/lib/connector/reviews";
import { cn } from "@/lib/utils";

type Connection = OwnSettings["connections"][number];
type Request = OwnSettings["requests"][number];

function Identity({ connection }: { connection: Connection }) {
  return <span className="block text-sm [overflow-wrap:anywhere]">
    <strong>{connection.name}</strong> · {connection.hosts}
    <span className="block text-muted-foreground">Connected <DateTime iso={connection.connected} /></span>
  </span>;
}

function DateTime({ iso }: { iso: string }) {
  return <time dateTime={iso} suppressHydrationWarning>{new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>;
}

function Permissions({ connection }: { connection: Connection }) {
  const initial = groups.filter(g => groupEnabled(g, connection.permissions));
  const [enabled, setEnabled] = useState(initial);
  const original = initial.length ? methodFor(connection.permissions) : "buttons";
  const [method, setMethod] = useState<Method>(original);
  const [automatic, setAutomatic] = useState(connection.permissions.includes("personal"));
  const [pending, start] = useTransition();
  const router = useRouter();
  const dirty = groups.some(g => enabled.includes(g) !== initial.includes(g)) ||
    (enabled.length > 0 && method !== original) || automatic !== connection.permissions.includes("personal");
  const permissions: Permission[] = enabled.flatMap(g => [...g.keys, ...(method === "sastra" ? [] : g.buttons)]);
  if (permissions.includes("projects")) {
    if (automatic) permissions.push("personal");
    if (method === "replies") {
      for (const key of ["chatProjectCreation", "chatTaskCreation"] as const) {
        if (method !== original || connection.permissions.includes(key)) permissions.push(key);
      }
    }
  }
  function save() {
    start(async () => {
      try {
        const result = await submitConnectorPermissions({ consentId: connection.id, revision: connection.revision,
          permissions });
        if (result.error) toast.error(result.error);
        else toast.success("Permissions saved. Refresh the tools in your assistant.");
      } catch { toast.error("Could not confirm the change. Check your permissions again."); }
      router.refresh();
    });
  }

  const count = initial.length;
  return <Collapsible className="@container rounded-xl border bg-card">
    <CollapsibleTrigger className="group flex w-full cursor-pointer flex-col gap-3 rounded-xl p-4 text-left
      outline-none focus-visible:ring-2 focus-visible:ring-ring @lg:flex-row @lg:items-center @lg:justify-between">
      <span className="min-w-0">
        <Identity connection={connection} />
        <span className="mt-1 block text-sm font-medium">
          {dirty ? "Unsaved changes" : count === 0 ? "Read-only" : count === 1 ? "1 group enabled" : count + " groups enabled"}
        </span>
      </span>
      <span className={cn(buttonVariants({ variant: "outline" }), "min-h-11 gap-2 group-hover:bg-muted")}>
        <SlidersHorizontal aria-hidden="true" />
        <span className="group-data-open:hidden">Edit permissions</span>
        <span className="hidden group-data-open:inline">Hide permissions</span>
        <ChevronDown aria-hidden="true" className="transition-transform group-data-open:rotate-180 motion-reduce:transition-none" />
      </span>
    </CollapsibleTrigger>
    <CollapsiblePanel className="divide-y border-t px-4">
      {groups.map(group => {
        const id = "permission-" + connection.id + "-" + group.keys[0];
        return <div key={id} className="flex items-center justify-between gap-4 py-3">
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id}>{group.label}</Label>
            <p id={id + "-help"} className="max-w-prose text-sm text-muted-foreground">{group.detail}</p>
          </div>
          <Switch id={id} aria-label={group.label} aria-describedby={id + "-help"} disabled={pending}
            checked={enabled.includes(group)} onCheckedChange={checked =>
              setEnabled(old => checked ? [...old, group] : old.filter(g => g !== group))} />
        </div>;
      })}
      {enabled.length > 0 && <div className="space-y-2 py-4">
        <Label htmlFor={"method-" + connection.id}>How you approve</Label>
        <Select<Method> value={method} disabled={pending} onValueChange={v => v && setMethod(v)}>
          <SelectTrigger id={"method-" + connection.id} className="min-h-11 w-full max-w-md">
            <SelectValue>{methods[method]}</SelectValue>
          </SelectTrigger>
          <SelectContent>{(Object.keys(methods) as Method[]).map(key =>
            <SelectItem key={key} value={key}>{methods[key]}</SelectItem>)}</SelectContent>
        </Select>
        <p className="max-w-prose text-sm text-muted-foreground">{method === "sastra" ? "Open the Sastra link to review each request." :
          method === "buttons" ? "Use a trusted app that waits for your click. The Sastra review link is always available." :
          !permissions.includes("projects") ? "Replies require Projects and tasks. Changes in the other groups need a click." :
          "The assistant can submit a reply for " + (permissions.includes("chatProjectCreation") && permissions.includes("chatTaskCreation")
            ? "new projects and tasks" : permissions.includes("chatTaskCreation") ? "new tasks only" : "new projects only") +
          ". Sastra cannot verify who typed it. Other changes need a click."}</p>
        {automatic && permissions.includes("projects") && <Button variant="outline" type="button" disabled={pending}
          onClick={() => setAutomatic(false)}>Stop automatic personal tasks</Button>}
      </div>}
      <div className="space-y-3 py-4">
        <p className="text-sm text-muted-foreground">{initial.some(g => !enabled.includes(g)) ?
          "Removing access cancels pending requests for this assistant." :
          "Each change needs approval. Turn off all groups for read-only access."}</p>
        <Button type="button" disabled={!dirty || pending} onClick={save} data-agent-confirm="Changes the actions this assistant can request or perform">
          {pending ? "Saving…" : "Save permissions"}
        </Button>
      </div>
    </CollapsiblePanel>
  </Collapsible>;
}

function Review({ request, connection }: { request: Request; connection: Connection }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const [decision, setDecision] = useState("");
  function decide(choice: "approve" | "decline") {
    setDecision(choice);
    start(async () => {
      try {
        const result = await submitConnectorDecision(request.id, choice);
        if (result.error) toast.error(result.error);
        else toast.success(choice === "approve" ? "Action completed." : "Request declined.");
      } catch { toast.error("Check recent actions before trying again."); }
      router.refresh();
    });
  }
  const details = <dl className="space-y-3 rounded-lg bg-muted/50 p-3 text-sm">
    {request.preview.map(field => <div key={field.label}>
      <dt className="font-medium text-muted-foreground">{field.label}</dt>
      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]" dir="auto">{field.value}</dd>
    </div>)}
  </dl>;
  if (request.status !== "pending") return <Collapsible id={"request-" + request.id} className="rounded-xl border text-sm">
    <CollapsibleTrigger className="group flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl p-4 text-left font-medium focus-visible:ring-2 focus-visible:ring-ring">
      <span>{request.title} · {request.status} · <DateTime iso={request.created} /></span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform group-data-open:rotate-180 motion-reduce:transition-none" />
    </CollapsibleTrigger>
    <CollapsiblePanel><div className="space-y-3 px-4 pb-4"><Identity connection={connection} />{details}</div></CollapsiblePanel>
  </Collapsible>;
  return <article id={"request-" + request.id} className="scroll-mt-24 space-y-3 rounded-xl border bg-card p-4 target:border-primary">
    <h4 className="font-semibold">{request.title}</h4>
    <Identity connection={connection} />
    {request.upload && <a className="text-sm font-medium text-primary underline underline-offset-4"
      href={"/api/assistant-connector/uploads/" + request.id} download>Download file for review</a>}
    {request.channelId && <Link className="text-sm font-medium text-primary underline underline-offset-4" href={"/chat/" + request.channelId}>Open channel</Link>}
    {details}
    <p className="text-sm text-muted-foreground">Expires <DateTime iso={request.expires} /></p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" disabled={pending} onClick={() => decide("approve")} data-agent-confirm={request.title}>
        {pending && decision === "approve" ? "Working…" : request.sends ? "Approve and send" : request.upload ? "Approve and attach" : "Approve and apply"}
      </Button>
      <Button type="button" variant="outline" disabled={pending} onClick={() => decide("decline")}>
        {pending && decision === "decline" ? "Declining…" : "Decline"}
      </Button>
    </div>
  </article>;
}

export function ActionReviews({ connections, requests }: OwnSettings) {
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  function review(request: Request) {
    const connection = connections.find(c => c.id === request.consentId);
    return connection && <Review key={request.id} request={request} connection={connection} />;
  }
  const pending = requests.filter(r => r.status === "pending");
  const recent = requests.filter(r => r.status !== "pending");
  if (!connections.length) return null;
  return <>
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Requests for your approval</h3>
        <Button type="button" variant="outline" size="sm" disabled={refreshing} onClick={() => refresh(() => router.refresh())}>
          {refreshing ? "Checking…" : "Check for requests"}
        </Button>
      </div>
      {pending.length ? pending.map(review) : <p className="text-sm text-muted-foreground">No requests waiting for you.</p>}
    </section>
    <section className="space-y-3">
      <h3 className="font-semibold">Your assistants</h3>
      <p className="max-w-2xl text-sm text-muted-foreground">Check the address and connection date before giving an assistant more access.</p>
      {connections.map(c => <Permissions key={c.id + c.revision} connection={c} />)}
    </section>
    {recent.length > 0 && <section className="space-y-3"><h3 className="font-semibold">Recent actions</h3>{recent.map(review)}</section>}
  </>;
}
