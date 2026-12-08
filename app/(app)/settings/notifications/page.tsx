import { requireUser } from "@/lib/auth/guards";
import { getEmailPreferences, listPushDevices } from "@/lib/notifications/queries";
import { NotificationPrefs } from "@/components/settings/notification-prefs";
import { PushSettings } from "@/components/settings/push-settings";
import Link from "next/link";

export const metadata = { title: "Notification settings" };
export const dynamic = "force-dynamic";

export default async function NotificationSettingsPage() {
  const { user } = await requireUser();
  const [prefs, deviceRows] = await Promise.all([
    getEmailPreferences(user.id),
    listPushDevices(user.id),
  ]);
  const devices = deviceRows.map((d) => ({
    id: d.id,
    userAgent: d.userAgent,
    lastSeenAt: d.lastSeenAt.toISOString(),
  }));
  return (
    <div className="grid items-start gap-5 @[64rem]/settings:grid-cols-2">
      <div className="min-w-0 space-y-5">
      <NotificationPrefs
        workflowOptIn={prefs.workflowOptIn}
        standupOptIn={prefs.standupOptIn}
        emailDeliveryMode={prefs.emailDeliveryMode}
        emailDigestTimeMinutes={prefs.emailDigestTimeMinutes}
        timezone={user.timezone || "UTC"}
      />
      <Link href="/settings/profile?section=email-assistant#email-assistant" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">Email assistant preferences → Profile</Link>
      </div>
      <PushSettings
        devices={devices}
        schedule={{
          mode: prefs.pushScheduleMode,
          quietHoursStart: prefs.quietHoursStart,
          quietHoursEnd: prefs.quietHoursEnd,
          workHoursStart: prefs.workHoursStart,
          workHoursEnd: prefs.workHoursEnd,
          pushOnlyWhenActive: prefs.pushOnlyWhenActive,
          pushReviewSuggestions: prefs.pushReviewSuggestions,
          pushPausedUntil: prefs.pushPausedUntil
            ? prefs.pushPausedUntil.toISOString()
            : null,
        }}
      />
    </div>
  );
}
