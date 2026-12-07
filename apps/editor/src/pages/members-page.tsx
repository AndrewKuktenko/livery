import { ROLES, type Invitation, type Member, type Role } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PlusIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Toast } from "@/components/ui/toast";
import { api, call } from "../api.ts";
import { formatMoment } from "../dates.ts";
import {
  currentMemberQuery,
  invitationsQuery,
  membersQuery,
  queryKeys,
  useIsManager,
  workspacesQuery,
} from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { queries } from "../queries.tsx";
import { ACCOUNT_ROLE_NAMES, ROLE_NAMES, ROLE_WITH_ARTICLE } from "../roles.ts";
import { PageTitle } from "./account-area.tsx";
import { InviteForm } from "./invite-form.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/members");

/** How long a change's confirmation stays. */
const NOTICE_MS = 8000;

/**
 * Settings › People: everyone in the Workspace and their Role, the Account's Owners and Admins
 * first (they manage every Workspace, with no Role here to change). Managers also invite people
 * (the invite form the Account's People uses too), change Roles, remove Members and cancel
 * invitations; Editors and Viewers only see who's here.
 */
export function MembersPage() {
  const { workspaceId } = route.useParams();
  const canManage = useIsManager(workspaceId);
  const members = useQuery(membersQuery(workspaceId));
  const me = useQuery(currentMemberQuery(workspaceId));
  const workspaces = useQuery(workspacesQuery);
  const name = workspaces.data?.workspaces.find((w) => w.workspaceId === workspaceId)?.name ?? "";
  const [inviting, setInviting] = useState(false);
  const [notice, setNotice] = useState("");
  // Like a publish's confirmation: a toast in the corner that goes by itself.
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      {notice && (
        <Toast tone="success" role="status" title={notice} onDismiss={() => setNotice("")} />
      )}
      <section>
        <PageTitle
          title="People"
          intro="Everyone who works in this workspace, and their role."
          tip="Viewers look at emails and send themselves tests. Editors also change them, and ask a Manager to publish. Managers also publish, invite people and change settings."
          action={
            canManage &&
            !inviting && (
              <Button size="sm" onClick={() => setInviting(true)}>
                <PlusIcon />
                Invite someone
              </Button>
            )
          }
        />
        {inviting && (
          <InviteForm
            workspaces={[{ workspaceId, name }]}
            onCancel={() => setInviting(false)}
            onInvited={(message) => {
              setInviting(false);
              setNotice(message);
            }}
          />
        )}
        {members.error && (
          <p role="alert" className="mb-4 text-sm text-destructive">
            {members.error.message}
          </p>
        )}
        <ul
          aria-label="People"
          className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
        >
          {members.data?.members.map((member) => (
            <MemberRow
              key={member.memberId}
              workspaceId={workspaceId}
              member={member}
              isMe={member.memberId === me.data?.memberId}
              editable={canManage && member.memberId !== me.data?.memberId && !member.accountRole}
              onNotice={setNotice}
            />
          ))}
        </ul>
      </section>
      {canManage && <PendingInvitations workspaceId={workspaceId} onNotice={setNotice} />}
    </div>
  );
}

function MemberRow({
  workspaceId,
  member,
  isMe,
  editable,
  onNotice,
}: {
  workspaceId: string;
  member: Member;
  isMe: boolean;
  editable: boolean;
  onNotice: (notice: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  // Keys are the developers': said only to who shows developer details.
  const developer = useDeveloperDetails();
  const who = member.name || member.email;
  const refresh = () => queries.invalidateQueries({ queryKey: queryKeys.members(workspaceId) });
  const param = { memberId: member.memberId };
  const changeRole = useMutation({
    mutationFn: (role: Role) =>
      call(api(workspaceId).v1.members[":memberId"].$patch({ param, json: { role } })),
    onSuccess: async (changed) => {
      onNotice(`${changed.name || changed.email} is now ${ROLE_WITH_ARTICLE[changed.role]}.`);
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => call(api(workspaceId).v1.members[":memberId"].$delete({ param })),
    onSuccess: async () => {
      setConfirming(false);
      onNotice(
        developer ? `Removed ${who}. Their developer keys stopped working.` : `Removed ${who}.`,
      );
      await refresh();
    },
  });
  const error = changeRole.error ?? remove.error;

  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col text-sm">
          <span className="truncate">
            {who}
            {isMe && <span className="text-muted-foreground"> (you)</span>}
          </span>
          {member.name && (
            <span className="truncate text-xs text-muted-foreground">{member.email}</span>
          )}
        </span>
        {editable ? (
          <>
            <Select
              aria-label={`Role of ${member.email}`}
              className="w-32"
              value={member.role}
              disabled={changeRole.isPending}
              onChange={(event) => changeRole.mutate(event.target.value as Role)}
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {ROLE_NAMES[role]}
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              size="xs"
              aria-label={`Remove ${member.email}`}
              className="text-destructive/90 hover:bg-destructive/[0.06] hover:text-destructive"
              onClick={() => setConfirming(true)}
            >
              Remove
            </Button>
          </>
        ) : member.accountRole ? (
          <span
            className="shrink-0 rounded-sm bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
            title="Manages every workspace of the account"
          >
            {ACCOUNT_ROLE_NAMES[member.accountRole]}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">{ROLE_NAMES[member.role]}</span>
        )}
      </div>
      {confirming && (
        <div
          role="alertdialog"
          aria-label={`Remove ${member.email}?`}
          className="mt-3 rounded-md border border-warning/40 bg-warning/5 p-3"
        >
          <p className="text-sm">
            {developer
              ? `${who} loses access to this workspace, and their developer keys stop working at once.`
              : `${who} loses access to this workspace at once.`}
          </p>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              onClick={() => remove.mutate()}
              disabled={remove.isPending}
            >
              Remove
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error.message}
        </p>
      )}
    </li>
  );
}

function PendingInvitations({
  workspaceId,
  onNotice,
}: {
  workspaceId: string;
  onNotice: (notice: string) => void;
}) {
  const invitations = useQuery(invitationsQuery(workspaceId));
  const list = invitations.data?.invitations ?? [];
  if (invitations.isSuccess && list.length === 0) return null;
  return (
    <section>
      <h2 className="mb-3 font-semibold">Invited, not joined yet</h2>
      {invitations.error && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {invitations.error.message}
        </p>
      )}
      <ul
        aria-label="Invited, not joined yet"
        className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
      >
        {list.map((invitation) => (
          <InvitationRow
            key={invitation.invitationId}
            workspaceId={workspaceId}
            invitation={invitation}
            onNotice={onNotice}
          />
        ))}
      </ul>
    </section>
  );
}

function InvitationRow({
  workspaceId,
  invitation,
  onNotice,
}: {
  workspaceId: string;
  invitation: Invitation;
  onNotice: (notice: string) => void;
}) {
  const param = { invitationId: invitation.invitationId };
  const refresh = () => queries.invalidateQueries({ queryKey: queryKeys.invitations(workspaceId) });
  const cancel = useMutation({
    mutationFn: () => call(api(workspaceId).v1.invitations[":invitationId"].$delete({ param })),
    onSuccess: refresh,
  });
  // A new link by email; the old one stops working.
  const resend = useMutation({
    mutationFn: () =>
      call(api(workspaceId).v1.invitations[":invitationId"].resend.$post({ param })),
    onSuccess: async () => {
      onNotice(`Sent the invitation to ${invitation.email} again.`);
      await refresh();
    },
  });
  const error = cancel.error ?? resend.error;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="flex-1 text-sm">{invitation.email}</span>
      <span className="text-sm text-muted-foreground">{ROLE_NAMES[invitation.role]}</span>
      <span className="text-xs text-muted-foreground">
        Expires <time dateTime={invitation.expiresAt}>{formatMoment(invitation.expiresAt)}</time>
      </span>
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Send the invitation to ${invitation.email} again`}
        disabled={resend.isPending || cancel.isPending}
        onClick={() => resend.mutate()}
      >
        {resend.isPending ? "Sending…" : "Resend"}
      </Button>
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Cancel the invitation to ${invitation.email}`}
        disabled={cancel.isPending || resend.isPending}
        onClick={() => cancel.mutate()}
      >
        Cancel
      </Button>
      {error && (
        <p role="alert" className="w-full text-sm text-destructive">
          {error.message}
        </p>
      )}
    </li>
  );
}
