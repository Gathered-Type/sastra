import { requireUser } from "@/lib/auth/guards";
import { PageShell } from "@/components/cockpit";
import { SettingsNav } from "@/components/settings/settings-nav";
import { canManage, isAdminRole, isSuperAdminRole } from "@/lib/auth/policy";

export default async function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user } = await requireUser();
  const isAdmin = isAdminRole(user);
  const isSuperAdmin = isSuperAdminRole(user);
  const hasManagementAccess = canManage(user);

  return (
    <PageShell>
      <header className="space-y-1">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">Find personal preferences and shared workspace settings.</p>
      </header>
      <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8">
        <SettingsNav canManage={hasManagementAccess} isAdmin={isAdmin} isSuperAdmin={isSuperAdmin} />
        <div className="@container/settings min-w-0">{children}</div>
      </div>
    </PageShell>
  );
}
