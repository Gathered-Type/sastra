import { Suspense } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { lectioSsoIdentities } from "@/lib/db/schema";
import { ssoChoices } from "@/lib/lectio/sso-service";
import { LectioSignInButtons } from "@/components/lectio/shared-sign-in";
import { getEmailPreferences } from "@/lib/notifications/queries";
import { listEmailTaskRulesForUser } from "@/lib/email/task-rule-queries";
import { EmailTaskPreferences } from "@/components/settings/email-task-preferences";
import { EmailTaskLearningRules } from "@/components/tasks/email-task-learning-rules";
import { SectionDisclosure } from "@/components/section-disclosure";
import { requireUser } from "@/lib/auth/guards";
import { isAutoStartEnabled } from "@/lib/tasks/time-service";
import { ProfileForm } from "@/components/settings/profile-form";
import { AvatarUploader } from "@/components/settings/avatar-uploader";
import { AutoTimerToggle } from "@/components/settings/auto-timer-toggle";
import { GuidanceToggle } from "@/components/settings/guidance-toggle";
import { MorningSummarySettings } from "@/components/settings/morning-summary-settings";
import { morningSummaryPreferencesFor } from "@/lib/assistant/morning-summary";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { GoogleDriveConnectButton } from "@/components/auth/google-drive-connect-button";
import { getDriveAttachContext } from "@/lib/tasks/drive-actions";

export const metadata = { title: "Profile settings" };
export const dynamic = "force-dynamic";

export default async function ProfileSettingsPage({ searchParams }: { searchParams: Promise<{ drive?: string; section?: string }> }) {
  const { user } = await requireUser();
  const [autoStartTimer, prefs, rules, drive, params, morningSummary, workspace] = await Promise.all([isAutoStartEnabled(user.id), getEmailPreferences(user.id), listEmailTaskRulesForUser(user.id), getDriveAttachContext(), searchParams, morningSummaryPreferencesFor(user.id), getWorkspaceSettings()]);
  const choices = await ssoChoices();
  // Account owners can remove an existing binding even while its connection is disabled.
  const identities = await db.select({ id: lectioSsoIdentities.id }).from(lectioSsoIdentities).where(eq(lectioSsoIdentities.userId, user.id));
  const guidanceEnabled =
    (user as { guidanceLevel?: string }).guidanceLevel !== "off";
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-3">
        <p className="text-sm font-medium">Profile photo</p>
        <AvatarUploader name={user.name} image={user.image ?? null} />
      </div>
      {choices.length || identities.length ? <Suspense><LectioSignInButtons connections={choices} link linked={identities.length > 0} /></Suspense> : null}
      <ProfileForm
        defaultName={user.name}
        defaultTimezone={user.timezone ?? "UTC"}
      />
      {drive.configured ? (
        <section id="google-drive" aria-labelledby="google-drive-title" className="scroll-mt-24 space-y-3 border-t pt-6">
          <h2 id="google-drive-title" className="text-sm font-medium">Google Drive</h2>
          <p className="text-sm text-muted-foreground">
            {drive.connected ? "Drive permission granted. Reconnect if Drive does not open." : "Connect your Google account to attach and upload Drive files."}
          </p>
          <p className="text-sm text-muted-foreground">Choose the Google account that has access to your team's files. Approve Drive access when Google asks.</p>
          {params.drive === "error" ? <p role="alert" className="text-sm text-destructive">Google Drive was not connected. Try again and approve Drive access.</p> : null}
          <GoogleDriveConnectButton connected={drive.connected} />
        </section>
      ) : null}
      <div className="space-y-3 border-t pt-6">
        <p className="text-sm font-medium">Guidance</p>
        <GuidanceToggle defaultEnabled={guidanceEnabled} />
      </div>
      <section id="morning-summary" aria-labelledby="morning-summary-title" className="scroll-mt-24 space-y-3 border-t pt-6">
        <h2 id="morning-summary-title" className="text-sm font-medium">Morning summary</h2>
        <MorningSummarySettings
          initial={morningSummary}
          workspace={{
            timezone: workspace.timezone || "UTC",
            workDays: workspace.workDays,
            workHoursStart: workspace.workHoursStart,
            workHoursEnd: workspace.workHoursEnd,
          }}
          profileTimeZone={user.timezone ?? "UTC"}
        />
      </section>
      <SectionDisclosure
        contentId="email-assistant"
        title="Email assistant preferences"
        description="Task suggestions, learning, and approved personal rules"
        defaultOpen={params.section === "email-assistant"}
      >
        <EmailTaskPreferences suggestionsEnabled={prefs.emailTaskSuggestionsEnabled} learningEnabled={prefs.emailTaskLearningEnabled} />
        <EmailTaskLearningRules rules={rules.filter(rule => rule.status === "approved")} />
      </SectionDisclosure>
      <div className="space-y-3 border-t pt-6">
        <p className="text-sm font-medium">Time tracking</p>
        <AutoTimerToggle defaultEnabled={autoStartTimer} />
      </div>
    </div>
  );
}
