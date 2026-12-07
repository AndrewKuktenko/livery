import type {
  AccountSendingDomainStatus,
  BuiltinSendingStatus,
  DnsRecord,
  SendingDomain,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCopy } from "../clipboard.tsx";
import { getRouteApi, Link } from "@tanstack/react-router";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  GlobeIcon,
  MailIcon,
  MoreIcon,
} from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { Menu, MenuItem } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { formatAgo } from "../dates.ts";
import {
  accountSendingDomainQuery,
  accountsQuery,
  queryKeys,
  sendingDomainQuery,
  useIsManager,
} from "../data.ts";
import { queries } from "../queries.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/sending/domain");
const accountRoute = getRouteApi("/_signedIn/a/$accountId/sending/domain");

/** How often the page asks again while a domain waits for its records. */
const RECHECK_MS = 8_000;

/** What each record does, in a manager's words. */
const PURPOSES: Record<DnsRecord["purpose"], string> = {
  dkim: "Signs your emails",
  mail_from_mx: "Receives bounce reports",
  mail_from_spf: "Lets Livery send for you",
  dmarc: "Recommended: tells inboxes what to do with fakes",
};

const RECORD_STATUS: Record<DnsRecord["status"], { label: string; className: string }> = {
  verified: { label: "Found", className: "bg-success/10 text-success" },
  pending: { label: "Waiting", className: "bg-muted text-muted-foreground" },
  failed: { label: "Not found", className: "bg-destructive/10 text-destructive" },
  recommended: { label: "Optional", className: "bg-muted text-muted-foreground" },
};

/**
 * What the domain page shows, a Workspace's or an Account's: the domain, where emails come from
 * now and once it's verified, the daily cap and the pause.
 */
interface Shown {
  domain: SendingDomain | null;
  /** Where emails come from now, said in a sentence's end ("bookings@acme.example"). */
  sendsFrom: string;
  /** Where they come from until a domain is verified. */
  liveryAddress: string;
  dailyCap: BuiltinSendingStatus["dailyCap"];
  paused: BuiltinSendingStatus["paused"];
  domainsAvailable: boolean;
}

/** Whose domain the page sets up: the calls it makes and where it keeps the answer. */
interface DomainTarget {
  set(fromAddress: string): Promise<unknown>;
  check(): Promise<unknown>;
  remove(): Promise<unknown>;
  /** Keeps an answer of the calls above, where the page reads it. */
  store(answer: unknown): void;
}

function workspaceTarget(workspaceId: string): DomainTarget {
  const store = (status: BuiltinSendingStatus) => {
    queries.setQueryData(queryKeys.sendingDomain(workspaceId), status);
    // Who the previews say emails come from follows it.
    void queries.invalidateQueries({ queryKey: [...queryKeys.sending(workspaceId), "from"] });
  };
  const domain = api(workspaceId).v1.sending.domain;
  return {
    set: (fromAddress) => call(domain.$put({ json: { fromAddress } })),
    check: () => call(domain.check.$post()),
    remove: () => call(domain.$delete()),
    store: (answer) => store(answer as BuiltinSendingStatus),
  };
}

function accountTarget(accountId: string): DomainTarget {
  const store = (status: AccountSendingDomainStatus) => {
    queries.setQueryData(queryKeys.accountSendingDomain(accountId), status);
    // Each workspace's own Sending page and previews say where its emails come from.
    void queries.invalidateQueries({ queryKey: ["sending-domain"] });
    void queries.invalidateQueries({ queryKey: ["sending"] });
  };
  const param = { accountId };
  const domain = api().v1.accounts[":accountId"].sending.domain;
  return {
    set: (fromAddress) => call(domain.$put({ param, json: { fromAddress } })),
    check: () => call(domain.check.$post({ param })),
    remove: () => call(domain.$delete({ param })),
    store: (answer) => store(answer as AccountSendingDomainStatus),
  };
}

/**
 * Settings → Sending → Your own domain (docs/adr/0059): the address Livery's emails come from, and
 * the DNS records that let them come from the Workspace's own domain instead. Managers only. A
 * Workspace whose Account has a domain sends from it until it verifies one of its own
 * (docs/adr/0078).
 */
export function SendingDomainPage() {
  const { workspaceId } = route.useParams();
  const manager = useIsManager(workspaceId);
  const status = useQuery({ ...sendingDomainQuery(workspaceId), enabled: manager });
  const data = status.data;
  const [target] = useState(() => workspaceTarget(workspaceId));
  const account = data?.accountDomain;

  return (
    <DomainFrame
      back={
        <Link
          to="/w/$workspaceId/sending"
          params={{ workspaceId }}
          className="w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          ← Sending
        </Link>
      }
      intro="When Livery sends your emails, people see them come from your own address."
      tip="An address like hello@yourcompany.com. Inboxes trust emails from your own address more."
      notAllowed={
        manager ? undefined : "Only Managers set up the domain this workspace sends from."
      }
      error={status.error?.message}
      shown={
        data && {
          ...data,
          // From the Account's domain, the start form says so rather than Livery's address.
          liveryAddress: data.domain ? data.liveryAddress : data.sendsFrom,
        }
      }
      target={target}
      startNote={
        account?.status === "verified"
          ? `Emails here come from your account's domain, ${account.domain}. A domain you verify here replaces it for this workspace.`
          : undefined
      }
    />
  );
}

/**
 * Account → Sending → Your domain (docs/adr/0078): the domain every workspace of the Account sends
 * from once verified, unless one verified its own. Verifying it lifts the Account's daily cap.
 */
export function AccountSendingDomainPage() {
  const { accountId } = accountRoute.useParams();
  const status = useQuery(accountSendingDomainQuery(accountId));
  const accounts = useQuery(accountsQuery);
  const account = accounts.data?.accounts.find((a) => a.accountId === accountId);
  const name = account?.name;
  // Its Owners set it up; its Admins see it and are told who to ask.
  const owner = account?.role === "owner";
  const [target] = useState(() => accountTarget(accountId));
  const data = status.data;
  const livery = "Livery's address for each workspace";
  return (
    <DomainFrame
      back={
        <Link
          to="/a/$accountId/sending"
          params={{ accountId }}
          className="w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          ← Sending
        </Link>
      }
      intro={`Verify your domain once, and every workspace in ${name ?? "your account"} sends from your own address.`}
      tip="An address like hello@yourcompany.com. Inboxes trust it more, and the daily limit on Livery's address goes away."
      notAllowed={
        account && !owner
          ? data?.domain?.status === "verified"
            ? `Every workspace sends from ${data.domain.fromAddress}. Only the account's owners can change it.`
            : "Only the account's owners set up its domain. Ask one of them to do it."
          : undefined
      }
      error={status.error?.message}
      shown={
        (owner || undefined) &&
        data && {
          ...data,
          sendsFrom: data.domain?.status === "verified" ? data.domain.fromAddress : livery,
          liveryAddress: livery,
        }
      }
      target={target}
      everyWorkspace
    />
  );
}

/** The domain page's frame: back, title, intro, and the domain's set-up or the form to start. */
function DomainFrame({
  back,
  intro,
  tip,
  notAllowed,
  error,
  shown,
  target,
  startNote,
  everyWorkspace = false,
}: {
  back: ReactNode;
  /** One line under the title. */
  intro: string;
  /** Why to do it, in the "i" beside the title. */
  tip: string;
  notAllowed?: string;
  error: string | undefined;
  shown: Shown | undefined;
  target: DomainTarget;
  startNote?: string;
  /** The Account's domain: its words say every workspace. */
  everyWorkspace?: boolean;
}) {
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {back}
      <section>
        <div className="mb-1.5 flex items-center gap-2.5">
          <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
            Send from your own domain
          </h1>
          <InfoTip about="Send from your own domain">{tip}</InfoTip>
        </div>
        <p className="max-w-[68ch] text-sm text-muted-foreground">{intro}</p>
      </section>

      {notAllowed && (
        <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {notAllowed}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {shown?.paused && <Paused reason={shown.paused.reason} />}
      {shown && !shown.domainsAvailable && !shown.domain && (
        <p className="rounded-lg border border-dashed px-5 py-6 text-sm text-muted-foreground">
          Your own domain can be set up once Livery's sending is switched on here.
        </p>
      )}
      {shown && (shown.domainsAvailable || shown.domain) && (
        <>
          {shown.domain ? (
            <DomainSetUp
              target={target}
              status={shown}
              domain={shown.domain}
              everyWorkspace={everyWorkspace}
            />
          ) : (
            <StartForm target={target} status={shown} note={startNote} />
          )}
        </>
      )}
    </div>
  );
}

/** Livery stopped sending for the whole account. */
function Paused({ reason }: { reason: "bounces" | "complaints" }) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3"
    >
      <p className="text-sm font-semibold text-destructive">
        Livery paused sending for your account
      </p>
      <p className="mt-0.5 text-sm">
        {reason === "complaints"
          ? "Too many people marked your emails as spam."
          : "Too many of your emails bounced back."}{" "}
        Your account's owners have an email saying what to do next.
      </p>
    </div>
  );
}

/** No domain yet: where emails come from now, and the one question to start. */
function StartForm({
  target,
  status,
  note,
}: {
  target: DomainTarget;
  status: Shown;
  /** Under where emails come from now. */
  note?: string;
}) {
  const id = useId();
  const [address, setAddress] = useState("");
  const [problem, setProblem] = useState<string>();
  const start = useMutation({
    mutationFn: (from: string) => target.set(from),
    onSuccess: (next) => target.store(next),
  });
  const read = readSender(address);

  function submit(event: FormEvent) {
    event.preventDefault();
    if ("problem" in read) setProblem(read.problem);
    else start.mutate(read.address);
  }

  return (
    <div className="flex flex-col gap-5 rounded-lg border bg-background p-5 shadow-xs">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">Right now, your emails come from</p>
        <p className="text-sm font-medium break-all">{status.liveryAddress}</p>
        {note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
        {status.dailyCap && (
          <p className="mt-1 text-sm text-muted-foreground">
            Up to {status.dailyCap.limit} emails a day can come from this address (
            {status.dailyCap.sentToday} sent{" "}
            <span className="whitespace-nowrap">
              today).{" "}
              <InfoTip about="The daily limit">
                From your own domain, only your plan&apos;s daily limit applies.
              </InfoTip>
            </span>
          </p>
        )}
      </div>
      <form
        onSubmit={submit}
        noValidate
        aria-label="Use your own domain"
        className="flex flex-col gap-2"
      >
        <Label htmlFor={`${id}-address`}>Send your emails from</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id={`${id}-address`}
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            placeholder="For example: yourcompany.com or hello@yourcompany.com"
            value={address}
            aria-invalid={problem !== undefined || undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(event) => {
              setAddress(event.target.value);
              setProblem(undefined);
            }}
            className="sm:max-w-sm"
          />
          <Button type="submit" disabled={start.isPending}>
            {start.isPending ? "Setting up…" : "Use this address"}
          </Button>
        </div>
        {problem && (
          <p id={`${id}-problem`} role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        {"assumed" in read && read.assumed && (
          <p className="text-sm">
            Your emails will come from <span className="font-medium">{read.address}</span>. You can
            change the part before the @ later.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Next, you'll add a few records to your domain's settings. It takes about ten minutes.
        </p>
        {start.error && (
          <p role="alert" className="text-sm text-destructive">
            {start.error.message}
          </p>
        )}
      </form>
    </div>
  );
}

/** A domain on its way, verified, or given up on: its status, then its records. */
function DomainSetUp({
  target,
  status,
  domain,
  everyWorkspace,
}: {
  target: DomainTarget;
  status: Shown;
  domain: SendingDomain;
  everyWorkspace: boolean;
}) {
  const [changing, setChanging] = useState(false);
  // Each request is numbered as it starts: only the newest one's answer is kept, so a check that
  // was on its way when Stop was pressed never brings the domain back.
  const turns = useRef(0);
  const ordered = {
    onMutate: () => ({ turn: ++turns.current }),
    onSuccess: (next: unknown, _: unknown, context: { turn: number } | undefined) => {
      if (context?.turn === turns.current) target.store(next);
    },
  };
  const check = useMutation({ mutationFn: () => target.check(), ...ordered });
  const again = useMutation({ mutationFn: () => target.set(domain.fromAddress), ...ordered });
  const stop = useMutation({ mutationFn: () => target.remove(), ...ordered });

  // While it waits, ask again every few seconds the page is in view: the change shows by itself.
  const waiting = domain.status === "pending";
  const { mutate, isPending } = check;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !isPending) mutate();
    }, RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [waiting, isPending, mutate]);

  const error = check.error ?? again.error ?? stop.error;

  return (
    <>
      <section
        aria-label={`${domain.domain} status`}
        className="flex flex-col gap-3 rounded-lg border bg-background p-5 shadow-xs"
      >
        <div className="flex items-start gap-3">
          <StatusMark status={domain.status} />
          <div role="status" className="min-w-0 flex-1">
            {domain.status === "verified" && (
              <>
                <p className="font-semibold">{domain.domain} is verified</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {everyWorkspace ? "Every workspace's emails" : "Your emails"} now come from{" "}
                  <span className="font-medium text-foreground">{domain.fromAddress}</span>
                  {everyWorkspace &&
                    ", unless a workspace verified a domain of its own. Only your plan's daily limit applies now"}
                  .
                </p>
              </>
            )}
            {domain.status === "pending" && (
              <>
                <p className="font-semibold">Waiting for {domain.domain}'s records</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  Add the records below. Livery checks every few minutes, and this page checks on
                  its own while it's open. Changes can take an hour or two to show up. Until then,
                  {everyWorkspace ? " emails come from " : " your emails come from "}
                  {status.liveryAddress}.
                </p>
              </>
            )}
            {domain.status === "failed" && (
              <>
                <p className="font-semibold">{domain.domain} couldn't be verified</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  The records weren't found within 3 days. Check each one against the list below,
                  then try again.
                </p>
              </>
            )}
          </div>
          <Menu label={`More for ${domain.domain}`} trigger={<MoreIcon />} align="end">
            {(close) => (
              <>
                <MenuItem
                  hint="Another address on the same domain needs no new records."
                  onSelect={() => {
                    close();
                    setChanging(true);
                  }}
                >
                  Change address
                </MenuItem>
                <MenuItem
                  tone="destructive"
                  hint={
                    everyWorkspace
                      ? "Workspaces' emails come from Livery's address again"
                      : "Your emails come from Livery's address again"
                  }
                  onSelect={() => {
                    close();
                    stop.mutate();
                  }}
                >
                  Stop using this domain
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
        {domain.status !== "verified" && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-11 text-sm">
            {domain.status === "pending" && (
              <Button
                variant="outline"
                size="sm"
                disabled={check.isPending}
                onClick={() => check.mutate()}
              >
                {check.isPending ? "Checking…" : "Check now"}
              </Button>
            )}
            {domain.status === "failed" && (
              <Button size="sm" disabled={again.isPending} onClick={() => again.mutate()}>
                {again.isPending ? "Starting over…" : "Try again"}
              </Button>
            )}
            {domain.checkedAt && (
              <span className="text-muted-foreground">
                Last checked {formatAgo(domain.checkedAt)}
              </span>
            )}
          </div>
        )}
        {changing && (
          <ChangeAddress
            target={target}
            current={domain.fromAddress}
            onDone={() => setChanging(false)}
          />
        )}
        {error && (
          <p role="alert" className="pl-11 text-sm text-destructive">
            {error.message}
          </p>
        )}
      </section>

      {domain.status === "verified" ? (
        <details className="group rounded-lg border bg-background shadow-xs">
          <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-lg px-4 py-3 text-sm outline-none select-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/70 [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon className="text-muted-foreground transition-transform group-open:rotate-90" />
            DNS records
            <span className="text-muted-foreground">· keep them in place</span>
          </summary>
          <div className="border-t px-4 py-4">
            <Records domain={domain} />
          </div>
        </details>
      ) : (
        <section aria-labelledby="dns-title" className="flex flex-col gap-4">
          <div>
            <div className="flex items-center gap-1.5">
              <h2 id="dns-title" className="min-w-0 font-semibold break-words">
                Add these records to {domain.domain}
              </h2>
              <InfoTip about="DNS records">
                DNS is your domain&apos;s public address book, kept where you bought the domain
                (GoDaddy, Namecheap, Cloudflare, Squarespace and the like). These records let Gmail,
                Outlook and other inboxes check that emails from {domain.domain} really come from
                you, so they land in the inbox, not in spam.
              </InfoTip>
            </div>
            <DnsExplained domain={domain.domain} />
            <a
              href={instructionsMail(domain)}
              className="relative mt-3 inline-flex min-h-8 items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-sm font-medium outline-none pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5 hover:border-foreground/20 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70"
            >
              <MailIcon className="size-3.5 shrink-0" />
              Email these instructions to whoever runs your website
            </a>
          </div>
          <Records domain={domain} />
        </section>
      )}
    </>
  );
}

function StatusMark({ status }: { status: SendingDomain["status"] }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full",
        status === "verified" && "bg-success/10 text-success",
        status === "pending" && "bg-warning/10 text-warning",
        status === "failed" && "bg-destructive/10 text-destructive",
      )}
    >
      {status === "verified" ? (
        <CheckIcon />
      ) : status === "pending" ? (
        <span className="size-2.5 animate-pulse rounded-full bg-current" />
      ) : (
        <GlobeIcon />
      )}
    </span>
  );
}

/**
 * What was typed for "Send your emails from": an address, or a domain alone, which sends from
 * `hello@` it (`assumed`) until they change it. Anything else says what to type, in the page's
 * own words.
 */
function readSender(typed: string): { address: string; assumed: boolean } | { problem: string } {
  const text = typed.trim().toLowerCase();
  if (text === "") {
    return { problem: "Type your domain, or the address your emails should come from." };
  }
  const domain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
  if (domain.test(text.replace(/^@/, ""))) {
    return { address: `hello@${text.replace(/^@/, "")}`, assumed: true };
  }
  const [name, host, ...rest] = text.split("@");
  if (rest.length === 0 && name && /^[^\s@]+$/.test(name) && host && domain.test(host)) {
    return { address: text, assumed: false };
  }
  return {
    problem:
      "That doesn't look like a domain or an email address. Try yourcompany.com or hello@yourcompany.com.",
  };
}

/** A new email, addressed to nobody yet, with the records for whoever looks after the domain. */
function instructionsMail(domain: SendingDomain): string {
  const records = domain.records.map((record, index) =>
    [
      `${String(index + 1)}. Type: ${record.type}`,
      `   Name: ${record.host}`,
      `   Value: ${record.value}`,
      ...(record.priority === null ? [] : [`   Priority: ${String(record.priority)}`]),
    ].join("\n"),
  );
  const body = [
    "Hi,",
    `Please add these records to ${domain.domain}'s DNS settings, with the same type, name and value. They let our emails be sent from ${domain.fromAddress}, and nothing else about the domain changes.`,
    ...records,
    `Names are shown without ".${domain.domain}": most DNS providers add it themselves. If yours asks for the full name, add ".${domain.domain}" to the end.`,
    "Thank you!",
  ].join("\n\n");
  const subject = `DNS records to add to ${domain.domain}`;
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** How to add the records, for someone who has never touched DNS: the steps they follow. */
function DnsExplained({ domain }: { domain: string }) {
  return (
    <div className="mt-2 flex max-w-[68ch] flex-col gap-2 text-sm text-muted-foreground">
      <p>
        Open your domain's DNS settings, add each record below with the same type, name and value,
        and save.
      </p>
      <p>
        Names are shown without “.{domain}”: most DNS providers add it for you. If yours asks for
        the full name, add “.{domain}” to the end.
      </p>
    </div>
  );
}

function Records({ domain }: { domain: SendingDomain }) {
  return (
    <ol aria-label="DNS records" className="flex flex-col gap-2">
      {domain.records.map((record, index) => (
        <RecordRow key={`${record.type}-${record.name}`} record={record} index={index + 1} />
      ))}
    </ol>
  );
}

/** One record: what it's for, then its type, name and value, each easy to copy. */
function RecordRow({ record, index }: { record: DnsRecord; index: number }) {
  const shown = RECORD_STATUS[record.status];
  return (
    <li
      aria-label={`Record ${String(index)}: ${record.type}, ${PURPOSES[record.purpose]}`}
      className="grid gap-3 rounded-lg border bg-background px-4 py-3 sm:grid-cols-[4rem_minmax(0,1fr)_minmax(0,1fr)_5rem] sm:items-start sm:gap-4"
    >
      <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start">
        <span className="rounded-md border bg-canvas px-2 py-0.5 font-mono text-xs font-medium">
          {record.type}
        </span>
        <span
          className={cn("rounded-sm px-2 py-0.5 text-xs font-medium sm:hidden", shown.className)}
        >
          {shown.label}
        </span>
      </div>
      <Field label="Name" value={record.host} copyLabel={`Copy record ${String(index)}'s name`} />
      <div className="flex min-w-0 flex-col gap-1">
        <Field
          label={record.priority === null ? "Value" : "Value (mail server)"}
          value={record.value}
          copyLabel={`Copy record ${String(index)}'s value`}
        />
        {record.priority !== null && (
          <p className="text-xs text-muted-foreground">Priority {record.priority}</p>
        )}
        <p className="text-xs text-muted-foreground">{PURPOSES[record.purpose]}</p>
      </div>
      <span
        className={cn(
          "hidden w-fit rounded-sm px-2 py-0.5 text-xs font-medium sm:block sm:justify-self-end",
          shown.className,
        )}
      >
        {shown.label}
      </span>
    </li>
  );
}

function Field({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex items-start gap-1.5">
        <code className="min-w-0 flex-1 rounded-md bg-canvas px-2 py-1 font-mono text-xs leading-5 [overflow-wrap:anywhere] whitespace-normal">
          {/* A long name wraps after a dot, dash or underscore, not in the middle of a word. */}
          {value.split(/(?<=[._-])/).map((part, index) => (
            <Fragment key={index}>
              {index > 0 && <wbr />}
              {part}
            </Fragment>
          ))}
        </code>
        <CopyButton value={value} label={copyLabel} />
      </div>
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const { state, copy } = useCopy(4_000);
  const said =
    state === "failed"
      ? "Your browser didn't let Livery copy it. Select it and copy it yourself."
      : state === "copied"
        ? "Copied"
        : undefined;
  return (
    <button
      type="button"
      aria-label={said ?? label}
      title={said ?? "Copy"}
      onClick={() => copy(value)}
      className={cn(
        "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70",
        state === "copied" && "text-success hover:text-success",
        state === "failed" && "text-destructive hover:text-destructive",
      )}
    >
      {state === "copied" ? (
        <CheckIcon />
      ) : state === "failed" ? (
        <span aria-hidden>!</span>
      ) : (
        <CopyIcon />
      )}
      {state === "failed" && (
        <span role="alert" className="sr-only">
          Your browser didn't let Livery copy it. Select it and copy it yourself.
        </span>
      )}
    </button>
  );
}

/** Another address on the domain: nothing new to add to DNS. */
function ChangeAddress({
  target,
  current,
  onDone,
}: {
  target: DomainTarget;
  current: string;
  onDone: () => void;
}) {
  const id = useId();
  const [address, setAddress] = useState(current);
  const [problem, setProblem] = useState<string>();
  const save = useMutation({
    mutationFn: (from: string) => target.set(from),
    onSuccess: (next) => {
      target.store(next);
      onDone();
    },
  });
  return (
    <form
      aria-label="Change address"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const read = readSender(address);
        if ("problem" in read) setProblem(read.problem);
        else save.mutate(read.address);
      }}
      className="ml-11 flex flex-col gap-2 rounded-md bg-canvas p-3"
    >
      <Label htmlFor={`${id}-address`}>Send your emails from</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={`${id}-address`}
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={address}
          aria-invalid={problem !== undefined || undefined}
          onChange={(event) => {
            setAddress(event.target.value);
            setProblem(undefined);
          }}
          className="sm:max-w-sm"
        />
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            Save
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {save.error && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}
    </form>
  );
}

/**
 * On Settings → Sending: where Livery's emails come from, and the way to your own domain. Shown
 * only where Livery's own sending can use one.
 */
export function SendingDomainCard({
  workspaceId,
  inCard = false,
}: {
  workspaceId: string;
  /** Inside the Livery-sends card of Settings → Sending's ways to send: a box, not a card. */
  inCard?: boolean;
}) {
  const { data } = useQuery(sendingDomainQuery(workspaceId));
  if (!data || (!data.domainsAvailable && !data.domain)) return null;
  const domain = data.domain;
  const account = data.accountDomain;
  let words: ReactNode;
  let action: string;
  if (!domain && account?.status === "verified") {
    words = (
      <>
        Emails come from <span className="font-medium text-foreground">{data.sendsFrom}</span>, your
        account's domain.
      </>
    );
    action = "Use a domain of its own";
  } else if (!domain) {
    words = (
      <>
        Emails Livery sends come from{" "}
        <span className="font-medium break-words">{data.liveryAddress}</span>. Send them from your
        own address instead.
      </>
    );
    action = "Use your own domain";
  } else if (domain.status === "verified") {
    words = (
      <>
        Emails come from <span className="font-medium text-foreground">{data.sendsFrom}</span>.
      </>
    );
    action = "Manage";
  } else if (domain.status === "pending") {
    words = <>Waiting for {domain.domain}'s DNS records.</>;
    action = "See the records";
  } else {
    words = <>{domain.domain} couldn't be verified.</>;
    action = "Try again";
  }
  return (
    <DomainCard
      paused={data.paused}
      verified={(domain ? domain.status : account?.status) === "verified"}
      words={words}
      inCard={inCard}
      link={
        <Link to="/w/$workspaceId/sending/domain" params={{ workspaceId }} className={CARD_LINK}>
          {action}
        </Link>
      }
    />
  );
}

/**
 * On Account → Sending, while Livery sends: the domain every workspace sends from (docs/adr/0078)
 * and the way to set it up.
 */
export function AccountSendingDomainCard({
  accountId,
  owner,
}: {
  accountId: string;
  /** Only Owners set it up; an Admin sees where emails come from, with no way in. */
  owner: boolean;
}) {
  const { data } = useQuery(accountSendingDomainQuery(accountId));
  if (!data || (!data.domainsAvailable && !data.domain)) return null;
  const domain = data.domain;
  let words: ReactNode;
  let tip: string | undefined;
  let action: string;
  if (!domain) {
    words = (
      <>
        Each workspace's emails come from Livery's address for it
        {data.dailyCap && `, up to ${String(data.dailyCap.limit)} a day in all`}.
      </>
    );
    tip = "Verify your domain once, and every workspace's emails come from your own address.";
    action = "Use your own domain";
  } else if (domain.status === "verified") {
    words = (
      <>
        Every workspace's emails come from{" "}
        <span className="font-medium text-foreground">{domain.fromAddress}</span>.
      </>
    );
    action = "Manage";
  } else if (domain.status === "pending") {
    words = <>Waiting for {domain.domain}'s DNS records.</>;
    action = "See the records";
  } else {
    words = <>{domain.domain} couldn't be verified.</>;
    action = "Try again";
  }
  return (
    <DomainCard
      paused={data.paused}
      verified={domain?.status === "verified"}
      words={words}
      tip={tip}
      inCard
      link={
        owner ? (
          <Link to="/a/$accountId/sending/domain" params={{ accountId }} className={CARD_LINK}>
            {action}
          </Link>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">
            {domain?.status === "verified"
              ? "Set up by an account owner"
              : "An account owner sets this up"}
          </span>
        )
      }
    />
  );
}

const CARD_LINK =
  "relative inline-flex h-8 w-fit shrink-0 items-center rounded-md border px-3 text-xs font-medium pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5 hover:border-foreground/20 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:outline-none";

function DomainCard({
  paused,
  verified,
  words,
  tip,
  inCard,
  link,
}: {
  paused: BuiltinSendingStatus["paused"];
  verified: boolean;
  /** Where emails come from now. */
  words: ReactNode;
  /** What a domain of your own does, in the "i" beside the title. */
  tip?: string;
  inCard: boolean;
  link: ReactNode;
}) {
  return (
    <section aria-labelledby="own-domain-title" className="flex flex-col gap-3">
      {paused && <Paused reason={paused.reason} />}
      <div
        className={cn(
          "flex flex-col gap-3 sm:flex-row sm:items-center",
          inCard
            ? "rounded-md border bg-canvas/60 p-3"
            : "rounded-lg border bg-background p-4 shadow-xs",
        )}
      >
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
        >
          <GlobeIcon />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <h2 id="own-domain-title" className="text-sm font-semibold">
              Your own domain
            </h2>
            {tip && <InfoTip about="Your own domain">{tip}</InfoTip>}
            {verified && (
              <span className="ml-0.5 rounded-sm bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                Verified
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{words}</p>
        </div>
        {link}
      </div>
    </section>
  );
}
