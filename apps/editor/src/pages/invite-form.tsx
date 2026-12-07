import { ROLES, type Role } from "@livery/contract";
import { useMutation } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label, Select } from "@/components/ui/input";
import { api, call } from "../api.ts";
import { queryKeys } from "../data.ts";
import { queries } from "../queries.tsx";
import { ROLE_HINTS, ROLE_NAMES, ROLE_WITH_ARTICLE } from "../roles.ts";

/**
 * "Invite someone": an email address and a Role in one Workspace, the same on a Workspace's
 * Settings › People and on the Account's People. Given several Workspaces (the Account's), it
 * asks which one; given one, it invites to it.
 */
export function InviteForm({
  workspaces,
  onCancel,
  onInvited,
}: {
  workspaces: readonly { workspaceId: string; name: string }[];
  onCancel: () => void;
  /** Says who was invited, where and as what. */
  onInvited: (message: string) => void;
}) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [workspaceId, setWorkspaceId] = useState(workspaces[0]?.workspaceId ?? "");
  const [role, setRole] = useState<Role>("editor");
  const several = workspaces.length > 1;
  const invite = useMutation({
    mutationFn: () =>
      call(api(workspaceId).v1.invitations.$post({ json: { email: email.trim(), role } })),
    onSuccess: async (invitation) => {
      const name = workspaces.find((w) => w.workspaceId === workspaceId)?.name ?? "";
      // The Account area counts and lists it too.
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.invitations(workspaceId) }),
        queries.invalidateQueries({ queryKey: queryKeys.everyAccountInvitations() }),
        queries.invalidateQueries({ queryKey: queryKeys.everyAccountWorkspaces() }),
      ]);
      onInvited(
        several
          ? `Invited ${invitation.email} to ${name} as ${ROLE_WITH_ARTICLE[invitation.role]}.`
          : `Invited ${invitation.email} as ${ROLE_WITH_ARTICLE[invitation.role]}.`,
      );
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    invite.mutate();
  }

  return (
    <form
      onSubmit={submit}
      aria-label="Invite someone"
      className="mb-6 flex flex-col gap-4 rounded-lg border bg-canvas p-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor={`${id}-email`}>Email address</Label>
          <Input
            id={`${id}-email`}
            type="email"
            autoFocus
            required
            placeholder="For example: name@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        {several && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-workspace`}>Workspace</Label>
            <Select
              id={`${id}-workspace`}
              value={workspaceId}
              onChange={(event) => setWorkspaceId(event.target.value)}
            >
              {workspaces.map((w) => (
                <option key={w.workspaceId} value={w.workspaceId}>
                  {w.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor={`${id}-role`}>Role</Label>
            <InfoTip about="Role">
              {ROLES.map((r) => (
                <span key={r} className="block">
                  <span className="font-medium">{ROLE_NAMES[r]}:</span> {ROLE_HINTS[r]}
                </span>
              ))}
            </InfoTip>
          </div>
          <Select
            id={`${id}-role`}
            aria-describedby={`${id}-role-hint`}
            value={role}
            onChange={(event) => setRole(event.target.value as Role)}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_NAMES[r]}
              </option>
            ))}
          </Select>
          {/* Needed before choosing, so beside the choice, not behind the i. */}
          <p id={`${id}-role-hint`} className="text-xs text-muted-foreground">
            {ROLE_HINTS[role]}
          </p>
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">
          They get an email with a link to join, and see only this workspace.
        </p>
      </div>
      {invite.error && (
        <p role="alert" className="text-sm text-destructive">
          {invite.error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={invite.isPending}>
          Send invitation
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
