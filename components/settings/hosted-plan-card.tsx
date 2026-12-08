import { HardDrive, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Meter, MeterIndicator, MeterLabel, MeterTrack, MeterValue } from "@/components/ui/meter";
import { formatBytes } from "@/lib/hosted/storage";

type Props = {
  people: number;
  peopleLimit: number | null;
  usedBytes: number;
  limitBytes: number | null;
  accountUrl: string | null;
};

/** Sastra Cloud only: what the plan includes and how much the workspace uses. */
export function HostedPlanCard({ people, peopleLimit, usedBytes, limitBytes, accountUrl }: Props) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your plan</CardTitle>
        <CardDescription>
          What your Sastra Cloud plan includes. AI credits are in Settings ▸ AI.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <UsageRow
          icon={Users}
          label="People"
          used={`${people}`}
          limit={peopleLimit === null ? null : `${peopleLimit}`}
          ratio={peopleLimit ? people / peopleLimit : null}
          note="Pending invitations count. People you remove do not."
        />
        <UsageRow
          icon={HardDrive}
          label="File space"
          used={formatBytes(usedBytes)}
          limit={limitBytes === null ? null : formatBytes(limitBytes)}
          ratio={limitBytes ? usedBytes / limitBytes : null}
          note="Files, imports, and wiki images and videos."
        />
        {accountUrl ? (
          <p className="text-sm">
            <a className="font-medium text-primary underline-offset-4 hover:underline" href={accountUrl}>
              Manage your plan
            </a>
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function UsageRow({
  icon: Icon,
  label,
  used,
  limit,
  ratio,
  note,
}: {
  icon: LucideIcon;
  label: string;
  used: string;
  limit: string | null;
  ratio: number | null;
  note: string;
}) {
  const percent = ratio === null ? null : Math.min(100, Math.round(ratio * 100));
  const usage = limit === null ? `${used} (no limit)` : `${used} of ${limit}`;
  const Label = percent === null ? "span" : MeterLabel;
  const Value = percent === null ? "span" : MeterValue;
  const heading = (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <Label className="flex items-center gap-2 font-medium">
        <Icon className="size-4 text-muted-foreground" aria-hidden />
        {label}
      </Label>
      <Value className="tabular-nums text-muted-foreground">{usage}</Value>
    </div>
  );

  return (
    <div className="space-y-1.5">
      {percent === null ? heading : (
        <Meter value={percent} valueText={`${usage} (${percent}%)`} className="space-y-1.5">
          {heading}
          <MeterTrack>
            <MeterIndicator
              className={percent >= 90 ? "bg-destructive" : percent >= 80 ? "bg-amber-500" : undefined}
            />
          </MeterTrack>
        </Meter>
      )}
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
