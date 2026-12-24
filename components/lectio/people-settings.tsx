"use client";

import { useState, type ReactElement } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { confirmLectioPerson, listLectioPeople, removeLectioPerson } from "@/lib/lectio/actions";

type People = Exclude<Awaited<ReturnType<typeof listLectioPeople>>, { error: string }>;
type Person = People["local"][number];
type Row = {
  person: Person;
  localId?: string;
  status: "draft" | "unconfirmed" | "matched";
  pending?: "save" | "remove";
  error?: string;
};

function emailKey(person: Person) {
  return person.email.trim().toLowerCase();
}

function uniqueEmails(people: Person[]) {
  const byEmail = new Map<string, string | null>();
  for (const person of people) {
    const email = emailKey(person);
    if (/^[^@\s]+@[^@\s]+$/.test(email)) byEmail.set(email, byEmail.has(email) ? null : person.id);
  }
  return byEmail;
}

function initialRows({ remote, local, linked }: People): Row[] {
  const lectio = uniqueEmails(remote);
  const sastra = uniqueEmails(local);
  const taken = new Set(linked.map(match => match.localId));
  const existing = new Map(linked.map(match => [match.remoteId, match]));
  return remote.map(person => {
    const match = existing.get(person.id);
    if (match) return { person, localId: match.localId, status: match.confirmed ? "matched" : "unconfirmed" };

    const email = emailKey(person);
    const suggestion = lectio.get(email) === person.id && sastra.get(email);
    return { person, status: "draft", localId: suggestion && !taken.has(suggestion) ? suggestion : undefined };
  });
}

export function PeopleSettings({ connectionId }: { connectionId: string }) {
  const [data, setData] = useState<People | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const result = await listLectioPeople(connectionId);
      if ("error" in result) throw new Error(result.error);
      setData(result);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not load teammates. Try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-4 border-t pt-4">
      {data ? <Teammates connectionId={connectionId} data={data} /> : (
        <Button variant="outline" size="sm" disabled={loading} onClick={load}>
          {loading ? "Loading teammates…" : "Match teammates"}
        </Button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    </div>
  );
}

function Teammates({ connectionId, data }: { connectionId: string; data: People }) {
  const [rows, setRows] = useState(() => initialRows(data));
  const local = new Map(data.local.map(person => [person.id, person]));
  // Links to people missing from the Lectio roster still reserve their Sastra account.
  const visible = new Set(rows.map(row => row.person.id));
  const taken = new Set(data.linked.filter(link => !visible.has(link.remoteId)).map(link => link.localId));
  for (const row of rows) {
    if (row.localId && (row.status !== "draft" || row.pending)) taken.add(row.localId);
  }
  const options = data.local.filter(person => !taken.has(person.id)).map(option => (
    <SelectItem key={option.id} value={option.id} label={`${option.name} · ${option.email}`} />
  ));
  const confirmed = rows.filter(row => row.status === "matched" && !row.pending).length;

  function change(row: Row, patch: Partial<Row>) {
    setRows(previous => previous.map(item => item.person.id === row.person.id ? { ...item, ...patch } : item));
  }

  async function save(row: Row, remove: boolean) {
    const { person, localId } = row;
    if (!localId || row.pending || (row.status === "draft" && taken.has(localId))) return;
    change(row, { pending: remove ? "remove" : "save", error: undefined });
    try {
      const result = remove
        ? await removeLectioPerson(connectionId, person.id, localId)
        : await confirmLectioPerson(connectionId, person.id, localId);
      if ("error" in result) throw new Error(result.error);
      setRows(previous => previous.map(item => {
        if (item.person.id === person.id) {
          return remove ? { person, status: "draft" } : { person, localId, status: "matched" };
        }
        if (item.status === "draft" && item.localId === localId) return { person: item.person, status: "draft" };
        return item;
      }));
    } catch (error) {
      change(row, { pending: undefined, error: error instanceof Error ? error.message : "Could not update this match. Try again." });
    }
  }

  if (!data.remote.length) return <p className="text-sm">No teammates found in Lectio.</p>;

  return (
    <div className="@container/matches space-y-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-medium">Match teammates</h4>
        <span aria-live="polite" className="text-muted-foreground">{confirmed} of {data.remote.length} matched</span>
      </div>
      <p className="text-muted-foreground">
        Sastra suggests accounts with the same email. Check both accounts before you confirm.
        A match lets teammates use their existing permissions in both apps. Shared sign-in is separate.
      </p>
      <div aria-hidden className="hidden gap-3 border-b pt-2 pb-1 text-xs font-medium text-muted-foreground @[36rem]/matches:grid @[36rem]/matches:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_8rem]">
        <span>Lectio</span><span>Sastra</span>
      </div>
      <ul className="divide-y">
        {rows.map(row => (
          <MatchRow
            key={row.person.id}
            row={row}
            selected={row.localId ? local.get(row.localId) : undefined}
            options={options}
            reserved={row.status === "draft" && !!row.localId && taken.has(row.localId)}
            onChoose={id => change(row, { localId: id || undefined, error: undefined })}
            onSave={remove => save(row, remove)}
          />
        ))}
      </ul>
    </div>
  );
}

function Account({ person }: { person: Person }) {
  return (
    <span className="block min-w-0 wrap-anywhere whitespace-normal">
      <span className="block font-medium">{person.name}</span>
      <span className="block font-normal text-muted-foreground">{person.email}</span>
    </span>
  );
}

function MatchRow({ row, selected, options, reserved, onChoose, onSave }: {
  row: Row;
  selected?: Person;
  options: ReactElement[];
  reserved: boolean;
  onChoose: (id: string | null) => void;
  onSave: (remove: boolean) => void;
}) {
  const { person, status, pending, error } = row;
  const linked = status !== "draft";
  const [reviewRemove, setReviewRemove] = useState(false);

  return (
    <li className="grid items-center gap-3 py-4 @[36rem]/matches:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_8rem]">
      <div className="min-w-0">
        <span className="mb-1 block text-xs text-muted-foreground @[36rem]/matches:sr-only">Lectio</span>
        <Account person={person} />
      </div>
      {pending === "remove" ? (
        <p role="status" className="col-span-full text-muted-foreground @[36rem]/matches:col-span-2">Removing match…</p>
      ) : <>
        {linked ? (
          <div className="min-w-0">
            <span className="mb-1 block text-xs text-muted-foreground @[36rem]/matches:sr-only">Sastra</span>
            {selected ? <Account person={selected} /> : "Account unavailable"}
          </div>
        ) : (
          <Field className="min-w-0 gap-1">
            <FieldLabel className="text-xs font-normal text-muted-foreground @[36rem]/matches:sr-only">
              Sastra<span className="sr-only"> teammate for {person.email}</span>
            </FieldLabel>
            <Select
              value={selected?.id ?? null}
              onValueChange={onChoose}
              disabled={!!pending || (!options.length && !selected)}
            >
              <SelectTrigger className="h-auto min-h-11 w-full text-left whitespace-normal">
                <SelectValue>
                  {() => selected ? <Account person={selected} /> : options.length ? "Choose teammate" : "No available teammates"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} keepMounted={false}>
                <SelectItem value="">Leave unmatched</SelectItem>
                {options}
              </SelectContent>
            </Select>
          </Field>
        )}
        <div className="flex flex-wrap items-center justify-between gap-1 empty:hidden @[36rem]/matches:flex-col">
          {status === "matched" ? (
            <span className="flex items-center gap-1 font-medium"><Check aria-hidden className="size-4" />Matched</span>
          ) : selected && !reviewRemove ? <>
            <span className="text-xs text-muted-foreground">{emailKey(selected) === emailKey(person) ? "Same email" : "Different emails"}</span>
            <Button size="sm" variant="outline" disabled={reserved || !!pending}
              aria-label={`${pending ? "Saving match" : "Confirm match"} for ${person.email}`}
              data-agent-confirm={`Match Lectio ${person.email} with Sastra ${selected.email}`}
              onClick={() => onSave(false)}>
              {pending === "save" ? "Saving…" : "Confirm match"}
            </Button>
          </> : null}
          {linked && !reviewRemove && (
            <Button size="sm" variant="ghost" disabled={!!pending} aria-label={`Remove match for ${person.email}`}
              onClick={() => setReviewRemove(true)}>
              Remove match
            </Button>
          )}
        </div>
        {reviewRemove && linked && (
          <div className="col-span-full space-y-2 rounded-lg bg-muted p-3">
            <p className="font-medium">Remove this match?</p>
            <p>Sastra refreshes assignments and stops pending requests for this match. Accounts, history and shared sign-in stay unchanged.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="destructive" data-agent-confirm={`Remove the match for ${person.email}`} onClick={() => { setReviewRemove(false); onSave(true); }}>
                Confirm removal
              </Button>
              <Button size="sm" variant="outline" onClick={() => setReviewRemove(false)}>Cancel</Button>
            </div>
          </div>
        )}
      </>}
      {error && <p role="alert" className="col-span-full text-destructive">{error}</p>}
    </li>
  );
}
