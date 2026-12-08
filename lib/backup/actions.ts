"use server";

import { revalidatePath } from "next/cache";

import type { ActionResult } from "@/lib/actions/result";
import { requireCapability } from "@/lib/auth/guards";

import { parseBackupFrequency, parseRetention } from "./logic";
import { saveBackupSettings, startManualBackup } from "./service";

export async function saveDatabaseBackupSettings(input: {
  frequency: string;
  retention: number;
}): Promise<ActionResult> {
  const session = await requireCapability("backups.manage");
  const frequency = parseBackupFrequency(String(input.frequency ?? ""));
  const retention = parseRetention(Number(input.retention));
  if (!frequency || retention === null) {
    return {
      ok: false,
      error: { message: "Choose how often to back up, and keep between 1 and 365 copies." },
    };
  }
  await saveBackupSettings({ userId: session.user.id, frequency, retention });
  revalidatePath("/settings/backups");
  return { ok: true };
}

export async function backUpDatabaseNow(): Promise<ActionResult<{ note: string }>> {
  const session = await requireCapability("backups.manage");
  const attempt = await startManualBackup(session.user.id);
  revalidatePath("/settings/backups");
  if (attempt.outcome !== "succeeded") {
    return { ok: false, error: { message: attempt.note } };
  }
  return { ok: true, data: { note: attempt.note } };
}
