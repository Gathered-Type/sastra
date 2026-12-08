import { BackupManager } from "@/components/settings/backup-manager";
import { requireRole } from "@/lib/auth/guards";
import { loadBackupPageData } from "@/lib/backup/service";

export const metadata = { title: "Database backups" };
export const dynamic = "force-dynamic";
/** A manual backup waits until the copy is stored. The hourly check does not. */
export const maxDuration = 3600;

export default async function DatabaseBackupsPage() {
  const { user } = await requireRole("super_admin");
  const data = await loadBackupPageData();
  return (
    <div className="max-w-3xl">
      <BackupManager data={data} timeZone={user.timezone || "UTC"} />
    </div>
  );
}
