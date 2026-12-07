import type {
  Provider,
  ProviderConnection,
  ProviderConnectionInput,
  SendingMethod,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { CheckIcon, CodeIcon, MailIcon, MoreIcon, SendIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { DisclosureSummary } from "@/components/ui/disclosure";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label, Select } from "@/components/ui/input";
import { Menu, MenuItem } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { api, ApiError, call } from "../api.ts";
import { formatDay } from "../dates.ts";
import {
  accountSendingQuery,
  accountsQuery,
  queryKeys,
  sendingQuery,
  useIsManager,
  workspacesQuery,
} from "../data.ts";
import { queries } from "../queries.tsx";
import { sessionQuery } from "../session.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { ConfirmYourEmail } from "./confirm-email.tsx";
import { AccountSendingDomainCard, SendingDomainCard } from "./sending-domain-page.tsx";

const workspaceRoute = getRouteApi("/_signedIn/w/$workspaceId/sending");
const accountRoute = getRouteApi("/_signedIn/a/$accountId/sending");

/** Each provider, as the person setting it up knows it. */
const PROVIDERS: Record<Provider, { name: string; hint: string }> = {
  resend: { name: "Resend", hint: "An API key from Resend" },
  sendgrid: { name: "SendGrid", hint: "An API key from SendGrid" },
  mailgun: { name: "Mailgun", hint: "Your sending domain and an API key" },
  ses: { name: "Amazon SES", hint: "An AWS access key that may send email" },
  smtp: { name: "SMTP server", hint: "Any email service: its server, login and password" },
};
/** What each provider's secret is called, for "password ending 4242". */
const SECRET_WORD: Record<Provider, string> = {
  resend: "key",
  sendgrid: "key",
  mailgun: "key",
  ses: "secret key",
  smtp: "password",
};
const ORDER: Provider[] = ["resend", "sendgrid", "mailgun", "ses", "smtp"];

/** Built-in sending, before this Livery's operator switches it on (docs/adr/0051). */
const LIVERY_OFF =
  "Sending from Livery isn't switched on yet, so emails sent this way don't go out.";

/** Whether a workspace and its account have the same name, as people read them. */
function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The three ways to send, in the words of the cards that choose them. */
const METHODS: Record<SendingMethod, { title: string; summary: string }> = {
  builtin: { title: "Livery sends it", summary: "Livery sends your emails for you." },
  provider: {
    title: "Your email provider",
    summary: "Your emails go out through your own email provider.",
  },
  app: {
    title: "Your app sends it",
    summary: "Your app sends your emails itself; Livery only makes them.",
  },
};

/**
 * A way to send in words, with the developer switch off (#80) or on: apps are developers' words,
 * so a manager reads that their developers' code sends the emails.
 */
function methodWords(method: SendingMethod, developer: boolean) {
  if (method !== "app" || developer) return METHODS[method];
  return {
    title: "Your developers send it",
    summary: "Your developers' code sends your emails; Livery only makes them.",
  };
}

/**
 * Where the sending is set: one Workspace (which follows its Account unless it chooses its own),
 * or the whole Account. Each knows how to read and change its own.
 */
interface Place {
  /** "this workspace's" or "your workspaces'", for the words around the cards. */
  whose: string;
  /** The method in effect here. */
  method: SendingMethod;
  /** This place's own connection. */
  connection: ProviderConnection | null;
  /** The Account's connection, which serves a Workspace without its own. */
  inherited: ProviderConnection | null;
  /** The sender a connection test needs, when the place has none of its own to send from. */
  testNeedsFrom: boolean;
  /** This Livery's built-in sending isn't switched on yet: what it sends doesn't go out. */
  builtinOff: boolean;
  setMethod: (method: SendingMethod) => Promise<unknown>;
  saveConnection: (input: ProviderConnectionInput) => Promise<unknown>;
  /** Disconnects this place's own connection, and stops using it when nothing else would serve. */
  removeConnection: () => Promise<unknown>;
  testConnection: (from: string | undefined) => Promise<{ to: string }>;
}

/**
 * Settings → Sending: how this workspace's emails go out (docs/adr/0051). It follows its
 * Account's choice ("Same as …") until a Manager changes it here.
 */
export function SendingPage() {
  const { workspaceId } = workspaceRoute.useParams();
  const manager = useIsManager(workspaceId);
  const developer = useDeveloperDetails();
  const sending = useQuery({ ...sendingQuery(workspaceId), enabled: manager });
  const [changing, setChanging] = useState(false);
  const data = sending.data;
  const refresh = () => queries.invalidateQueries({ queryKey: queryKeys.sending(workspaceId) });
  const routes = api(workspaceId).v1.sending;
  const workspaces = useQuery(workspacesQuery).data?.workspaces;
  const here = workspaces?.find((w) => w.workspaceId === workspaceId);
  // Someone whose only workspace has their account's name: "Same as" it would name itself, so
  // the choices show as this workspace's, and choosing sets it here.
  const solo =
    here !== undefined &&
    data !== undefined &&
    workspaces?.filter((w) => w.accountId === here.accountId).length === 1 &&
    sameName(here.name, data.accountName);
  const following = data?.override === null && !solo;

  const place: Place | undefined = data && {
    whose: "this workspace's",
    method: data.method,
    connection: data.connection,
    inherited: data.accountConnection,
    testNeedsFrom: false,
    builtinOff: data.builtinSending === "off",
    setMethod: async (method) => {
      await call(routes.$patch({ json: { method } }));
      await refresh();
      setChanging(false);
    },
    saveConnection: async (json) => {
      await call(routes.connection.$put({ json }));
      await refresh();
    },
    removeConnection: async () => {
      const after = await call(routes.connection.$delete());
      try {
        // Its own provider was what it sent with: Livery sends again, unless the Account's serves.
        if (after.override === "provider" && !after.accountConnection) {
          const fallback = after.accountMethod === "provider" ? "builtin" : null;
          await call(routes.$patch({ json: { method: fallback } }));
        }
      } finally {
        // Removed either way: the page shows it gone, whatever the method's change answered.
        await refresh();
      }
    },
    testConnection: (from) => call(routes.connection.test.$post({ json: from ? { from } : {} })),
  };
  const sameAs = useMutation({
    mutationFn: async () => {
      await call(routes.$patch({ json: { method: null } }));
      await refresh();
    },
  });

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <section>
        <h1 className="mb-1.5 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
          Sending
        </h1>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          {developer
            ? "How this workspace's emails reach people, when you or your app send them."
            : "How this workspace's emails reach people when you send them."}
        </p>
      </section>

      {!manager && (
        <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          Only Managers change how this workspace sends.
        </p>
      )}
      {sending.error && (
        <p role="alert" className="text-sm text-destructive">
          {sending.error.message}
        </p>
      )}

      {data && place && following && (
        <div
          role="group"
          aria-label={`Same as ${data.accountName}`}
          className="flex flex-col gap-3 rounded-lg border bg-background p-4 shadow-xs sm:flex-row sm:items-center"
        >
          <MethodIcon method={data.method} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Same as {data.accountName}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {data.method === "builtin" && place.builtinOff
                ? LIVERY_OFF
                : methodWords(data.method, developer).summary}
              {data.method === "provider" && data.accountConnection
                ? ` (${PROVIDERS[data.accountConnection.provider].name})`
                : ""}{" "}
              Set for every workspace in {data.accountName}.
            </p>
          </div>
          {!changing && (
            <Button
              variant="outline"
              size="sm"
              className="self-start sm:self-auto"
              onClick={() => setChanging(true)}
            >
              Change
            </Button>
          )}
        </div>
      )}

      {data && place && !following && !solo && (
        <p className="-mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          This workspace's own choice.
          <Button
            variant="link"
            className="h-auto p-0 text-sm"
            disabled={sameAs.isPending}
            onClick={() => sameAs.mutate()}
          >
            Use the same as {data.accountName}
          </Button>
        </p>
      )}

      {/* Livery's sending from your own domain (docs/adr/0059), while Livery sends. */}
      {data?.method === "builtin" && following && !changing && (
        <SendingDomainCard workspaceId={workspaceId} />
      )}

      {place && (!following || changing) && (
        <SendingChoices
          place={place}
          ownDomain={
            data?.method === "builtin" ? (
              <SendingDomainCard workspaceId={workspaceId} inCard />
            ) : undefined
          }
          onCancel={following ? () => setChanging(false) : undefined}
        />
      )}
      {sameAs.error && (
        <p role="alert" className="text-sm text-destructive">
          {sameAs.error.message}
        </p>
      )}
    </div>
  );
}

/**
 * Account → Sending: how the Account's Workspaces send unless one chooses its own, for its
 * Owners and Admins (docs/adr/0051).
 */
export function AccountSendingPage() {
  const { accountId } = accountRoute.useParams();
  const accounts = useQuery(accountsQuery);
  const account = accounts.data?.accounts.find((a) => a.accountId === accountId);
  const name = account?.name ?? "";
  const routes = api().v1.accounts[":accountId"].sending;
  const param = { accountId };
  const sending = useQuery(accountSendingQuery(accountId));
  const refresh = () =>
    queries.invalidateQueries({ queryKey: queryKeys.accountSending(accountId) });
  const data = sending.data;
  const place: Place | undefined = data && {
    whose: "your workspaces'",
    method: data.method,
    connection: data.connection,
    inherited: null,
    testNeedsFrom: true,
    builtinOff: data.builtinSending === "off",
    setMethod: async (method) => {
      await call(routes.$patch({ param, json: { method } }));
      await refresh();
    },
    saveConnection: async (json) => {
      await call(routes.connection.$put({ param, json }));
      await refresh();
    },
    removeConnection: async () => {
      const after = await call(routes.connection.$delete({ param }));
      try {
        if (after.method === "provider") {
          await call(routes.$patch({ param, json: { method: "builtin" } }));
        }
      } finally {
        await refresh();
      }
    },
    testConnection: (from) =>
      call(routes.connection.test.$post({ param, json: { from: from ?? "" } })),
  };

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <section>
        <div className="mb-1.5 flex items-center gap-2.5">
          <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
            Sending
          </h1>
          <InfoTip about="Sending">
            A workspace's Managers can choose differently for their own.
          </InfoTip>
        </div>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          How the emails of every workspace in {name || "this account"} reach people.
        </p>
      </section>
      {sending.error && (
        <p role="alert" className="text-sm text-destructive">
          {sending.error.message}
        </p>
      )}
      {/* The Account's domain, which every workspace sends from (docs/adr/0078). */}
      {place && (
        <SendingChoices
          place={place}
          ownDomain={
            data?.method === "builtin" ? (
              <AccountSendingDomainCard accountId={accountId} owner={account?.role === "owner"} />
            ) : undefined
          }
        />
      )}
    </div>
  );
}

function MethodIcon({ method }: { method: SendingMethod }) {
  const Icon = method === "builtin" ? MailIcon : method === "provider" ? SendIcon : CodeIcon;
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
    >
      <Icon />
    </span>
  );
}

/**
 * The three ways to send, as three cards with the one in use marked: Livery sends it, your own
 * email provider (its form opens inside its card), or your app sends it.
 */
function SendingChoices({
  place,
  ownDomain,
  onCancel,
}: {
  place: Place;
  /** "Your own domain", in the Livery-sends card (docs/adr/0059). */
  ownDomain?: ReactNode;
  /** Keep following the Account, from a Workspace that only looked. */
  onCancel?: () => void;
}) {
  const use = useMutation({ mutationFn: (method: SendingMethod) => place.setMethod(method) });
  // The connection a provider send would use here: this place's own, else the Account's.
  const connection = place.connection ?? place.inherited;
  // An app that sends is a developer's choice: offered with developer details on, and asked
  // about first, since it turns Livery's own sending off. Already chosen, it shows either way.
  const developer = useDeveloperDetails();
  const [asking, setAsking] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div role="list" aria-label="Ways to send" className="flex flex-col gap-3">
        <Choice
          method="builtin"
          place={place}
          pending={use.isPending}
          onUse={() => use.mutate("builtin")}
          about="Livery sends your emails for you. Nothing to set up."
        >
          {place.builtinOff ? (
            <p
              role="note"
              className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-sm"
            >
              {LIVERY_OFF} Connect your own email provider to send them for now.
            </p>
          ) : (
            ownDomain
          )}
        </Choice>
        <Choice
          method="provider"
          place={place}
          pending={use.isPending}
          // Usable once something is connected; until then its card offers the form.
          onUse={connection ? () => use.mutate("provider") : undefined}
          useLabel={connection ? `Send through ${PROVIDERS[connection.provider].name}` : undefined}
          about="For when you already send email with Resend, SendGrid, Mailgun, Amazon SES or your own server."
          tip="Connect it, and your emails keep your sending reputation and your contract with that provider."
        >
          <ProviderPart place={place} />
        </Choice>
        {(developer || place.method === "app") && (
          <Choice
            method="app"
            place={place}
            pending={use.isPending}
            onUse={developer ? () => setAsking(true) : undefined}
            about="Your developers' code sends your emails, with Livery only making them. Sending from Livery, and from its Send button, stays off."
          >
            {!developer && place.method === "app" && (
              <p className="text-sm text-muted-foreground">
                To send from Livery again, press “Use this” on one of the ways above.
              </p>
            )}
          </Choice>
        )}
      </div>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        closable={!use.isPending}
        title="Let your app send the emails?"
        description={`Livery stops sending ${place.whose} emails, and Send on each email turns off. Your app has to send every email itself.`}
      >
        <DialogFooter>
          <Button variant="ghost" disabled={use.isPending} onClick={() => setAsking(false)}>
            Cancel
          </Button>
          <Button
            disabled={use.isPending}
            onClick={() => use.mutate("app", { onSettled: () => setAsking(false) })}
          >
            {use.isPending ? "Switching…" : "Yes, my app sends them"}
          </Button>
        </DialogFooter>
      </Dialog>
      {onCancel && (
        <Button variant="ghost" className="self-start" onClick={onCancel}>
          Keep it the same
        </Button>
      )}
      {use.error && (
        <p role="alert" className="text-sm text-destructive">
          {use.error.message}
        </p>
      )}
    </div>
  );
}

/** One way to send: what it is, whether it's in use, and the button that uses it. */
function Choice({
  method,
  place,
  pending,
  about,
  tip,
  onUse,
  useLabel = "Use this",
  children,
}: {
  method: SendingMethod;
  place: Place;
  pending: boolean;
  /** What this way is and what choosing it means, read before choosing: it stays on the card. */
  about: string;
  /** More about it, in the "i" beside its title. */
  tip?: string;
  /** Uses it; absent while it can't be used yet. */
  onUse: (() => void) | undefined;
  useLabel?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const inUse = place.method === method;
  const { title } = methodWords(method, useDeveloperDetails());
  return (
    <section
      role="listitem"
      aria-labelledby={`${id}-title`}
      aria-current={inUse ? "true" : undefined}
      className={cn(
        "flex flex-col gap-4 rounded-lg border bg-background p-4 shadow-xs",
        inUse && "border-primary/60 ring-1 ring-primary/30",
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <MethodIcon method={method} />
          <div className="min-w-0">
            <div className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <h2 id={`${id}-title`} className="text-sm font-semibold">
                  {title}
                </h2>
                {tip && <InfoTip about={title}>{tip}</InfoTip>}
              </span>
              {inUse && (
                <span className="inline-flex items-center gap-1 rounded-sm bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                  <CheckIcon className="size-3" />
                  In use
                </span>
              )}
            </div>
            <p className="max-w-[60ch] text-sm text-muted-foreground">{about}</p>
          </div>
        </div>
        {!inUse && onUse && (
          <Button
            size="sm"
            variant="outline"
            className="self-start sm:ml-auto"
            disabled={pending}
            aria-label={`${useLabel}: ${title}`}
            onClick={onUse}
          >
            {useLabel}
          </Button>
        )}
      </div>
      {children && <div className="sm:pl-12">{children}</div>}
    </section>
  );
}

/**
 * The provider card's own part: "Connect your email provider" and its form, or the connection
 * with its test, Change and Disconnect.
 */
function ProviderPart({ place }: { place: Place }) {
  const [editing, setEditing] = useState(false);
  const own = place.connection;
  const connection = own ?? place.inherited;
  if (editing) {
    return (
      <ConnectionForm
        current={own}
        onSave={place.saveConnection}
        onDone={() => setEditing(false)}
      />
    );
  }
  if (!connection) {
    return (
      <Button
        size="sm"
        variant={place.method === "provider" ? "default" : "outline"}
        onClick={() => setEditing(true)}
      >
        Connect your email provider
      </Button>
    );
  }
  return (
    <Connected
      place={place}
      connection={connection}
      fromAccount={!own}
      onChange={() => setEditing(true)}
    />
  );
}

/** The connection a provider send uses here: its provider, its key's last 4, a test, Change. */
function Connected({
  place,
  connection,
  fromAccount,
  onChange,
}: {
  place: Place;
  connection: ProviderConnection;
  /** The Account's, serving this Workspace: it's changed in the Account area. */
  fromAccount: boolean;
  onChange: () => void;
}) {
  const id = useId();
  const words = PROVIDERS[connection.provider];
  const session = useQuery(sessionQuery);
  const [from, setFrom] = useState("");
  const test = useMutation({ mutationFn: () => place.testConnection(from.trim() || undefined) });
  const disconnect = useMutation({ mutationFn: () => place.removeConnection() });
  const inUse = place.method === "provider";
  // The test goes to your own email, once it's confirmed (docs/adr/0071).
  const unconfirmed = test.error instanceof ApiError && test.error.code === "email_not_verified";
  const error = (unconfirmed ? undefined : test.error) ?? disconnect.error;

  return (
    <div
      aria-label={`${words.name} connection`}
      role="group"
      className="flex flex-col gap-3 rounded-md border bg-canvas/60 p-3"
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-medium">{words.name}</span>
          <span className="text-muted-foreground">
            {" "}
            · {summary(connection)} · {SECRET_WORD[connection.provider]} ending{" "}
            {connection.secretEnding}
            {fromAccount
              ? " · set up for your whole account"
              : ` · updated ${formatDay(connection.updatedAt)}`}
          </span>
        </p>
        {!fromAccount && (
          <Menu label={`More for ${words.name}`} trigger={<MoreIcon />} align="end">
            {(close) => (
              <>
                <MenuItem
                  onSelect={() => {
                    close();
                    onChange();
                  }}
                >
                  Change
                </MenuItem>
                <MenuItem
                  tone="destructive"
                  hint={
                    inUse
                      ? place.builtinOff
                        ? "Sending goes back to Livery, which isn't switched on yet."
                        : "Livery sends for you again."
                      : undefined
                  }
                  onSelect={() => {
                    close();
                    disconnect.mutate();
                  }}
                >
                  Disconnect
                </MenuItem>
              </>
            )}
          </Menu>
        )}
      </div>
      {!inUse && (
        <p className="text-sm text-muted-foreground">
          Connected, but not in use yet: send yourself a test, then send through {words.name}.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        {place.testNeedsFrom && (
          <div className="flex min-w-56 flex-col gap-1">
            <Label htmlFor={`${id}-from`} className="text-xs">
              Send the test from
            </Label>
            <Input
              id={`${id}-from`}
              type="email"
              className="h-8"
              placeholder="For example: hello@yourcompany.com"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={test.isPending || (place.testNeedsFrom && !from.trim())}
          onClick={() => test.mutate()}
        >
          {test.isPending ? "Sending…" : "Send me a test"}
        </Button>
        {fromAccount && (
          <Button size="sm" variant="ghost" onClick={onChange}>
            Connect a different one
          </Button>
        )}
      </div>
      {test.isSuccess && (
        <p role="status" className="text-sm text-success">
          Sent to {test.data.to}. If it's in your inbox, {words.name} is working.
        </p>
      )}
      {!test.isSuccess && session.data && !error && (
        <p className="text-xs text-muted-foreground">The test goes to {session.data.user.email}.</p>
      )}
      {unconfirmed && (
        <ConfirmYourEmail
          why="Confirm your email to send yourself a test."
          onConfirmed={() => test.reset()}
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}
    </div>
  );
}

/** What isn't secret about a connection, in a few words. */
function summary(connection: ProviderConnection): string {
  const { settings } = connection;
  switch (connection.provider) {
    case "smtp":
      return `${String(settings.host)}:${String(settings.port)}`;
    case "mailgun":
      return `${String(settings.domain)}${settings.region === "eu" ? " (EU)" : ""}`;
    case "ses":
      return String(settings.region);
    case "sendgrid":
      return settings.region === "eu" ? "EU" : "Connected";
    default:
      return "Connected";
  }
}

type Fields = Record<string, string>;

/** Connect a provider, or change the connected one; a secret left empty keeps the stored one. */
function ConnectionForm({
  current,
  onSave,
  onDone,
}: {
  current: ProviderConnection | null;
  onSave: (input: ProviderConnectionInput) => Promise<unknown>;
  onDone: () => void;
}) {
  const id = useId();
  const [provider, setProvider] = useState<Provider>(current?.provider ?? "resend");
  // The connected provider's settings, as it starts: another provider starts empty.
  const stored = (option: Provider): Fields =>
    option === current?.provider
      ? Object.fromEntries(
          Object.entries(current.settings).map(([key, value]) => [key, String(value)]),
        )
      : {};
  const [fields, setFields] = useState<Fields>(() => stored(provider));
  /** Another provider: nothing typed for this one (a key, a region) carries over to it. */
  const pick = (option: Provider) => {
    if (option === provider) return;
    setProvider(option);
    setFields(stored(option));
  };
  const keeping = current?.provider === provider ? current.secretEnding : undefined;
  const set = (name: string) => (value: string) => setFields({ ...fields, [name]: value });
  const value = (name: string, fallback = "") => fields[name] ?? fallback;
  const save = useMutation({
    mutationFn: () => onSave(input(provider, fields)),
    onSuccess: onDone,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  const secretHint = keeping ? `Leave empty to keep the one ending ${keeping}` : undefined;

  return (
    <form
      onSubmit={submit}
      aria-label="Connect your email provider"
      className="flex flex-col gap-5 rounded-md border bg-canvas/60 p-4"
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Which provider?</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {ORDER.map((option) => (
            <label
              key={option}
              className={cn(
                "flex cursor-pointer flex-col gap-0.5 rounded-md border px-3 py-2.5 text-sm hover:border-foreground/20 has-focus-visible:ring-3 has-focus-visible:ring-ring/70",
                provider === option && "border-primary bg-primary/5 hover:border-primary",
              )}
            >
              <span className="flex items-center gap-2 font-medium">
                <input
                  type="radio"
                  name={`${id}-provider`}
                  value={option}
                  checked={provider === option}
                  onChange={() => pick(option)}
                  className="accent-primary outline-none"
                />
                {PROVIDERS[option].name}
              </span>
              <span className="pl-5 text-xs text-muted-foreground">{PROVIDERS[option].hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        {provider === "smtp" && (
          <>
            <Field label="Server" id={`${id}-host`}>
              <Input
                id={`${id}-host`}
                required
                placeholder="smtp.example.com"
                value={value("host")}
                onChange={(e) => set("host")(e.target.value.trim())}
              />
            </Field>
            <Field label="Port" id={`${id}-port`}>
              <Input
                id={`${id}-port`}
                inputMode="numeric"
                value={value("port", "587")}
                onChange={(e) => set("port")(e.target.value.replaceAll(/\D/g, ""))}
              />
            </Field>
            <Field label="Username" id={`${id}-username`}>
              <Input
                id={`${id}-username`}
                autoComplete="off"
                value={value("username")}
                onChange={(e) => set("username")(e.target.value)}
              />
            </Field>
            <Secret
              id={`${id}-password`}
              label="Password"
              hint={secretHint}
              onChange={set("password")}
            />
          </>
        )}
        {provider === "mailgun" && (
          <>
            <Field label="Sending domain" id={`${id}-domain`}>
              <Input
                id={`${id}-domain`}
                required
                placeholder="mg.example.com"
                value={value("domain")}
                onChange={(e) => set("domain")(e.target.value.trim())}
              />
            </Field>
            <Secret id={`${id}-key`} label="API key" hint={secretHint} onChange={set("apiKey")} />
          </>
        )}
        {provider === "ses" && (
          <>
            <Field label="Region" id={`${id}-region`}>
              <Input
                id={`${id}-region`}
                required
                placeholder="eu-west-1"
                value={value("region")}
                onChange={(e) => set("region")(e.target.value.trim())}
              />
            </Field>
            <Field label="Access key ID" id={`${id}-access`}>
              <Input
                id={`${id}-access`}
                autoComplete="off"
                placeholder={keeping ? "Leave empty to keep the stored one" : undefined}
                onChange={(e) => set("accessKeyId")(e.target.value.trim())}
              />
            </Field>
            <Secret
              id={`${id}-secret`}
              label="Secret access key"
              hint={secretHint}
              onChange={set("secretAccessKey")}
            />
          </>
        )}
        {(provider === "resend" || provider === "sendgrid") && (
          <Secret id={`${id}-key`} label="API key" hint={secretHint} onChange={set("apiKey")} />
        )}
      </div>

      {(provider === "smtp" || provider === "mailgun" || provider === "sendgrid") && (
        <details className="group text-sm">
          <DisclosureSummary>Advanced</DisclosureSummary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {provider === "smtp" ? (
              <Field label="Secure connection" id={`${id}-security`}>
                <Select
                  id={`${id}-security`}
                  value={value("security", "starttls")}
                  onChange={(e) => set("security")(e.target.value)}
                >
                  <option value="starttls">STARTTLS (usually port 587)</option>
                  <option value="tls">TLS from the start (usually port 465)</option>
                </Select>
              </Field>
            ) : (
              <Field label="Region" id={`${id}-area`}>
                <Select
                  id={`${id}-area`}
                  value={value("region", provider === "mailgun" ? "us" : "global")}
                  onChange={(e) => set("region")(e.target.value)}
                >
                  <option value={provider === "mailgun" ? "us" : "global"}>
                    {provider === "mailgun" ? "US" : "Global"}
                  </option>
                  <option value="eu">EU</option>
                </Select>
              </Field>
            )}
          </div>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Connecting…" : current ? "Save" : "Connect"}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      {save.error && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}
    </form>
  );
}

function Field({
  label,
  id,
  tip,
  children,
}: {
  label: string;
  id: string;
  /** Help for the field, in an "i" beside its label. */
  tip?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        {tip && <InfoTip about={label}>{tip}</InfoTip>}
      </div>
      {children}
    </div>
  );
}

function Secret({
  id,
  label,
  hint,
  onChange,
}: {
  id: string;
  label: string;
  hint: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <Field
      label={label}
      id={id}
      tip="Keys and passwords are stored encrypted and never shown again, only their last 4 characters."
    >
      <Input
        id={id}
        type="password"
        autoComplete="new-password"
        required={!hint}
        placeholder={hint}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/** The form's fields as the API takes them; empty secrets are left out, to keep the stored ones. */
function input(provider: Provider, fields: Fields): ProviderConnectionInput {
  const text = (name: string) => (fields[name] ? fields[name] : undefined);
  switch (provider) {
    case "smtp":
      return {
        provider,
        host: fields.host ?? "",
        port: Number(fields.port || 587),
        security: fields.security === "tls" ? "tls" : "starttls",
        username: text("username"),
        password: text("password"),
      };
    case "mailgun":
      return {
        provider,
        domain: fields.domain ?? "",
        region: fields.region === "eu" ? "eu" : "us",
        apiKey: text("apiKey"),
      };
    case "ses":
      return {
        provider,
        region: fields.region ?? "",
        accessKeyId: text("accessKeyId"),
        secretAccessKey: text("secretAccessKey"),
      };
    case "sendgrid":
      return { provider, region: fields.region === "eu" ? "eu" : "global", apiKey: text("apiKey") };
    default:
      return { provider: "resend", apiKey: text("apiKey") };
  }
}
