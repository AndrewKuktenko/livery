import type { ApiKey, CreatedApiKey, KeyKind, KeyMode } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { copyLabel, CopyProblem, useCopy } from "../clipboard.tsx";
import { getRouteApi } from "@tanstack/react-router";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { KeyIcon, MoreIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { Menu, MenuItem } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { formatAgo, formatDay } from "../dates.ts";
import {
  accountKeysQuery,
  accountsQuery,
  accountWorkspacesQuery,
  keysQuery,
  queryKeys,
  useAppSends,
  useIsManager,
  useRole,
} from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { queries } from "../queries.tsx";
import { sessionQuery } from "../session.ts";
import { CopyButton } from "./sending-domain-page.tsx";

const workspaceRoute = getRouteApi("/_signedIn/w/$workspaceId/keys");
const accountRoute = getRouteApi("/_signedIn/a/$accountId/keys");

/** The longest key name the API stores. */
const NAME_MAX = 32;

/** The two kinds of key, as a manager reads them. */
const KINDS: Record<KeyKind, { title: string; short: string; what: string; account: string }> = {
  send: {
    title: "For sending from your app",
    short: "Sending from your app",
    what: "Your app uses it to send these emails. It can't change them.",
    account:
      "Your app uses it to send the emails of any workspace, naming the workspace each time.",
  },
  developer: {
    title: "For developer tools",
    short: "Developer tools",
    what: "For the command line, scripts and AI assistants. It can do what you can do here.",
    account:
      "For the command line, scripts and AI assistants. It can do what you can do, in every workspace.",
  },
};

const MODES: Record<KeyMode, { name: string; hint: string }> = {
  test: { name: "Test", hint: "Never reaches a real inbox. Use it while you build." },
  live: { name: "Live", hint: "Sends to real people." },
};

/** Where new keys go: this Workspace, or the whole Account. */
type Place = { workspaceId: string } | { accountId: string };

/**
 * Settings → Keys: this workspace's keys (docs/adr/0055). Managers make them, for sending from an
 * app and for developer tools; Editors see and revoke their own. A new or replaced key is shown
 * once.
 */
export function KeysPage() {
  const { workspaceId } = workspaceRoute.useParams();
  const isManager = useIsManager(workspaceId);
  const role = useRole(workspaceId);
  const keys = useQuery(keysQuery(workspaceId));
  const appSends = useAppSends(workspaceId);
  const place = { workspaceId };

  return (
    <KeysLayout
      title="Keys"
      intro={
        isManager
          ? "Keys let your app, or a developer's tools, reach this workspace's emails."
          : "Your keys for developer tools."
      }
      listTip={
        isManager
          ? "Each key is shown once, when you make it."
          : "Managers make the keys, for your app and for developer tools."
      }
      why={
        appSends
          ? "Your app sends this workspace's emails, so it needs a key for sending from your app: make one here and give it to whoever runs your app."
          : undefined
      }
      place={place}
      // Only Managers make keys (Editors are refused); none until the role is known.
      kinds={isManager ? ["send", "developer"] : []}
      empty={
        isManager
          ? "No keys yet. Make one above when your app or a developer needs to reach your emails."
          : role === undefined
            ? ""
            : "You have no keys. Ask a Manager if a developer tool needs one."
      }
      listLabel={isManager ? "Keys in this workspace" : "Your keys"}
      keys={keys.data?.keys}
      error={keys.error}
    />
  );
}

/**
 * Account → Keys: keys that work in every workspace of the Account, and every workspace's own
 * keys, for its Owners and Admins to see and revoke.
 */
export function AccountKeysPage() {
  const { accountId } = accountRoute.useParams();
  const keys = useQuery(accountKeysQuery(accountId));
  const accounts = useQuery(accountsQuery);
  const accountName = accounts.data?.accounts.find((a) => a.accountId === accountId)?.name ?? "";
  // Keys for every workspace, and the IDs they name a workspace by, are for developers.
  const developer = useDeveloperDetails();
  return (
    <KeysLayout
      title="Keys"
      intro={
        developer
          ? `Keys made here work in every workspace in ${accountName}.`
          : `Every key in ${accountName}'s workspaces, with when it was last used.`
      }
      listTip={
        developer
          ? "The keys made here, and every workspace's own keys, with when each was last used."
          : "Revoke one nobody uses any more."
      }
      place={{ accountId }}
      kinds={developer ? ["send", "developer"] : []}
      empty={
        developer
          ? "No keys yet. Make one above when your app or a developer needs to reach your emails."
          : "No keys yet. Your developers make them, in each workspace's Settings."
      }
      listLabel={`Every key in ${accountName}`}
      keys={keys.data?.keys}
      error={keys.error}
      after={developer && <WorkspaceIds accountId={accountId} />}
    />
  );
}

/**
 * Each workspace's ID for developers (its slug, docs/adr/0062), which an account key names it by
 * when it sends or fetches.
 */
function WorkspaceIds({ accountId }: { accountId: string }) {
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const id = useId();
  const list = workspaces.data?.workspaces ?? [];
  if (list.length === 0) return null;
  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex items-center gap-1.5">
        <h2 id={id} className="font-semibold">
          Workspace IDs
        </h2>
        <InfoTip about="Workspace IDs">
          An account key names the workspace it sends for by its ID. Change one on the
          workspace&apos;s Settings › Fields.
        </InfoTip>
      </div>
      <ul
        aria-label="Workspace IDs"
        className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
      >
        {list.map((workspace) => (
          <li key={workspace.workspaceId} className="flex items-center gap-3 px-4 py-2.5">
            <span className="min-w-0 flex-1 truncate text-sm">{workspace.name}</span>
            <code className="truncate rounded-sm bg-canvas px-2 py-0.5 font-mono text-xs">
              {workspace.slug}
            </code>
            <CopyButton value={workspace.slug} label={`Copy ${workspace.name}'s ID`} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function KeysLayout({
  title,
  intro,
  listTip,
  why,
  place,
  kinds,
  empty,
  listLabel,
  keys,
  error,
  after,
}: {
  title: string;
  /** One line under the title. */
  intro: string;
  /** More about the keys listed, in the "i" beside the list's heading. */
  listTip: string;
  /** Why Settings lists Keys with developer details off, under the intro. */
  why?: string;
  place: Place;
  kinds: KeyKind[];
  empty: string;
  listLabel: string;
  keys: ApiKey[] | undefined;
  error: Error | null;
  /** More under the keys. */
  after?: ReactNode;
}) {
  // Each key made or replaced here, shown once until Done: two made at once both show.
  const [created, setCreated] = useState<CreatedApiKey[]>([]);
  const show = (made: CreatedApiKey) => setCreated((shown) => [...shown, made]);
  const listId = useId();
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section className="-mb-2">
        <h1 className="mb-1.5 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
          {title}
        </h1>
        <p className="max-w-[68ch] text-sm text-muted-foreground">{intro}</p>
        {why && (
          <p className="mt-3 max-w-[68ch] rounded-md border bg-canvas px-3 py-2 text-sm">{why}</p>
        )}
      </section>

      {created.length > 0
        ? created.map((made) => (
            <NewKey
              key={made.keyId}
              created={made}
              place={place}
              onDone={() => setCreated((shown) => shown.filter((key) => key !== made))}
            />
          ))
        : kinds.length > 0 && (
            <div
              className={cn("grid gap-3", kinds.length > 1 && "sm:grid-cols-2")}
              aria-label="Make a key"
              role="group"
            >
              {kinds.map((kind) => (
                <KeyChoice key={kind} kind={kind} place={place} onCreated={show} />
              ))}
            </div>
          )}

      <section aria-labelledby={listId}>
        <div className="mb-3 flex items-center gap-1.5">
          <h2 id={listId} className="min-w-0 font-semibold">
            {listLabel}
          </h2>
          <InfoTip about={listLabel}>{listTip}</InfoTip>
        </div>
        {error && (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {error.message}
          </p>
        )}
        {keys && keys.length > 0 && (
          <ul
            aria-label="Keys"
            className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
          >
            {keys.map((key) => (
              <KeyRow key={key.keyId} apiKey={key} place={place} onReplaced={show} />
            ))}
          </ul>
        )}
        {keys?.length === 0 && empty && (
          <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            {empty}
          </p>
        )}
      </section>
      {after}
    </div>
  );
}

function invalidate(place: Place) {
  return "workspaceId" in place
    ? queries.invalidateQueries({ queryKey: queryKeys.keys(place.workspaceId) })
    : queries.invalidateQueries({ queryKey: queryKeys.accountKeys(place.accountId) });
}

/** One way to make a key: what it's for, Test or Live, an optional name, and "Make key". */
function KeyChoice({
  kind,
  place,
  onCreated,
}: {
  kind: KeyKind;
  place: Place;
  onCreated: (created: CreatedApiKey) => void;
}) {
  const id = useId();
  const [mode, setMode] = useState<KeyMode>("test");
  const [name, setName] = useState("");
  const [naming, setNaming] = useState(false);
  const words = KINDS[kind];
  const create = useMutation({
    mutationFn: () => {
      const json = {
        kind,
        mode,
        name: name.trim() || `${kind === "send" ? "Send" : "Developer"} key (${mode})`,
      };
      return "workspaceId" in place
        ? call(api(place.workspaceId).v1.keys.$post({ json }))
        : call(
            api().v1.accounts[":accountId"].keys.$post({
              param: { accountId: place.accountId },
              json,
            }),
          );
    },
    onSuccess: async (created) => {
      setName("");
      setNaming(false);
      onCreated(created);
      await invalidate(place);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  return (
    <form
      onSubmit={submit}
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-lg border bg-background p-4 shadow-xs"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
        >
          <KeyIcon />
        </span>
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 id={`${id}-title`} className="min-w-0 text-sm font-semibold">
            {words.title}
          </h2>
          <InfoTip about={words.title}>{"accountId" in place ? words.account : words.what}</InfoTip>
        </div>
      </div>
      <ModeToggle
        id={id}
        label={`Test or live, ${words.short.toLowerCase()}`}
        mode={mode}
        onChange={setMode}
      />
      {naming ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input
            id={`${id}-name`}
            maxLength={NAME_MAX}
            value={name}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            placeholder={kind === "send" ? "For example: Booking app" : "For example: My laptop"}
          />
        </div>
      ) : (
        <button
          type="button"
          className="-my-1 self-start rounded-sm py-1 text-xs text-muted-foreground underline pointer-coarse:-my-3.5 pointer-coarse:py-3.5 underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70"
          onClick={() => setNaming(true)}
        >
          Give it a name
        </button>
      )}
      <Button
        type="submit"
        className="mt-auto self-start"
        aria-label={`Make a ${MODES[mode].name.toLowerCase()} key ${words.title.toLowerCase()}`}
        disabled={create.isPending}
      >
        Make {MODES[mode].name.toLowerCase()} key
      </Button>
      {create.error && (
        <p role="alert" className="text-sm text-destructive">
          {create.error.message}
        </p>
      )}
    </form>
  );
}

/** Test or Live, as two segments; a line under it says what the chosen one does. */
function ModeToggle({
  id,
  label,
  mode,
  onChange,
}: {
  id: string;
  label: string;
  mode: KeyMode;
  onChange: (mode: KeyMode) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="radiogroup"
        aria-label={label}
        aria-describedby={`${id}-mode`}
        className="inline-flex self-start rounded-lg bg-muted p-0.5"
      >
        {(["test", "live"] as const).map((option) => {
          const checked = mode === option;
          return (
            <label
              key={option}
              className={cn(
                "relative inline-flex h-7 cursor-pointer items-center rounded-md px-3 text-xs font-medium text-muted-foreground transition-[color,background-color,box-shadow] hover:text-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/70",
                checked && "bg-background text-foreground shadow-sm",
              )}
            >
              <input
                type="radio"
                className="absolute inset-0 cursor-pointer opacity-0 pointer-coarse:-inset-y-2"
                name={`${id}-mode`}
                value={option}
                checked={checked}
                onChange={() => onChange(option)}
              />
              {MODES[option].name}
            </label>
          );
        })}
      </div>
      <p id={`${id}-mode`} className="text-xs text-muted-foreground">
        {MODES[mode].hint}
      </p>
    </div>
  );
}

/** The secret, once: Livery stores only a hash of it. */
function NewKey({
  created,
  place,
  onDone,
}: {
  created: CreatedApiKey;
  place: Place;
  onDone: () => void;
}) {
  const id = useId();
  const { state: copied, copy: copyText } = useCopy();
  const copy = () => copyText(created.key);
  const account = "accountId" in place;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border border-success/40 bg-success/5 p-4"
    >
      <h2 id={`${id}-title`} className="mb-1 font-semibold">
        “{created.name}” is ready
      </h2>
      <p className="mb-3 text-sm">
        Copy it now: this is the only time it's shown. Livery can't show it again.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          aria-label="Your new key"
          readOnly
          value={created.key}
          className="font-mono text-xs"
          onFocus={(event) => event.target.select()}
        />
        <Button variant="outline" onClick={copy}>
          {copyLabel(copied, "Copy")}
        </Button>
      </div>
      <CopyProblem state={copied} className="mt-2" />
      <p className="mt-3 text-sm text-muted-foreground">
        {created.kind === "developer" ? (
          <>
            Sign the command line in with it: <code>livery login</code>, then paste it.
          </>
        ) : (
          <>
            Give it to whoever runs your app, to keep with the app's other secrets.
            {account && " Your app names the workspace each time it sends."}
          </>
        )}
        {created.mode === "test" && " It's a test key: nothing it sends reaches a real inbox."}
      </p>
      <Button size="sm" className="mt-3" onClick={onDone}>
        Done
      </Button>
    </section>
  );
}

/** One key: its name, what it's for, Test or Live, where it works, and when it was last used. */
function KeyRow({
  apiKey,
  place,
  onReplaced,
}: {
  apiKey: ApiKey;
  place: Place;
  onReplaced: (created: CreatedApiKey) => void;
}) {
  const developer = useDeveloperDetails();
  const session = useQuery(sessionQuery);
  const [confirming, setConfirming] = useState<"replace" | "revoke" | null>(null);
  const param = { keyId: apiKey.keyId };
  const replace = useMutation({
    mutationFn: () =>
      "workspaceId" in place
        ? call(api(place.workspaceId).v1.keys[":keyId"].rotate.$post({ param }))
        : call(
            api().v1.accounts[":accountId"].keys[":keyId"].rotate.$post({
              param: { ...param, accountId: place.accountId },
            }),
          ),
    onSuccess: async (created) => {
      setConfirming(null);
      onReplaced(created);
      await invalidate(place);
    },
  });
  const revoke = useMutation({
    mutationFn: () =>
      "workspaceId" in place
        ? call(api(place.workspaceId).v1.keys[":keyId"].$delete({ param }))
        : call(
            api().v1.accounts[":accountId"].keys[":keyId"].$delete({
              param: { ...param, accountId: place.accountId },
            }),
          ),
    onSuccess: () => invalidate(place),
  });
  const error = replace.error ?? revoke.error;
  const mine = apiKey.ownerEmail !== null && apiKey.ownerEmail === session.data?.user.email;
  // Someone else's developer key acts as them: only they replace it (the API refuses others);
  // anyone who sees it can revoke it.
  const replaceable = apiKey.kind !== "developer" || mine;

  const facts: ReactNode[] = [KINDS[apiKey.kind].short];
  if ("accountId" in place) {
    facts.push(<WorksIn key="in" accountId={place.accountId} workspaceId={apiKey.workspaceId} />);
  }
  if (apiKey.kind === "developer")
    facts.push(mine ? "Yours" : (apiKey.ownerEmail ?? "A former member's"));
  facts.push(
    apiKey.lastUsedAt ? (
      <span key="used" title={new Date(apiKey.lastUsedAt).toLocaleString()}>
        Last used {formatAgo(apiKey.lastUsedAt)}
      </span>
    ) : (
      "Never used"
    ),
  );

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium">{apiKey.name}</span>
            <ModeBadge mode={apiKey.mode} />
            {developer && (
              <code className="text-xs text-muted-foreground" title="The key's first characters">
                {apiKey.start}…
              </code>
            )}
          </div>
          <p className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
            {facts.map((fact, index) => (
              <span key={index} className="inline-flex gap-x-1.5">
                {fact}
                <span aria-hidden>·</span>
              </span>
            ))}
            <span>
              Made <time dateTime={apiKey.createdAt}>{formatDay(apiKey.createdAt)}</time>
            </span>
          </p>
        </div>
        <Menu label={`More for ${apiKey.name}`} trigger={<MoreIcon />}>
          {(close) => (
            <>
              {replaceable && (
                <MenuItem
                  hint="The old key stops working at once."
                  onSelect={() => {
                    close();
                    setConfirming("replace");
                  }}
                >
                  Replace with a new key
                </MenuItem>
              )}
              <MenuItem
                tone="destructive"
                onSelect={() => {
                  close();
                  setConfirming("revoke");
                }}
              >
                Revoke
              </MenuItem>
            </>
          )}
        </Menu>
      </div>
      {confirming && (
        <div
          role="alertdialog"
          aria-label={`${confirming === "replace" ? "Replace" : "Revoke"} ${apiKey.name}?`}
          className="mt-3 rounded-md border border-warning/40 bg-warning/5 p-3"
        >
          <p className="text-sm">
            {confirming === "replace"
              ? "A new key with the same name takes this one's place, and this one stops working at once. Put the new key everywhere this one is used."
              : "This key stops working at once. Anything still using it is turned away."}
          </p>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant={confirming === "revoke" ? "destructive" : "default"}
              disabled={replace.isPending || revoke.isPending}
              onClick={() => (confirming === "replace" ? replace.mutate() : revoke.mutate())}
            >
              {confirming === "replace" ? "Replace" : "Revoke"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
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

function ModeBadge({ mode }: { mode: KeyMode }) {
  return (
    <span
      className={cn(
        "rounded-sm px-2 text-xs leading-5 font-medium",
        mode === "live" ? "bg-success/10 text-success" : "bg-warning/10 text-warning",
      )}
    >
      {MODES[mode].name}
    </span>
  );
}

/** "Every workspace" for an Account key; a Workspace key's workspace by name. */
function WorksIn({ accountId, workspaceId }: { accountId: string; workspaceId: string | null }) {
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  if (workspaceId === null) return <>Every workspace</>;
  const name = workspaces.data?.workspaces.find((w) => w.workspaceId === workspaceId)?.name;
  return <>{name ?? "A workspace"}</>;
}
