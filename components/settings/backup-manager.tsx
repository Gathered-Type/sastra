"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { backUpDatabaseNow, saveDatabaseBackupSettings } from "@/lib/backup/actions";
import type { BackupFrequency, BackupPageData } from "@/lib/backup/logic";

const FREQUENCY_OPTIONS: { value: BackupFrequency; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
];

function formatWhen(iso: string, timeZone: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(date);
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function statusLabel(status: BackupPageData["history"][number]["status"]): string {
  if (status === "succeeded") return "Saved";
  if (status === "failed") return "Failed";
  return "Running";
}

export function BackupManager({
  data,
  timeZone,
}: {
  data: BackupPageData;
  timeZone: string;
}) {
  const router = useRouter();
  const [frequency, setFrequency] = useState<BackupFrequency>(data.frequency);
  const [retention, setRetention] = useState(String(data.retention));
  const [saving, setSaving] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const backupBusy = backingUp || data.running;

  async function onSave() {
    setSaving(true);
    try {
      const result = await saveDatabaseBackupSettings({
        frequency,
        retention: Number(retention),
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success("Backup settings saved.");
      router.refresh();
    } catch {
      toast.error("Backup settings could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function onBackup() {
    setBackingUp(true);
    try {
      const result = await backUpDatabaseNow();
      if (!result.ok) {
        toast.error(result.error.message);
      } else {
        toast.success(result.data?.note ?? "Backup saved.");
      }
      router.refresh();
    } catch {
      toast.error("The backup did not finish. Check the history below.");
    } finally {
      setBackingUp(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold">Backups</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Save a copy of the whole database to private backup storage. Uploaded files stay in the file bucket and are not part of this copy.
          Each installation needs its own backup bucket, or its own <span className="font-mono">BACKUP_S3_PREFIX</span>. If two installations share a bucket and a prefix, one can delete the other’s old backups.
        </p>
      </div>

      <section className="space-y-3" aria-labelledby="backup-status-heading">
        <h2 id="backup-status-heading" className="text-sm font-medium">Status</h2>
        <dl className="grid gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">Backup storage</dt>
            <dd>{data.storageConfigured ? "Ready" : data.storageMessage}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Last successful backup</dt>
            <dd>
              {data.lastSuccess
                ? `${formatWhen(data.lastSuccess.at, timeZone)}${data.lastSuccess.sizeBytes != null ? ` · ${formatBytes(data.lastSuccess.sizeBytes)}` : ""}`
                : "No successful backup yet."}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Last failed backup</dt>
            <dd>
              {data.lastFailure
                ? `${formatWhen(data.lastFailure.at, timeZone)} · ${data.lastFailure.error}`
                : "No failed backup."}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Next backup</dt>
            <dd>
              {data.frequency === "off"
                ? "Backups are off."
                : data.nextDueAt
                  ? `${formatWhen(data.nextDueAt, timeZone)}. ${data.scheduleNote}`
                  : data.scheduleNote}
            </dd>
          </div>
        </dl>
        <Button
          type="button"
          disabled={!data.storageConfigured || backupBusy}
          onClick={onBackup}
        >
          {backupBusy ? "Saving a backup…" : "Back up now"}
        </Button>
        {!data.storageConfigured ? (
          <p className="text-sm text-muted-foreground">
            Back up now stays off until backup storage is set up.
          </p>
        ) : null}
      </section>

      <section className="space-y-4" aria-labelledby="backup-settings-heading">
        <h2 id="backup-settings-heading" className="text-sm font-medium">Schedule</h2>
        <p className="text-sm text-muted-foreground">
          Review how many copies to keep, then choose <strong>Save backup settings</strong>.
        </p>
        <Field>
          <FieldLabel>How often</FieldLabel>
          <Select
            value={frequency}
            onValueChange={(value: BackupFrequency | null) => {
              if (value) setFrequency(value);
            }}
          >
            <SelectTrigger className="w-full max-w-xs" aria-label="How often">
              <SelectValue>
                {(value: BackupFrequency | null) =>
                  FREQUENCY_OPTIONS.find((option) => option.value === value)?.label ?? "Every month"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {FREQUENCY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            The first backup runs on the next check when none has succeeded yet. After a failed scheduled backup, the next try waits 6 hours. Back up now does not wait.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="backup-retention">Copies to keep</FieldLabel>
          <Input
            id="backup-retention"
            type="number"
            min={1}
            max={365}
            inputMode="numeric"
            value={retention}
            onChange={(event) => setRetention(event.target.value)}
            className="max-w-xs"
          />
          <FieldDescription>Keep 1 to 365 backup copies. Older copies with this app&apos;s backup name are removed after a successful backup.</FieldDescription>
        </Field>
        <Button type="button" disabled={saving} onClick={onSave}>
          {saving ? "Saving…" : "Save backup settings"}
        </Button>
      </section>

      <section className="space-y-3" aria-labelledby="backup-history-heading">
        <h2 id="backup-history-heading" className="text-sm font-medium">Recent backups</h2>
        {data.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No backups yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {data.history.map((run) => (
              <li key={run.id} className="space-y-1 px-3 py-3 text-sm">
                <p>
                  <span className="font-medium">{statusLabel(run.status)}</span>
                  {" · "}
                  {run.trigger === "manual" ? "Manual" : "Scheduled"}
                  {" · "}
                  {formatWhen(run.startedAt, timeZone)}
                  {run.sizeBytes != null ? ` · ${formatBytes(run.sizeBytes)}` : ""}
                </p>
                {run.fileName ? <p className="text-muted-foreground">{run.fileName}</p> : null}
                {run.error ? <p className="text-destructive">{run.error}</p> : null}
                {run.warning ? <p className="text-muted-foreground">{run.warning}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
