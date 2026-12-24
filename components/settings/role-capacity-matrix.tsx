"use client";

import { useMemo } from "react";
import { Gauge } from "lucide-react";

import { setUserRoleCapacity } from "@/lib/capacity/actions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { TeamNumberInput } from "./team-number-input";

type RoleCol = { id: string; label: string; color: string | null };
type Person = { id: string; name: string };
type Group = { key: string; name: string };
type Cap = {
  userId: string;
  projectRoleId: string;
  capacityGroupKey: string;
  projectsAtOnce: number;
};

const cellKey = (userId: string, roleId: string, groupKey: string) =>
  `${userId}:${roleId}:${groupKey}`;

export function RoleCapacityMatrix({
  people,
  roles,
  groups,
  capacities,
}: {
  people: Person[];
  roles: RoleCol[];
  groups: Group[];
  capacities: Cap[];
}) {
  const limits = useMemo(() => new Map(capacities.map(capacity => [
    cellKey(capacity.userId, capacity.projectRoleId, capacity.capacityGroupKey),
    capacity.projectsAtOnce,
  ])), [capacities]);

  if (people.length === 0 || roles.length === 0 || groups.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Gauge className="size-4" />Role capacity</CardTitle>
          <CardDescription>
            {roles.length === 0
              ? "Add project roles first (Settings ▸ Roles), then set who can do them here."
              : groups.length === 0
                ? "Define work paths first (Settings ▸ Workspace ▸ Planning capacity)."
                : "No teammates to configure yet."}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Gauge className="size-4" />Role capacity by work path</CardTitle>
        <CardDescription className="max-w-4xl">
          Enter how many projects each person can handle at once in each role.
          Leave a cell blank if they don’t work in that role. Changes save when you
          leave the cell. Schedule uses these limits to estimate due dates.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {groups.map((group) => (
          <div key={group.key} className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-[3px] bg-primary" />
              <h3 className="font-heading text-sm font-semibold">{group.name}</h3>
              <span className="text-xs text-muted-foreground">— projects at once, per role</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-separate border-spacing-0 text-sm">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 bg-card px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Person
                    </th>
                    {roles.map((r) => (
                      <th key={r.id} className="px-2 py-2 text-center align-bottom">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                          <span className="size-2 rounded-full" style={{ background: r.color ?? "var(--muted-foreground)" }} />
                          <span className="whitespace-nowrap">{r.label}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {people.map((p) => (
                    <tr key={p.id} className="border-t">
                      <td className="sticky left-0 z-10 border-t bg-card px-3 py-1.5 font-medium whitespace-nowrap">
                        {p.name}
                      </td>
                      {roles.map((r) => {
                        const key = cellKey(p.id, r.id, group.key);
                        return (
                          <td key={r.id} className="border-t px-2 py-1.5 text-center">
                            <TeamNumberInput
                              label={`${p.name} — ${r.label} on ${group.name}, projects at once`}
                              value={limits.get(key) ?? 0}
                              max={50}
                              clearToZero
                              onSave={projectsAtOnce => setUserRoleCapacity({
                                userId: p.id, projectRoleId: r.id, capacityGroupKey: group.key, projectsAtOnce,
                              })}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
