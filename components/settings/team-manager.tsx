"use client";

import { confirmDialog } from "@/lib/dialog-requests";
import { thrownMutationMessage } from "@/lib/actions/result";

import { startTransition, useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { X } from "lucide-react";

import {
  inviteMember,
  revokeInvitation,
  setUserActive,
  setUserRole,
  updateUserWeeklyHours,
  type TeamState,
} from "@/lib/team/actions";
import { setAssistantBudget } from "@/lib/assistant/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { HelpTip } from "@/components/ui/help-tip";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/ui/user-avatar";
import { formatDate } from "@/lib/format";
import { SearchInput } from "@/components/ui/search-input";
import { TeamNumberInput } from "./team-number-input";
import { usePropState } from "@/hooks/use-prop-state";
import { cn } from "@/lib/utils";
import {
  asTeamRole,
  canManageTeamRole,
  isAdminRole,
  ROLE_RANK,
  type TeamRole,
} from "@/lib/auth/policy";

type Member = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
  weeklyHours: number;
  isActive: boolean;
};
type Invitation = {
  id: string;
  email: string;
  role: string;
  expiresAt: Date;
  invitedByName: string | null;
};

const selectClass =
  "h-8 rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

import { creditsToUsd, usdToCredits } from "@/lib/hosted/credits";
import { formatAiAmount, type AiAmountUnit } from "@/lib/ai/amount-format";

type AssistantBudget = { budgetUsd: number; enabled: boolean; spentUsd: number };

export function TeamManager({
  members,
  invitations,
  currentUserId,
  currentUserRole,
  assistantBudgets = {},
  aiUnit = "usd",
}: {
  members: Member[];
  invitations: Invitation[];
  currentUserId: string;
  currentUserRole: string | null | undefined;
  assistantBudgets?: Record<string, AssistantBudget>;
  aiUnit?: AiAmountUnit;
}) {
  const actorRole = asTeamRole(currentUserRole) ?? "member";
  const isAdmin = isAdminRole(actorRole);
  const canManageRole = (role: string) => {
    return isAdmin && canManageTeamRole(actorRole, role);
  };
  const inviteRoles = (
    ["member", "manager", "admin", "super_admin"] as TeamRole[]
  ).filter((role) => ROLE_RANK[role] <= ROLE_RANK[actorRole]);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [visibleMembers, setVisibleMembers] = usePropState(members);
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const filtered = visibleMembers.filter(member =>
    member.name.toLowerCase().includes(search) || member.email.toLowerCase().includes(search)
  );
  const [visibleInvitations, setVisibleInvitations] = usePropState(invitations);
  const [state, action, inviting] = useActionState(
    async (previous: TeamState, data: FormData): Promise<TeamState> => {
      try { return await inviteMember(previous, data); }
      catch (error) { return { error: thrownMutationMessage(error, "Could not invite this teammate. Check your connection and try again.") }; }
    },
    {} as TeamState
  );

  useEffect(() => {
    if (state.ok && !state.emailFailed) {
      toast.success("Invitation sent");
      router.refresh();
    } else if (state.ok && state.emailFailed) {
      toast.warning(
        "Invite created, but the email couldn't be sent — copy the link below to share it."
      );
      router.refresh();
    }
  }, [state, router]);

  const run = (fn: () => Promise<unknown>, rollback?: () => void) =>
    start(async () => {
      try {
        const result = await fn();
        if (result && typeof result === "object" && "error" in result && result.error) {
          throw new Error(String(result.error));
        }
        router.refresh();
      } catch (error) {
        rollback?.();
        toast.error(error instanceof Error ? error.message : "Could not save the team change.");
      }
    });

  const updateMember = (id: string, patch: Partial<Member>) =>
    setVisibleMembers((current) =>
      current.map((member) => (member.id === id ? { ...member, ...patch } : member))
    );

  return (
    <div className="space-y-6">
      {/* Invite */}
      <Card className="max-w-4xl">
        <CardContent className="space-y-3 py-4">
          <p className="text-sm font-medium">Invite a teammate</p>
          <form onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); startTransition(() => action(data)); }} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="grid flex-1 gap-1"><Label htmlFor="invite-email">Email address</Label>
            <Input id="invite-email"
              name="email"
              type="email"
              placeholder="name@example.com"
              required
              className="flex-1"
            />
            </div>
            <div className="grid gap-1"><Label htmlFor="invite-role">Workspace role</Label>
            <select id="invite-role" name="role" className={selectClass} defaultValue="member">
              {inviteRoles.map((role) => (
                <option key={role} value={role}>
                  {role === "super_admin"
                    ? "Super admin"
                    : role[0].toUpperCase() + role.slice(1)}
                </option>
              ))}
            </select></div>
            <Button type="submit" disabled={inviting}>
              {inviting ? "Sending…" : "Send invite"}
            </Button>
          </form>
          {state.error ? (
            <p className="text-sm text-destructive">{state.error}</p>
          ) : null}
          {state.emailFailed && state.inviteUrl ? (
            <div className="space-y-1.5 rounded-md border border-warning/40 bg-warning/10 p-3">
              <p className="text-sm font-medium text-warning-text">
                Couldn&apos;t email this invite — share the link manually:
              </p>
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={state.inviteUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(state.inviteUrl!);
                      toast.success("Link copied");
                    } catch {
                      toast.error("Couldn’t copy the link. Select it and copy it manually.");
                    }
                  }}
                >
                  Copy
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Members */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium" aria-live="polite">
            Members ({search ? `${filtered.length} of ` : ""}{visibleMembers.length})
          </h2>
          {visibleMembers.length > 1 || query ? (
            <div className="w-full sm:max-w-xs">
              <SearchInput aria-label="Search members" placeholder="Search by name or email" value={query} onValueChange={setQuery} />
            </div>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          Role and access changes apply immediately. Numbers save when you leave the field.
        </p>
        <div aria-busy={pending} className="@container/members divide-y rounded-xl border bg-card">
          {!filtered.length && <p className="p-4 text-sm text-muted-foreground">No members match. Try a different name or email.</p>}
          {filtered.map((m) => {
            const isSelf = m.id === currentUserId;
            return (
              <div
                key={m.id}
                className="flex flex-col gap-3 px-3 py-3 @[52rem]/members:flex-row @[52rem]/members:items-center @[52rem]/members:justify-between"
              >
                <div className="flex min-w-0 w-full items-center gap-2.5 sm:w-auto">
                  <UserAvatar
                    name={m.name}
                    image={m.image}
                    size="sm"
                    userId={m.id}
                    showPresence
                  />
                  <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {m.name}
                    {isSelf ? (
                      <span className="ml-1 text-xs text-muted-foreground">
                        (you)
                      </span>
                    ) : null}
                    {!m.isActive ? (
                      <Badge variant="secondary" className="ml-2">
                        Inactive
                      </Badge>
                    ) : null}
                  </p>
                  <p className="wrap-anywhere text-xs text-muted-foreground">
                    {m.email}
                  </p>
                  </div>
                </div>
                <div className="grid w-full grid-cols-2 gap-2 @[40rem]/members:flex @[40rem]/members:w-auto @[40rem]/members:items-center">
                  <label className="grid min-w-0 gap-1 text-xs text-muted-foreground @[40rem]/members:flex @[40rem]/members:items-center">
                    <span>Hrs/wk</span>
                    <span className="flex items-center gap-1">
                    <TeamNumberInput
                      label={`Weekly hours for ${m.name}`}
                      value={m.weeklyHours}
                      max={168}
                      onSave={hours => updateUserWeeklyHours(m.id, hours)}
                    />
                    <HelpTip iconClassName="size-3" label="About weekly hours">
                      Each person&apos;s weekly capacity. Combined with task hour
                      estimates, it drives the utilization % on the Portfolio.
                    </HelpTip>
                    </span>
                  </label>
                  {isAdmin ? (
                    <label className="grid min-w-0 gap-1 text-xs text-muted-foreground @[40rem]/members:flex @[40rem]/members:items-center">
                      <span>{aiUnit === "credits" ? "AI credits/month" : "AI $/month"}</span>
                      <span className="flex min-w-0 items-center gap-1">
                      <AssistantBudgetInput userId={m.id} name={m.name} budgetUsd={assistantBudgets[m.id]?.budgetUsd ?? 5} unit={aiUnit} />
                      <span className="tabular-nums">
                        ({formatAiAmount(assistantBudgets[m.id]?.spentUsd ?? 0, aiUnit)})
                      </span>
                      <HelpTip iconClassName="size-3" label="About the AI budget">
                        Monthly assistant limit for this person, with current usage shown. The assistant stops at the limit, which resets each month.
                      </HelpTip>
                      </span>
                    </label>
                  ) : null}
                  {canManageRole(m.role) && !isSelf ? (
                    <select
                      className={cn(selectClass, "w-full sm:w-auto")}
                      aria-label={`Workspace role for ${m.name}`}
                      value={m.role}
                      onChange={(e) => {
                        const previous = m.role;
                        const role = e.target.value;
                        updateMember(m.id, { role });
                        run(
                          () => setUserRole(m.id, role),
                          () => updateMember(m.id, { role: previous })
                        );
                      }}
                    >
                      <option value="member">Member</option>
                      <option value="manager">Manager</option>
                      <option value="admin">Admin</option>
                      {actorRole === "super_admin" ? (
                        <option value="super_admin">Super admin</option>
                      ) : null}
                    </select>
                  ) : (
                    <Badge variant="outline" className="h-9 justify-center sm:h-auto">
                      {m.role === "super_admin" ? "Super admin" : m.role}
                    </Badge>
                  )}
                  {canManageRole(m.role) && !isSelf ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full sm:w-auto"
                      onClick={() => {
                        const previous = m.isActive;
                        updateMember(m.id, { isActive: !previous });
                        run(
                          () => setUserActive(m.id, !previous),
                          () => updateMember(m.id, { isActive: previous })
                        );
                      }}
                    >
                      {m.isActive ? "Deactivate" : "Activate"}
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pending invites */}
      {visibleInvitations.length > 0 ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">
            Pending invitations ({visibleInvitations.length})
          </p>
          {visibleInvitations.map((inv) => (
            <div
              key={inv.id}
              className="flex items-center justify-between gap-2 rounded-md border bg-card px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm">{inv.email}</p>
                <p className="text-xs text-muted-foreground">
                  <span>
                    {inv.role === "super_admin" ? "Super admin" : inv.role}
                  </span>{" "}
                  · expires{" "}
                  {formatDate(inv.expiresAt.toISOString().slice(0, 10))}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Revoke invitation"
                onClick={async () => {
                  if (!(await confirmDialog(`Revoke the invitation for ${inv.email}?`))) return;
                  const previous = visibleInvitations;
                  setVisibleInvitations((current) =>
                    current.filter((item) => item.id !== inv.id)
                  );
                  run(
                    () => revokeInvitation(inv.id),
                    () => setVisibleInvitations(previous)
                  );
                }}
              >
                <X className="size-4" />
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function AssistantBudgetInput({ userId, name, budgetUsd, unit }: { userId: string; name: string; budgetUsd: number; unit: AiAmountUnit }) {
  const credits = unit === "credits";
  return (
    <TeamNumberInput
      label={`Monthly AI budget for ${name}`}
      value={credits ? usdToCredits(budgetUsd) : budgetUsd}
      max={credits ? usdToCredits(1000) : 1000}
      onSave={amount => setAssistantBudget(userId, credits ? creditsToUsd(amount) : amount)}
    />
  );
}
