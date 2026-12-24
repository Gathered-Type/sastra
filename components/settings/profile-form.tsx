"use client";

import { updateProfile } from "@/lib/team/actions";
import { isValidTimeZone } from "@/lib/timezone";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TimezoneControl } from "./timezone-control";
import { useSettingsDraft } from "./save-status";

export function ProfileForm({ defaultName, defaultTimezone }: {
  defaultName: string;
  defaultTimezone: string;
}) {
  const draft = useSettingsDraft(
    { name: defaultName, timezone: defaultTimezone },
    ({ name, timezone }) => {
      if (!name.trim()) return "Enter your name to save your profile.";
      if (!isValidTimeZone(timezone.trim())) return "Choose a valid timezone to save your profile.";
    },
    async ({ name, timezone }) => {
      const data = new FormData();
      data.set("name", name.trim());
      data.set("timezone", timezone.trim());
      const result = await updateProfile({}, data);
      if (!result.ok) throw new Error(result.error);
    },
  );

  return (
    <form aria-label="Profile details" className="grid max-w-md gap-4" onBlur={draft.flush}
      onSubmit={event => { event.preventDefault(); draft.flush(); }}>
      <div className="grid gap-2">
        <Label htmlFor="name">Name</Label>
        <Input id="name" name="name" value={draft.value.name} required maxLength={120}
          onValueChange={name => draft.change({ name }, 1000)} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="timezone">Timezone</Label>
        <TimezoneControl id="timezone" defaultValue={defaultTimezone}
          onValueChange={timezone => draft.change({ timezone }, 1000)} />
        <p className="text-xs text-muted-foreground">
          Used for standups, notification digests, and due-date displays.
        </p>
      </div>
      {draft.status}
    </form>
  );
}
