import {
  NOTIFICATION_BATCH_MINUTES,
  type NotificationKind,
  type NotificationSettings,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate } from "@tanstack/react-router";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { notificationSettingsQuery, queryKeys, workspacesQuery } from "../data.ts";
import { queries } from "../queries.tsx";
import { sessionQuery } from "../session.ts";
import { lastWorkspace } from "../last-workspace.ts";

/** Each kind as the page says it: what it is, and when it comes. */
const KINDS: { kind: NotificationKind; label: string; hint: string }[] = [
  {
    kind: "publish_requested",
    label: "Requests to publish",
    hint: "When someone asks you to publish a change. For Managers.",
  },
  {
    kind: "change_live",
    label: "Your changes go live",
    hint: "When a Manager publishes a change you asked for.",
  },
  {
    kind: "request_declined",
    label: "Your requests are declined",
    hint: "When a Manager declines a change you asked them to publish, with their note.",
  },
  {
    kind: "common_updated",
    label: "Updates to common emails",
    hint: "When your account updates a common email that your workspace has its own version of.",
  },
  {
    kind: "plan_usage",
    label: "Plan usage",
    hint: "When your account has sent 80% of this month's emails. For account owners.",
  },
];

const SAVING = ["notification-settings", "save"] as const;

/**
 * "You" → Notifications (docs/adr/0065): which emails Livery sends the signed-in person when
 * something needs them, in every Workspace of theirs. All are on until they turn one off; each
 * switch saves at once.
 */
export function NotificationsPage() {
  const settings = useQuery(notificationSettingsQuery);
  const session = useQuery(sessionQuery);
  // Each switch shows its own change at once. Several saved together can answer in any order, so
  // a failed one puts back only its own switch, and the settings are read again once none is
  // under way: one answer never overwrites another switch's change.
  // A save that failed says so, whichever switch saved after it.
  const [failed, setFailed] = useState<string>();
  const save = useMutation({
    mutationKey: SAVING,
    mutationFn: (change: Partial<NotificationSettings>) =>
      call(api().v1["notification-settings"].$patch({ json: change })),
    onMutate: async (change) => {
      setFailed(undefined);
      await queries.cancelQueries({ queryKey: queryKeys.notificationSettings() });
      const before = queries.getQueryData(notificationSettingsQuery.queryKey);
      if (before) {
        queries.setQueryData(notificationSettingsQuery.queryKey, { ...before, ...change });
      }
      return { before };
    },
    onError: (error, change, context) => {
      setFailed(error.message);
      const now = queries.getQueryData(notificationSettingsQuery.queryKey);
      const before = context?.before;
      if (!now || !before) return;
      const undone = Object.fromEntries(
        Object.keys(change).map((kind) => [kind, before[kind as NotificationKind]]),
      );
      queries.setQueryData(notificationSettingsQuery.queryKey, { ...now, ...undone });
    },
    onSettled: async () => {
      // This one still counts as under way here.
      if (queries.isMutating({ mutationKey: SAVING }) > 1) return;
      await queries.invalidateQueries({ queryKey: queryKeys.notificationSettings() });
    },
  });
  const email = session.data?.user.email;

  return (
    <div className="max-w-2xl">
      <div className="mb-1.5 flex items-center gap-2.5">
        <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
          Notifications
        </h1>
        <InfoTip about="Notifications">
          These settings are yours alone and apply in every workspace you're in. You get at most one
          email of each kind every {String(NOTIFICATION_BATCH_MINUTES)} minutes. Anything more waits
          and arrives together in the next one.
        </InfoTip>
      </div>
      <p className="mb-6 max-w-[68ch] text-sm text-muted-foreground">
        Livery emails you{email ? ` at ${email}` : ""} when something needs you.
      </p>
      {settings.error ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load your notifications: {settings.error.message}
        </p>
      ) : (
        <ul
          aria-label="Notification emails"
          className="divide-y rounded-lg border bg-background shadow-xs"
        >
          {KINDS.map(({ kind, label, hint }) => (
            <li key={kind} className="flex items-center gap-4 px-4 py-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <span id={`notification-${kind}`} className="text-sm font-medium">
                  {label}
                </span>
                <InfoTip about={label}>{hint}</InfoTip>
              </div>
              <Switch
                labelledBy={`notification-${kind}`}
                checked={settings.data?.[kind] ?? true}
                disabled={!settings.data}
                onChange={(on) => save.mutate({ [kind]: on })}
              />
            </li>
          ))}
        </ul>
      )}
      {failed && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Couldn't save that: {failed}
        </p>
      )}
    </div>
  );
}

function Switch({
  labelledBy,
  checked,
  disabled,
  onChange,
}: {
  labelledBy: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative inline-flex shrink-0 cursor-pointer items-center rounded-full p-1 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/70 disabled:cursor-default disabled:opacity-60"
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-block h-5 w-9 rounded-full border transition-colors",
          checked ? "border-primary bg-primary" : "border-field bg-muted",
        )}
      >
        <span
          className={cn(
            "absolute top-px size-4 rounded-full shadow-sm transition-[left] forced-colors:bg-[ButtonText]",
            checked ? "left-[calc(100%-1.0625rem)] bg-background" : "left-px bg-foreground/60",
          )}
        />
      </span>
    </button>
  );
}

/**
 * Where a notification email's "Turn these emails off" lands (`/notifications`): the
 * Notifications page in the Workspace used last here, else the first. Someone in no Workspace
 * starts at the start page.
 */
export function NotificationsRedirect() {
  const workspaces = useQuery(workspacesQuery);
  const session = useQuery(sessionQuery);
  if (workspaces.isPending) return null;
  const list = workspaces.data?.workspaces ?? [];
  const last = lastWorkspace(session.data?.user.email);
  const open = list.find((w) => w.workspaceId === last) ?? list[0];
  if (!open) return <Navigate to="/" replace />;
  return (
    <Navigate
      to="/w/$workspaceId/notifications"
      params={{ workspaceId: open.workspaceId }}
      replace
    />
  );
}
