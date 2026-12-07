import type { InboxPreview, VersionCheck } from "@livery/contract";
import { EmailFrame } from "@/components/email-frame";
import { PhoneFrame } from "@/components/phone-frame";
import { useMutation, useQuery } from "@tanstack/react-query";
import { LoadFailed } from "@/components/load-failed";
import { useEffect, useState } from "react";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { SendIcon } from "@/components/icons";
import { DisclosureSummary } from "@/components/ui/disclosure";
import { Button, SEGMENT } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api, ApiError, call } from "../api.ts";
import {
  themeSampleQuery,
  previewQuery,
  queryKeys,
  templatesQuery,
  testAddressesQuery,
  themeQuery,
} from "../data.ts";
import { queries } from "../queries.tsx";
import { sessionQuery } from "../session.ts";
import { CheckList, inWords, useEmailNames } from "./check-list.tsx";
import { FIX_FIRST, readyItems, ReadyRows, type ReadyItem } from "./ready-to-send.tsx";
import { ConfirmYourEmail, readableWait } from "./confirm-email.tsx";
import { templateTitle } from "./template-title.ts";
import { usePreviewSwitchHidden, usePreviewView, type PreviewView } from "../device.ts";
import { DARK_MODE_CHECKS, InboxView } from "./inbox-preview.tsx";
import { Envelope, SenderFix, useRealSender } from "./sent-from.tsx";
import { senderNeedsFix } from "../sender.ts";
import { track } from "../telemetry.ts";

const WIDTHS = { Desktop: "100%", Mobile: "375px" } as const;
const VIEWS: readonly PreviewView[] = ["Desktop", "Mobile", "Inbox"];
const VIEW_TITLES: Record<PreviewView, string> = {
  Desktop: "The email at a computer's width",
  Mobile: "The email at a phone's width",
  Inbox: "The email in a phone's inbox, and opened in dark mode",
};

/**
 * The live preview: the API renders the Workspace's drafts with the Template's sample payload,
 * through the same compile and render code as publish and the SDK. With no `template`, the
 * operator picks one (Theme and Layout pages).
 */
export function PreviewPane({
  workspaceId,
  template,
  locale,
}: {
  workspaceId: string;
  template?: string;
  /** The recipient's locale; en-US when not given. */
  locale?: string;
}) {
  const templates = useQuery({ ...templatesQuery(workspaceId), enabled: !template });
  const [picked, setPicked] = useState<string>();
  const key = template ?? picked ?? templates.data?.templates[0]?.key;
  const [view, setView] = usePreviewView();
  const switchHidden = usePreviewSwitchHidden();

  const nothing = !template && templates.isSuccess && !key;
  return (
    <section
      aria-label="Preview"
      // Beside the form on wide screens, it stays in view while the form scrolls; in the
      // designer's canvas (its switch in the toolbar) it's just the email.
      className={cn(
        "flex min-w-0 flex-col gap-3",
        !switchHidden &&
          // The -mt/pt pair leaves room inside the scroll area for the switch's touch area.
          "self-start min-[1080px]:sticky min-[1080px]:top-[var(--sticky-top)] min-[1080px]:-mt-2.5 min-[1080px]:max-h-[calc(100dvh-var(--sticky-top)-1rem)] min-[1080px]:overflow-y-auto min-[1080px]:pt-2.5",
      )}
    >
      <div className={cn("flex items-center gap-2", switchHidden && "hidden")}>
        <h2 className="mr-auto text-sm font-medium">Preview</h2>
        {!template && !nothing && (
          <Select
            aria-label="Preview email"
            className="w-48 min-w-0 shrink"
            value={key ?? ""}
            onChange={(event) => setPicked(event.target.value)}
          >
            {templates.data?.templates.map(({ key: option, name }) => (
              <option key={option} value={option}>
                {name ?? templateTitle(option)}
              </option>
            ))}
          </Select>
        )}
        {/* Desktop, Mobile and Inbox: in the designer, the same switch as its toolbar's. */}
        {!nothing && !switchHidden && <ViewSwitch view={view} onChange={setView} />}
      </div>
      {/* A Template's page sends from its header (SendTestAction); here, the Template picked. */}
      {key && !template && (
        <SendTest
          // Another Template or locale is another email: forget the last send's outcome.
          key={`${key}/${locale ?? ""}`}
          workspaceId={workspaceId}
          template={key}
          locale={locale}
        />
      )}
      {key ? (
        <Rendered
          workspaceId={workspaceId}
          template={key}
          locale={locale}
          view={view}
          // Send test, above it, lists them.
          problems={Boolean(template)}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Make an email to preview it here.</p>
      )}
    </section>
  );
}

/**
 * What holds this email's publish back, in the Publish review's words, as its preview found it:
 * the errors of a draft that's shown all the same (docs/adr/0092), or of one no email can be
 * made from (`refused`: a test of it would be refused too).
 */
function useDraftProblems(workspaceId: string, template: string, locale: string | undefined) {
  const preview = useQuery(previewQuery(workspaceId, template, locale));
  const { error } = preview;
  const checks = error instanceof ApiError ? error.checks : error ? [] : preview.data?.checks;
  const mustFix: ReadyItem[] = readyItems(checks ?? [], {
    about: "emails",
    templates: [template],
    shared: false,
  }).mustFix;
  return { mustFix, refused: error instanceof ApiError && error.status === 422, preview };
}

/** Renders the email as recipients would get it from the drafts. */
export function Rendered({
  workspaceId,
  template,
  locale,
  view,
  problems = true,
}: {
  workspaceId: string;
  template: string;
  locale: string | undefined;
  view: PreviewView;
  /** False where Send test, right above it, lists what's to fix: it isn't said twice. */
  problems?: boolean;
}) {
  const { mustFix, preview } = useDraftProblems(workspaceId, template, locale);
  const nameOf = useEmailNames(workspaceId);
  // Opened onto an email rendered before the last save (the designer's Inbox view, opened right
  // after an edit): that one would show what the edit replaced, so the new one is waited for.
  const [outdated, setOutdated] = useState(
    () =>
      queries.getQueryState(previewQuery(workspaceId, template, locale).queryKey)?.isInvalidated ===
      true,
  );
  useEffect(() => {
    if (outdated && !preview.isFetching) setOutdated(false);
  }, [outdated, preview.isFetching]);
  const error = preview.error;
  // After a draft stops rendering (often mid-edit, such as an unclosed `{{`), the last email
  // that did render stays in view, faded, under what's wrong: the page doesn't jump about.
  const lastGood = error && !preview.isPlaceholderData ? preview.data : undefined;
  const problem = (
    <>
      {mustFix.length > 0
        ? problems && (
            <div
              role="group"
              aria-label={FIX_FIRST}
              className="rounded-md border border-destructive/30 bg-destructive/[0.03] p-3"
            >
              <p className="text-sm font-medium">This draft can't be published. Fix these first:</p>
              <ReadyRows
                tone="error"
                items={mustFix}
                workspaceId={workspaceId}
                nameOf={nameOf}
                className="-mx-1.5 mt-1.5"
              />
            </div>
          )
        : error && (
            <div className="rounded-md border border-destructive/30 bg-destructive/[0.03] p-3">
              <p className="text-sm font-medium">
                This draft can't be shown: {inWords(error.message)}
              </p>
            </div>
          )}
      {lastGood && (
        <p className="text-xs text-muted-foreground">
          This is how the email looked before the problem above. Fix it to see your latest changes.
        </p>
      )}
    </>
  );
  if (error && !lastGood) return problem;
  const shown = lastGood ?? preview.data;
  if (!shown || (outdated && preview.isFetching)) {
    return <p className="text-sm text-muted-foreground">Rendering…</p>;
  }
  return (
    // Busy while the email shown is being made again from newer drafts.
    <div className="flex flex-col gap-3" aria-busy={preview.isFetching}>
      {problem}
      <div
        className={cn(
          "transition-opacity",
          lastGood && "opacity-50",
          !lastGood && preview.isFetching && "opacity-80",
        )}
      >
        <EmailViews
          workspaceId={workspaceId}
          view={view}
          email={shown}
          // What's to fix is listed above the email, or by Send test: under it, the suggestions.
          checks={lastGood ? [] : shown.checks.filter((check) => check.level !== "error")}
          template={template}
        />
      </div>
    </div>
  );
}

/** Desktop, Mobile and Inbox: how a preview shows the email. */
function ViewSwitch({
  view,
  onChange,
}: {
  view: PreviewView;
  onChange: (view: PreviewView) => void;
}) {
  return (
    <div
      className="flex shrink-0 rounded-lg bg-muted p-0.5"
      role="group"
      aria-label="Show the email"
    >
      {VIEWS.map((option) => (
        <Button
          key={option}
          size="xs"
          variant={view === option ? "default" : "ghost"}
          className={SEGMENT[view === option ? "on" : "off"]}
          aria-pressed={view === option}
          title={VIEW_TITLES[option]}
          onClick={() => onChange(option)}
        >
          {option}
        </Button>
      ))}
    </div>
  );
}

/**
 * A rendered email as `view` shows it: who it's from and its subject above it at a computer's or
 * a phone's width, or a phone's inbox with the email opened in dark mode; then its checks, and
 * its plain text when it has one.
 */
function EmailViews({
  workspaceId,
  view,
  email: { subject, html, text, inbox },
  checks,
  template,
}: {
  workspaceId: string;
  view: PreviewView;
  email: { subject: string; html: string; text?: string; inbox: InboxPreview };
  checks: VersionCheck[];
  /** The one email shown, when it's a Workspace's: its checks go without naming it. */
  template?: string;
}) {
  const theme = useQuery(themeQuery(workspaceId)).data?.fields;
  const sender = useRealSender(workspaceId);
  // On Inbox, the dark-mode checks are listed under the dark-mode phone instead, and the missing
  // preview text is the Inbox's own tip.
  const listed =
    view === "Inbox"
      ? checks.filter(
          (check) => !DARK_MODE_CHECKS.includes(check.check) && check.check !== "preview_text",
        )
      : checks;
  return (
    <div className="flex flex-col gap-3">
      {view === "Inbox" ? (
        <InboxView
          inbox={inbox}
          html={html}
          checks={checks}
          template={template}
          sender={sender && (sender.name ?? sender.address)}
          senderFix={
            sender && senderNeedsFix(sender) ? (
              <SenderFix workspaceId={workspaceId} sender={sender} />
            ) : undefined
          }
          color={theme?.primaryColor.value || undefined}
        />
      ) : (
        <Envelope workspaceId={workspaceId} subject={subject} />
      )}
      {view === "Inbox" ? null : view === "Desktop" ? (
        // On the Brand's Background colour, as an inbox shows the page around the email's card.
        <div
          data-email-page
          className="overflow-x-auto rounded-lg border bg-canvas p-4 sm:px-6 sm:py-5"
          style={{ backgroundColor: theme?.backgroundColor.value || undefined }}
        >
          <EmailFrame
            title="Email preview"
            html={html}
            style={{ width: WIDTHS.Desktop }}
            className="shadow-xs"
          />
        </div>
      ) : (
        // A phone: the email at a phone's width, in a phone's outline.
        <div className="overflow-x-auto rounded-lg border bg-canvas px-3 py-5">
          <PhoneFrame>
            <EmailFrame title="Email preview" html={html} style={{ width: WIDTHS.Mobile }} />
          </PhoneFrame>
        </div>
      )}
      {listed.length > 0 && <CheckList checks={listed} alone={template} />}
      {text !== undefined && (
        <details>
          <DisclosureSummary className="text-sm">Plain text</DisclosureSummary>
          <pre className="mt-2 rounded-md bg-canvas p-3 text-xs whitespace-pre-wrap">{text}</pre>
        </details>
      )}
    </div>
  );
}

/**
 * The Brand page's one preview: a neutral sample email (the Welcome Starter) in the Brand as it's
 * drafted, with its logo, a heading, text with a link, a button and a footer, on Desktop, Mobile
 * or Inbox. Every Brand change shows here, whether or not the Workspace's emails use it yet.
 */
export function ThemePreview({ workspaceId }: { workspaceId: string }) {
  const [view, setView] = usePreviewView();
  const sample = useQuery(themeSampleQuery(workspaceId));
  return (
    <section
      aria-label="Preview"
      className="flex min-w-0 flex-col gap-3 self-start min-[1080px]:sticky min-[1080px]:top-[var(--sticky-top)] min-[1080px]:-mt-2.5 min-[1080px]:max-h-[calc(100dvh-var(--sticky-top)-1rem)] min-[1080px]:overflow-y-auto min-[1080px]:pt-2.5"
    >
      <div className="flex items-center gap-2">
        <h2 className="mr-auto text-sm font-medium">
          Preview <span className="font-normal text-muted-foreground">· a sample email</span>
        </h2>
        <ViewSwitch view={view} onChange={setView} />
      </div>
      {sample.error ? (
        <p role="alert" className="text-sm text-destructive">
          Can't show the sample: {sample.error.message}
        </p>
      ) : sample.data ? (
        <div className={cn("transition-opacity", sample.isFetching && "opacity-80")}>
          <EmailViews workspaceId={workspaceId} view={view} email={sample.data} checks={[]} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Rendering…</p>
      )}
    </section>
  );
}

/**
 * "Send test" in a Template's header, in the same place for every email (designed ones too): it
 * opens the test for this email, in this language, with the email it sends.
 */
export function SendTestAction({
  workspaceId,
  template,
  locale,
}: {
  workspaceId: string;
  template: string;
  locale: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  // The test's email on the device the preview shows; on Desktop when the preview shows the inbox.
  const [view] = usePreviewView();
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <SendIcon className="size-3.5" />
        Send test
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Send a test"
        description="This email as it is now, to you or someone in this workspace."
        className="w-[min(46rem,calc(100vw-2rem))]"
      >
        <DialogBody>
          {open && (
            <div className="flex flex-col gap-4">
              <SendTest
                key={`${template}/${locale ?? ""}`}
                workspaceId={workspaceId}
                template={template}
                locale={locale}
                onGo={() => setOpen(false)}
              />
              <Rendered
                workspaceId={workspaceId}
                template={template}
                locale={locale}
                view={view === "Inbox" ? "Desktop" : view}
                problems={false}
              />
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Done
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** The "Send a test to" choice that opens the form for an address of your own besides. */
const ANOTHER = "another";

/**
 * Sends the previewed email (same locale), from the current drafts, to your own sign-in
 * email once it's proven (docs/adr/0057, 0071), or to one of your confirmed test addresses, with
 * the subject marked as a test. An unproven sign-in email offers the link that proves it;
 * "Another address…" adds and confirms one.
 *
 * A draft a publish would refuse is sent all the same wherever an email can be made from it, with
 * what's to fix listed under the result as the Publish review says it; where none can, the button
 * says "Fix N problems first" and the same list says which (docs/adr/0092).
 */
export function SendTest({
  workspaceId,
  template,
  locale,
  onGo,
}: {
  workspaceId: string;
  template: string;
  locale: string | undefined;
  /** Called as a problem opens its block: closes the dialog Send test is in. */
  onGo?: () => void;
}) {
  const draft = useDraftProblems(workspaceId, template, locale);
  const nameOf = useEmailNames(workspaceId);
  // While an address waits for its confirmation, look again now and then, and on coming back to
  // the tab: confirming happens in another tab, from the email.
  const addresses = useQuery({
    ...testAddressesQuery(workspaceId),
    refetchOnWindowFocus: true,
    // Also while this tab is in the background: the confirming happens in another one.
    refetchIntervalInBackground: true,
    refetchInterval: (query) =>
      query.state.data?.addresses.some((address) => !address.verified) ? 4000 : false,
  });
  // The sign-in link that proves your own email is opened from the email, often in another tab:
  // once it's sent, look again now and then, and on coming back to this tab.
  const [linkSent, setLinkSent] = useState(false);
  const session = useQuery({
    ...sessionQuery,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: true,
    refetchInterval: (query) =>
      linkSent && query.state.data?.user.emailVerified === false ? 3000 : false,
  });
  const own = session.data?.user.email.toLowerCase();
  const ownProven = session.data?.user.emailVerified === true;
  // The other people of the workspace take a test with nothing more to confirm (docs/adr/0086).
  const people = addresses.data?.people ?? [];
  // Your sign-in email needs no test address; the others are listed once they're confirmed.
  const confirmed =
    addresses.data?.addresses.filter(
      (address) =>
        address.verified &&
        address.email !== own &&
        !people.some((person) => person.email === address.email),
    ) ?? [];
  const colleague = (email: string) => people.some((person) => person.email === email);
  // Coming back to this tab (from the confirmation link, often in another tab or window, on
  // another origin) looks again at once, whatever the browser did to the timers meanwhile.
  const waitingForAddress = addresses.data?.addresses.some((address) => !address.verified) ?? false;
  const waitingForLink = linkSent && !ownProven;
  const waiting = waitingForAddress || waitingForLink;
  const { refetch } = addresses;
  const { refetch: refetchSession } = session;
  useEffect(() => {
    if (!waiting) return undefined;
    const again = () => {
      if (document.visibilityState !== "visible") return;
      if (waitingForAddress) void refetch();
      if (waitingForLink) void refetchSession();
    };
    window.addEventListener("focus", again);
    window.addEventListener("pageshow", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      window.removeEventListener("pageshow", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [waiting, waitingForAddress, waitingForLink, refetch, refetchSession]);
  const [picked, setPicked] = useState<string>();
  // The address added here: once it's confirmed, the test goes to it.
  const [added, setAdded] = useState<string>();
  const addedConfirmed = added !== undefined && confirmed.some((a) => a.email === added);
  useEffect(() => {
    if (addedConfirmed) {
      setPicked(added);
      setAdded(undefined);
    }
  }, [added, addedConfirmed]);
  const to = picked ?? own;
  const send = useMutation({
    mutationFn: async (recipient: string) => {
      const post = () =>
        call(
          api(workspaceId).v1["test-sends"].$post({
            json: { template, to: recipient, ...(locale ? { locale } : {}) },
          }),
        );
      if (recipient === own || colleague(recipient)) return post();
      // The address was just confirmed in another tab: read where it stands now, and give a
      // confirmation that's still landing a moment, once, before saying it isn't confirmed.
      await queries.fetchQuery({ ...testAddressesQuery(workspaceId), staleTime: 0 });
      try {
        return await post();
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "address_not_verified") throw error;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await queries.fetchQuery({ ...testAddressesQuery(workspaceId), staleTime: 0 });
        return post();
      }
    },
    onSuccess: () => track("test sent"),
    // A test, sent or failed, is a row of Sent.
    onSettled: () => queries.invalidateQueries({ queryKey: queryKeys.sent(workspaceId) }),
  });
  const another = to === ANOTHER;
  // A test the API just refused says what's wrong itself; else, what the preview found.
  const refusedNow =
    send.error instanceof ApiError && send.error.checks.length > 0 ? send.error : undefined;
  const mustFix = refusedNow
    ? readyItems(refusedNow.checks, { about: "emails", templates: [template], shared: false })
        .mustFix
    : draft.mustFix;
  // No email can be made from the draft: the test would be refused, so it isn't offered.
  const blocked = draft.refused || refusedNow !== undefined;
  // Your own sign-in email takes a test once an emailed sign-in link proved it (docs/adr/0071).
  const unproven = to === own && !ownProven;

  if (addresses.error || session.error) {
    // Who a test can go to isn't known: say so, never an empty dialog.
    const failed = addresses.error ? addresses : session;
    return (
      <LoadFailed
        what="where tests can go"
        error={failed.error}
        onRetry={() => void failed.refetch()}
      />
    );
  }
  if (!addresses.data || !own || !to) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Loading…
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="flex max-w-full min-w-0 items-center gap-2">
        <Select
          aria-label="Send a test to"
          className="w-auto min-w-0 flex-1 sm:min-w-64"
          value={to}
          onChange={(event) => {
            setPicked(event.target.value);
            // What the last test said was about another address: it goes with it.
            send.reset();
          }}
        >
          <option value={own}>{own} (you)</option>
          {people.length > 0 && (
            <optgroup label="People in this workspace">
              {people.map(({ email, name }) => (
                <option key={email} value={email}>
                  {name ? `${name} (${email})` : email}
                </option>
              ))}
            </optgroup>
          )}
          {confirmed.length > 0 && (
            <optgroup label="Your other addresses">
              {confirmed.map(({ addressId, email }) => (
                <option key={addressId} value={email}>
                  {email}
                </option>
              ))}
            </optgroup>
          )}
          <option value={ANOTHER}>Another address…</option>
        </Select>
        <InfoTip about="tests">
          A test is this email as it is now, with your Brand and text. It comes from Livery, not
          your own address, and its subject starts with [Test]. You can send up to {TESTS_PER_HOUR}{" "}
          an hour.
        </InfoTip>
      </span>
      {!another && !unproven && (
        <Button
          size="sm"
          // The dialog's main button, though it isn't at its foot: where the focus starts.
          data-autofocus
          disabled={send.isPending || blocked}
          onClick={() => send.mutate(to)}
        >
          <SendIcon className="size-3.5" />
          {send.isPending
            ? "Sending…"
            : !blocked
              ? "Send test"
              : mustFix.length > 0
                ? `Fix ${String(mustFix.length)} ${mustFix.length === 1 ? "problem" : "problems"} first`
                : "Can't send yet"}
        </Button>
      )}
      {!another && to !== own && !colleague(to) && (
        <RemoveTestAddress
          workspaceId={workspaceId}
          address={confirmed.find((address) => address.email === to)}
          onRemoved={() => setPicked(undefined)}
        />
      )}
      {unproven && (
        <ConfirmYourEmail
          why="Confirm your email to send yourself tests."
          onSent={() => setLinkSent(true)}
        />
      )}
      {another && (
        <AddTestAddress
          workspaceId={workspaceId}
          waiting={addresses.data.addresses.filter((address) => !address.verified)}
          checking={addresses.isFetching}
          onCheck={() => void refetch()}
          onAdded={setAdded}
        />
      )}
      {send.data && !another && (
        <p role="status" className="text-sm text-success">
          Sent a test to {send.data.to}
        </p>
      )}
      {send.error && !another && !refusedNow && (
        <p role="alert" className="text-sm text-destructive">
          Not sent: {readableWait(send.error.message)}
        </p>
      )}
      {mustFix.length > 0 && !another && (
        <div
          role="group"
          aria-label={blocked ? "Fix before sending a test" : FIX_FIRST}
          className={cn(
            "w-full rounded-md border p-3",
            blocked
              ? "border-destructive/30 bg-destructive/[0.03]"
              : "border-warning/30 bg-warning/[0.04]",
          )}
        >
          <p className="text-sm font-medium">
            {blocked
              ? "A test can't be sent until these are fixed:"
              : send.data
                ? "Sent as it is now. Fix these before publishing:"
                : "You can send a test as it is now. Fix these before publishing:"}
          </p>
          <ReadyRows
            tone={blocked ? "error" : "warning"}
            items={mustFix}
            workspaceId={workspaceId}
            nameOf={nameOf}
            onGo={onGo}
            className="-mx-1.5 mt-1.5"
          />
        </div>
      )}
    </div>
  );
}

/** How many tests one person may send in an hour (the API's limit, docs/adr/0021). */
const TESTS_PER_HOUR = 10;

/**
 * A test to an address besides your sign-in email: type it here and confirm it from the email
 * Livery sends to it (tests go only to addresses of your own, docs/adr/0021).
 */
function AddTestAddress({
  workspaceId,
  waiting,
  checking,
  onCheck,
  onAdded,
}: {
  workspaceId: string;
  waiting: { email: string }[];
  /** Looking at the addresses again now. */
  checking: boolean;
  /** Looks again, for a confirmation just made. */
  onCheck: () => void;
  /** The address just added, to send to once it's confirmed. */
  onAdded: (email: string) => void;
}) {
  const [email, setEmail] = useState("");
  const shown = email;
  const add = useMutation({
    mutationFn: (address: string) =>
      call(api(workspaceId).v1["test-addresses"].$post({ json: { email: address } })),
    onSuccess: async (address) => {
      onAdded(address.email);
      await queries.invalidateQueries({ queryKey: queryKeys.testAddresses(workspaceId) });
    },
  });
  return (
    <div className="flex w-full max-w-md flex-col gap-2 rounded-md border bg-canvas/60 p-3 text-sm">
      {waiting.length > 0 ? (
        <div className="flex flex-col items-start gap-1.5">
          <p role="status">
            We emailed a confirmation link to {waiting.map((address) => address.email).join(", ")}.
            Open it and press Confirm: this updates by itself within a few seconds.
          </p>
          <Button size="xs" variant="outline" disabled={checking} onClick={onCheck}>
            {checking ? "Checking…" : "I've confirmed it"}
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground">
          Another inbox of yours? We&apos;ll email it a link to confirm it. You only do this once.
        </p>
      )}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (shown.trim()) add.mutate(shown.trim());
        }}
      >
        <Input
          type="email"
          aria-label="Your email address for tests"
          className="h-8"
          value={shown}
          placeholder="For example: you@example.com"
          autoFocus
          onChange={(event) => setEmail(event.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!shown.trim() || add.isPending}>
          {waiting.some((address) => address.email === shown.trim())
            ? "Send the link again"
            : "Confirm this address"}
        </Button>
      </form>
      {add.error && (
        <p role="alert" className="text-xs text-destructive">
          {readableWait(add.error.message)}
        </p>
      )}
    </div>
  );
}

/** Takes a test address off the list, so tests stop going to it. */
function RemoveTestAddress({
  workspaceId,
  address,
  onRemoved,
}: {
  workspaceId: string;
  address: { addressId: string; email: string } | undefined;
  onRemoved: () => void;
}) {
  const remove = useMutation({
    mutationFn: (addressId: string) =>
      call(api(workspaceId).v1["test-addresses"][":addressId"].$delete({ param: { addressId } })),
    onSuccess: async () => {
      onRemoved();
      await queries.invalidateQueries({ queryKey: queryKeys.testAddresses(workspaceId) });
    },
  });
  if (!address) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={remove.isPending}
      aria-label={`Remove ${address.email}`}
      title="Tests stop going to it. You can add it again."
      onClick={() => remove.mutate(address.addressId)}
    >
      Remove
    </Button>
  );
}
