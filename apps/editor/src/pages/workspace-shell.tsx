import { useQuery } from "@tanstack/react-query";
import {
  getRouteApi,
  Link,
  Outlet,
  useBlocker,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  BellIcon,
  ChevronDownIcon,
  GearIcon,
  InboxIcon,
  MailIcon,
  PaletteIcon,
} from "@/components/icons";
import { Menu, MenuItem, MenuSwitch } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { LiveryMark } from "@/components/livery-mark";
import {
  alertsQuery,
  currentMemberQuery,
  draftsQuery,
  draftStatusQuery,
  sectionsQuery,
  publishRequestsQuery,
  detailsQuery,
  useAppSends,
  useIsManager,
  useRole,
} from "../data.ts";
import { ApiError } from "../api.ts";
import { rememberWorkspace } from "../last-workspace.ts";
import { SaveProblem, SaveStatus, SavingProvider, useAllSaved, useSaving } from "../saving.tsx";
import { sessionQuery } from "../session.ts";
import { SignOutAlert, useSignOut } from "./sign-out.tsx";
import { setDeveloperDetails, setDeveloperPerson, useDeveloperDetails } from "../developer-mode.ts";
import { setDarkMode, useDarkMode } from "../colour-mode.ts";
import { NoAccessPage } from "./dead-ends.tsx";
import { Switcher } from "./switcher.tsx";
import { lastAlertsVisit } from "./alerts-visit.ts";
import {
  themePart,
  detailsPart,
  emailPart,
  publishChanges,
  openPagePublish,
  sectionPart,
  type PublishPart,
} from "./publish-part.ts";
import { setWorkspaceDetails } from "../workspace-details.ts";
import { WorkspacePlanNotice } from "./plan-notice.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId");

/** Header (Workspace switcher, save status, Publish), navigation, and the page. */
export function WorkspaceShell() {
  const { workspaceId } = route.useParams();
  const session = useQuery(sessionQuery);
  const email = session.data?.user.email;
  // Someone who isn't in this workspace (removed, or another's link): nothing in it loads for
  // them, however often they try, so the page says so and shows the way out.
  const me = useQuery(currentMemberQuery(workspaceId));
  const noAccess =
    me.error instanceof ApiError && (me.error.status === 403 || me.error.status === 404);
  useEffect(() => {
    if (!noAccess) rememberWorkspace(workspaceId, email);
  }, [workspaceId, email, noAccess]);
  if (noAccess) return <NoAccessPage workspaceId={workspaceId} />;
  return (
    // A new Workspace starts with nothing pending.
    <SavingProvider key={workspaceId}>
      <Frame workspaceId={workspaceId} />
    </SavingProvider>
  );
}

/** The page around the Outlet, inside the Workspace's SavingProvider (signing out flushes it). */
function Frame({ workspaceId }: { workspaceId: string }) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Following a link closes the menu on narrow screens, so the page it opened is what shows.
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  useEffect(() => setMenuOpen(false), [pathname]);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useMenuKeys(menuOpen, closeMenu);
  usePageTitle();
  const leaving = useSignOut();
  const session = useQuery(sessionQuery);
  // Each person's "Show developer details", before anything below reads it.
  setDeveloperPerson(session.data?.user.email);
  // The Workspace's details, which the variable pickers offer and chips name.
  const details = useQuery(detailsQuery(workspaceId));
  setWorkspaceDetails(details.data);
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#content"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-3 focus:ring-ring/70 focus:outline-none"
      >
        Skip to content
      </a>
      <Header
        workspaceId={workspaceId}
        menuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((open) => !open)}
        signOut={leaving}
      />
      <div className="flex flex-1">
        {menuOpen && (
          // Dims the page behind the menu on narrow screens; a click on it closes the menu
          // (the menu button does the same for the keyboard).
          <div
            aria-hidden
            // Above the page; the menu (z-20, later) sits above it.
            className="fixed inset-0 top-14 z-20 bg-[var(--scrim)] lg:hidden"
            onClick={() => setMenuOpen(false)}
          />
        )}
        <Navigation
          workspaceId={workspaceId}
          open={menuOpen}
          onSignOut={() => void leaving.leave()}
        />
        <main
          id="content"
          tabIndex={-1}
          // Under the open menu on a narrow screen, the page can't be tabbed into or pressed.
          inert={menuOpen}
          className={cn(
            "min-w-0 flex-1 bg-canvas outline-none",
            // Where sticky panes (the preview, the designer's) stop: under the header.
            "[--sticky-top:4.5rem]",
          )}
        >
          <div className="px-4 py-6 lg:px-8 lg:py-8">
            <WorkspacePlanNotice workspaceId={workspaceId} />
            <SectionTabs workspaceId={workspaceId} pathname={pathname} />
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

type Leave = ReturnType<typeof useSignOut>;

/**
 * Leaving the Workspace (for another one, or a page outside it) with an edit not stored asks
 * first: inside the Workspace a failed save keeps retrying, outside it nothing would.
 */
function LeaveGuard({ workspaceId }: { workspaceId: string }) {
  const allSaved = useAllSaved();
  const { discard } = useSaving();
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) =>
      !allSaved && !next.pathname.startsWith(`/w/${workspaceId}`) && next.pathname !== "/sign-in",
    enableBeforeUnload: false,
    withResolver: true,
  });
  if (blocker.status !== "blocked") return null;
  return (
    <div
      role="alertdialog"
      aria-label="Leave with an unsaved edit?"
      className="flex flex-wrap items-center gap-3 border-t border-warning/40 bg-warning/5 px-4 py-3 text-sm lg:px-6"
    >
      <span className="flex-1">
        An edit in this workspace isn't saved yet. If you leave now, it's lost.
      </span>
      <Button size="xs" onClick={blocker.reset}>
        Stay
      </Button>
      <Button
        variant="outline"
        size="xs"
        onClick={() => {
          // Lost, as it says: never saved later, nor retried behind the next page.
          discard(() => true);
          blocker.proceed();
        }}
      >
        Leave anyway
      </Button>
    </div>
  );
}

function Header({
  workspaceId,
  menuOpen,
  onToggleMenu,
  signOut: { leave, problem, dismiss },
}: {
  workspaceId: string;
  menuOpen: boolean;
  onToggleMenu: () => void;
  signOut: Leave;
}) {
  // Polled, so a change made elsewhere (an agent's `livery push`) refreshes the drafts too.
  useQuery(draftStatusQuery(workspaceId));
  const canPublish = useIsManager(workspaceId);
  const role = useRole(workspaceId);
  const waiting = useWaitingRequests(workspaceId);

  return (
    // Solid paper with a hairline below: no frosted glass (.claude/design-sync.md).
    <header className="sticky top-0 z-30 border-b bg-canvas">
      <div className="flex h-14 items-center gap-2 px-4 sm:gap-3 lg:px-6">
        <MenuButton open={menuOpen} onToggle={onToggleMenu} />
        <Link
          to="/w/$workspaceId"
          params={{ workspaceId }}
          // The current page only on Emails itself, not on every page under the workspace.
          activeOptions={{ exact: true }}
          className="relative flex shrink-0 items-center gap-2 rounded-md font-semibold tracking-tight outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-3 focus-visible:ring-3 focus-visible:ring-ring/70"
        >
          <LiveryMark />
          {/* Hidden on a phone, but still the link's name. */}
          <span className="max-sm:sr-only">Livery</span>
        </Link>
        <span aria-hidden className="hidden h-5 w-px bg-border sm:block" />
        {/* The Workspace being edited, plain to see; the switcher moves to the Account or another. */}
        <Switcher place={{ workspaceId }} className="max-w-64 max-sm:px-1 lg:-ml-1" />
        {/* On a phone the workspace's name gives way (it truncates), never the save status. */}
        <div className="ml-auto flex min-w-0 items-center gap-2 max-sm:shrink-0 sm:gap-3">
          <SaveStatus />
          <PageState workspaceId={workspaceId} className="hidden min-w-0 md:inline-flex" />
          {canPublish && waiting > 0 && (
            // Each request is decided where it asks to publish; Emails lists them under "Waiting for you".
            <Link
              to="/w/$workspaceId"
              params={{ workspaceId }}
              hash="waiting-for-you"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-sm whitespace-nowrap text-warning hover:bg-warning/10"
            >
              <span className="rounded-sm bg-warning/10 px-1.5 text-xs leading-5 font-medium tabular-nums">
                {waiting}
              </span>
              waiting<span className="max-sm:sr-only"> for you</span>
            </Link>
          )}
        </div>
      </div>
      <SaveProblem />
      {role === "viewer" && (
        <p className="border-t bg-muted/50 px-4 py-2 text-sm text-muted-foreground lg:px-6">
          You can look at every email and send yourself tests. To change one, ask a Manager.
        </p>
      )}
      <LeaveGuard workspaceId={workspaceId} />
      <SignOutAlert problem={problem} onForce={() => void leave(true)} onDismiss={dismiss} />
    </header>
  );
}

/** How many publish requests wait for a Manager (0 while loading). */
function useWaitingRequests(workspaceId: string): number {
  const requests = useQuery(publishRequestsQuery(workspaceId));
  return requests.data?.requests.filter((request) => request.status === "pending").length ?? 0;
}

/**
 * The browser tab's title: the page's own heading, then "Livery" ("Brand · Livery"), so tabs and
 * history tell the pages apart and a screen reader announces where a link led. Read from the
 * page's `h1` rather than passed by each page: a heading that arrives with its data, or is
 * renamed, is followed.
 */
export function usePageTitle(shown = true): void {
  useEffect(() => {
    // `shown`: whether the shell has drawn its page yet (the Account's waits for its accounts).
    const main = shown ? document.getElementById("content") : null;
    if (!main) return undefined;
    let frame = 0;
    const name = () => {
      frame = 0;
      const heading = main.querySelector("h1")?.textContent.trim();
      const title = heading ? `${heading} · Livery` : "Livery";
      if (document.title !== title) document.title = title;
    };
    name();
    // At most once a frame, however much of the page changes at once.
    const watch = new MutationObserver(() => {
      frame ||= requestAnimationFrame(name);
    });
    watch.observe(main, { subtree: true, childList: true, characterData: true });
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
      document.title = "Livery";
    };
  }, [shown]);
}

/**
 * The navigation while it's open over the page on a narrow screen: Escape closes it and gives the
 * focus back to the menu button, and it closes by itself once the window is wide enough to show
 * the navigation beside the page. (The page under it is `inert` meanwhile: the shells set that.)
 */
export function useMenuKeys(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      // A dialog, menu or tip open above it takes its own Escape first.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("dialog[open], :popover-open")) return;
      close();
      document.querySelector<HTMLElement>('[aria-controls="main-navigation"]')?.focus();
    };
    const wide = window.matchMedia("(min-width: 64rem)");
    const onWide = () => {
      if (wide.matches) close();
    };
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
    };
  }, [open, close]);
}

/** Opens the navigation on narrow screens, where it doesn't fit beside the page. */
export function MenuButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="lg:hidden"
      aria-expanded={open}
      aria-controls="main-navigation"
      onClick={onToggle}
    >
      {open ? "Close menu" : "Menu"}
    </Button>
  );
}

/**
 * What publishes from the page that's open (docs/adr/0053): the email on an email's page, the
 * Brand on Brand (and its Layout code), the details on Settings › Details. Nothing elsewhere.
 */
function usePagePart(workspaceId: string): PublishPart | undefined {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const drafts = useQuery(draftsQuery(workspaceId));
  const onSection = /\/sections\/[^/]+\/?$/.test(pathname);
  const sections = useQuery({ ...sectionsQuery(workspaceId), enabled: onSection });
  const template = /\/templates\/([^/]+)\/?$/.exec(pathname)?.[1];
  if (template !== undefined) {
    // The router's pathname may hold a lone "%" (a mistyped link): decoding it would throw.
    let key = template;
    try {
      key = decodeURIComponent(template);
    } catch {
      // Not encoded: the key as it is, which no email has.
    }
    return emailPart(key, key);
  }
  const page = pageOf(pathname);
  if (page === "theme" || page === "layout") return themePart(drafts.data);
  if (page === "details") return detailsPart();
  const sectionId = /\/sections\/([^/]+)\/?$/.exec(pathname)?.[1];
  const section = sections.data?.sections.find((one) => one.id === sectionId);
  if (section) return sectionPart(section);
  return undefined;
}

/** What the header says while nothing on the page waits: never a bare "Live" beside Brand. */
function liveWords(pathname: string): string {
  const page = pageOf(pathname);
  if (page === "theme" || page === "layout") return "Brand is live";
  if (page === "details") return "Your fields are live";
  if (page === "sections") return "Section is live";
  return "Live";
}

/**
 * Whether the open page's changes are live, counted as its Publish counts them: "2 changes not
 * live yet", or "Live". The header says nothing about other pages' changes.
 */
function PageState({ workspaceId, className }: { workspaceId: string; className?: string }) {
  const part = usePagePart(workspaceId);
  const drafts = useQuery(draftsQuery(workspaceId));
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (!part || !drafts.data) return null;
  const count = publishChanges(drafts.data, part);
  const dot = (
    <span
      aria-hidden
      className={cn("size-1.5 shrink-0 rounded-full", count > 0 ? "bg-warning" : "bg-success")}
    />
  );
  if (count === 0) {
    return (
      <span
        aria-live="polite"
        className={cn("items-center gap-1.5 text-sm whitespace-nowrap", className)}
      >
        {dot}
        <span className="text-muted-foreground">{liveWords(pathname)}</span>
      </span>
    );
  }
  // An email nothing of which is live has no changes to count: it isn't published yet.
  const [email] = part.selection.sections?.length ? [] : part.selection.templates;
  const unpublished =
    part.selection.templates.length === 1 &&
    email !== undefined &&
    drafts.data.changes.added.includes(`templates/${email}`);
  // What Publish takes, counted as it counts them; a click opens it.
  return (
    <span aria-live="polite" className={cn("items-center", className)}>
      <button
        type="button"
        onClick={openPagePublish}
        title={unpublished ? "Look it over and publish it" : "See the changes and publish them"}
        className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-sm whitespace-nowrap text-foreground underline-offset-4 outline-none hover:bg-muted hover:underline focus-visible:ring-3 focus-visible:ring-ring/70"
      >
        {dot}
        {unpublished
          ? "Not published yet"
          : `${String(count)} ${count === 1 ? "change" : "changes"} not live yet`}
      </button>
    </span>
  );
}

type Target =
  | "/w/$workspaceId"
  | "/w/$workspaceId/theme"
  | "/w/$workspaceId/layout"
  | "/w/$workspaceId/versions"
  | "/w/$workspaceId/publish-requests"
  | "/w/$workspaceId/alerts"
  | "/w/$workspaceId/members"
  | "/w/$workspaceId/keys"
  | "/w/$workspaceId/audit"
  | "/w/$workspaceId/assistants"
  | "/w/$workspaceId/settings"
  | "/w/$workspaceId/details"
  | "/w/$workspaceId/sent"
  | "/w/$workspaceId/sending";

interface Tab {
  to: Target;
  label: string;
  /** Shown only to Managers: the API refuses Editors. */
  adminOnly?: boolean;
  /** Shown only with "Show developer details" on (Keys also when an app sends the emails). */
  developerOnly?: boolean;
  /** What the page is for, as its tooltip. */
  hint?: string;
}

/**
 * Under Settings › Developer: the Workspace's record of publishing, what developers connect, and
 * Advanced. Each is its own page, at its own address.
 */
const DEVELOPER_TABS: Tab[] = [
  { to: "/w/$workspaceId/versions", label: "Versions", hint: "Every publish, and going back" },
  { to: "/w/$workspaceId/publish-requests", label: "Publish requests" },
  {
    to: "/w/$workspaceId/alerts",
    label: "Alerts",
    hint: "Problems your app reported while sending",
  },
  { to: "/w/$workspaceId/audit", label: "Audit log", adminOnly: true },
  {
    to: "/w/$workspaceId/assistants",
    label: "Connected assistants",
    hint: "AI assistants, such as Claude, that edit emails for you",
  },
  { to: "/w/$workspaceId/settings", label: "Advanced", hint: "The time zone" },
];

/** Settings: five tabs, the last of them the developers'. */
const SETTINGS_TABS: Tab[] = [
  {
    to: "/w/$workspaceId/details",
    label: "Fields",
    hint: "Your name, address, phone and the like, which emails can show",
  },
  { to: "/w/$workspaceId/members", label: "People", hint: "Who works here, and inviting more" },
  {
    to: "/w/$workspaceId/sending",
    label: "Sending",
    adminOnly: true,
    hint: "How your emails go out: Livery, or your own email provider",
  },
  {
    to: "/w/$workspaceId/keys",
    label: "Keys",
    developerOnly: true,
    hint: "Keys your app and your developers' tools use to reach your emails",
  },
  {
    to: "/w/$workspaceId/versions",
    label: "Developer",
    developerOnly: true,
    hint: "Versions, publish requests, alerts, the audit log, assistants and Advanced",
  },
];

/** What operators call the Theme page (GLOSSARY.md: Brand). */
export const LOOK_AND_FEEL = "Brand";

/** The part of a Workspace page's path after the Workspace: "theme", "templates", "" (home). */
function pageOf(pathname: string): string {
  return pathname.split("/")[3] ?? "";
}

function inTabs(tabs: Tab[], pathname: string): boolean {
  return tabs.some((tab) => tab.to.endsWith(`/${pageOf(pathname)}`));
}

/** Whether the page is one of Settings' (Developer's included). */
function inSettings(pathname: string): boolean {
  return inTabs(SETTINGS_TABS, pathname) || inTabs(DEVELOPER_TABS, pathname);
}

/** A count beside a link, when something waits there. */
function Count({ value, label }: { value: number; label: string }) {
  if (value <= 0) return null;
  return (
    <span
      title={`${String(value)} ${label}`}
      className="min-w-5 rounded-sm bg-warning/10 px-1.5 text-center text-xs leading-5 font-medium text-warning tabular-nums"
    >
      {value}
      <span className="sr-only"> {label}</span>
    </span>
  );
}

/** One page in the side navigation, with its icon, and a count when something waits there. */
function NavLink({
  to,
  workspaceId,
  icon,
  children,
  active,
  count,
  nested = false,
}: {
  to: Target;
  workspaceId: string;
  icon: ReactNode;
  children: string;
  active: boolean;
  count?: ReactNode;
  /** A page under the one before it: indented. */
  nested?: boolean;
}) {
  return (
    <li>
      <Link
        to={to}
        params={{ workspaceId }}
        // `active` alone says which page is current: the router's own match would call Emails
        // current on every page under the workspace.
        activeOptions={{ exact: true }}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm pointer-coarse:py-3 text-foreground/75 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70",
          nested && "ml-5 py-1.5 text-[0.8125rem]",
          active &&
            "bg-background font-medium text-foreground shadow-sm ring-1 ring-border hover:bg-background",
        )}
      >
        <span className={cn("text-muted-foreground", active && "text-primary")}>{icon}</span>
        <span className="flex-1">{children}</span>
        {count}
      </Link>
    </li>
  );
}

/**
 * The tabs over the Settings pages, and under Developer its own row. Each tab is its own page, at
 * its own address.
 */
function SectionTabs({ workspaceId, pathname }: { workspaceId: string; pathname: string }) {
  const isManager = useIsManager(workspaceId);
  const waiting = useWaitingRequests(workspaceId);
  const newAlerts = useNewAlerts(workspaceId);
  const developerDetails = useDeveloperDetails();
  const appSends = useAppSends(workspaceId);
  const row = useRef<HTMLUListElement>(null);
  useEffect(() => {
    // On a phone the row of tabs scrolls sideways: the current one is brought into sight.
    const tabs = row.current;
    if (!tabs || tabs.scrollWidth <= tabs.offsetWidth) return;
    tabs
      .querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname, developerDetails]);
  if (!inSettings(pathname)) return null;
  const page = pageOf(pathname);
  const developer = inTabs(DEVELOPER_TABS, pathname);
  // A developer page opened by its address keeps its tab, so the row says where it is.
  const listed = (tab: Tab) =>
    !tab.developerOnly ||
    developerDetails ||
    (tab.label === "Keys" ? appSends || page === "keys" : developer);
  const shown = (tabs: Tab[]) => tabs.filter((tab) => (!tab.adminOnly || isManager) && listed(tab));
  const counts: Partial<Record<Target, ReactNode>> = {
    "/w/$workspaceId/publish-requests": <Count value={waiting} label="waiting" />,
    "/w/$workspaceId/alerts": <Count value={newAlerts} label="new" />,
  };
  return (
    <div className="-mt-1 mb-7 flex flex-col gap-3">
      <nav aria-label="Settings" className="border-b">
        <ul ref={row} className="-mb-px flex items-end gap-1 overflow-x-auto">
          {shown(SETTINGS_TABS).map((tab) => {
            const active = tab.label === "Developer" ? developer : tab.to.endsWith(`/${page}`);
            return (
              <li key={tab.label} className="flex shrink-0 items-end">
                <Link
                  to={tab.to}
                  params={{ workspaceId }}
                  aria-current={active ? "page" : undefined}
                  title={tab.hint}
                  className={cn(
                    "flex items-center gap-1.5 border-b-2 border-transparent px-3 pt-1 pb-2.5 text-sm whitespace-nowrap pointer-coarse:py-3 text-muted-foreground outline-none forced-colors:outline-offset-[-2px] hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:ring-inset",
                    active && "border-primary font-medium text-foreground",
                  )}
                >
                  {tab.label}
                  {tab.label === "Developer" && <Count value={newAlerts} label="new alerts" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {developer && (
        <nav aria-label="Developer">
          <ul className="flex flex-wrap gap-1">
            {shown(DEVELOPER_TABS).map((tab) => {
              const active = tab.to.endsWith(`/${page}`);
              return (
                <li key={tab.to} className="shrink-0">
                  <Link
                    to={tab.to}
                    params={{ workspaceId }}
                    aria-current={active ? "page" : undefined}
                    title={tab.hint}
                    className={cn(
                      "flex h-7 items-center gap-1.5 rounded-md px-3 text-[0.8125rem] whitespace-nowrap pointer-coarse:h-11 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:ring-inset",
                      active && "bg-muted font-medium text-foreground",
                    )}
                  >
                    {tab.label}
                    {counts[tab.to]}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
}

function Navigation({
  workspaceId,
  open,
  onSignOut,
}: {
  workspaceId: string;
  open: boolean;
  onSignOut: () => void;
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const page = pageOf(pathname);
  const navigate = useNavigate();
  const appSends = useAppSends(workspaceId);
  // "Show developer details" switched off on a page that then leaves the navigation: on to the
  // nearest page that stays (Keys stays while an app sends the emails).
  const leaveDeveloperPage = () => {
    if (page === "layout") {
      void navigate({ to: "/w/$workspaceId/theme", params: { workspaceId } });
      return true;
    }
    if (inTabs(DEVELOPER_TABS, pathname) || (page === "keys" && !appSends)) {
      void navigate({ to: "/w/$workspaceId/details", params: { workspaceId } });
      return true;
    }
    return false;
  };
  return (
    <nav
      id="main-navigation"
      aria-label="Main"
      className={cn(
        "w-60 shrink-0 flex-col overflow-y-auto border-r bg-canvas px-3 py-4",
        // Beside the page on wide screens; on narrow ones, a panel the menu button opens.
        // Under the header, which is 3.5rem tall plus its 1px bottom border.
        "lg:sticky lg:top-[calc(3.5rem+1px)] lg:flex lg:h-[calc(100vh-3.5rem-1px)]",
        open ? "fixed top-14 bottom-0 left-0 z-20 flex shadow-lg" : "hidden",
      )}
    >
      <ul className="flex flex-col gap-0.5">
        <NavLink
          to="/w/$workspaceId"
          workspaceId={workspaceId}
          icon={<MailIcon />}
          active={page === "" || page === "templates"}
        >
          Emails
        </NavLink>
        <NavLink
          to="/w/$workspaceId/theme"
          workspaceId={workspaceId}
          icon={<PaletteIcon />}
          active={page === "theme"}
        >
          {LOOK_AND_FEEL}
        </NavLink>
        <NavLink
          to="/w/$workspaceId/sent"
          workspaceId={workspaceId}
          icon={<InboxIcon />}
          active={page === "sent"}
        >
          Sent
        </NavLink>
      </ul>
      <div className="mt-auto flex flex-col gap-0.5 border-t pt-3">
        <ul>
          <NavLink
            to="/w/$workspaceId/details"
            workspaceId={workspaceId}
            icon={<GearIcon />}
            active={inSettings(pathname)}
          >
            Settings
          </NavLink>
        </ul>
        <YouMenu
          onNotifications={() =>
            void navigate({ to: "/w/$workspaceId/notifications", params: { workspaceId } })
          }
          onSignOut={onSignOut}
          onDeveloperOff={leaveDeveloperPage}
        />
      </div>
    </nav>
  );
}

/**
 * "You", at the foot of the navigation: who's signed in, your notifications and "Show developer
 * details", and Sign out. The Account area has the same.
 */
export function YouMenu({
  onNotifications,
  onSignOut,
  onDeveloperOff,
}: {
  onNotifications: () => void;
  onSignOut: () => void;
  /**
   * "Show developer details" was switched off: leaves a page only developers are shown, and
   * says whether it did.
   */
  onDeveloperOff?: () => boolean;
}) {
  const session = useQuery(sessionQuery);
  const email = session.data?.user.email;
  const developerDetails = useDeveloperDetails();
  const darkMode = useDarkMode();
  return (
    <div
      role="group"
      aria-label="You"
      className="mt-2 flex flex-col gap-2 rounded-md px-2.5 py-2 hover:bg-muted/50"
    >
      <div className="flex items-center gap-2">
        <Menu
          // The name includes what the button shows (the address), as its label must.
          label={email ? `You: ${email}` : "You"}
          align="start"
          trigger={
            <>
              <span className="min-w-0 truncate" title={email}>
                {email}
              </span>
              <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
            </>
          }
          triggerClassName="h-7 w-auto min-w-0 flex-1 justify-start gap-1 px-1.5 text-xs"
        >
          {(close) => (
            <div className="flex w-64 flex-col gap-2 p-2">
              <p className="truncate text-xs text-muted-foreground" title={email}>
                Signed in as {email}
              </p>
              <div className="-mx-1 border-y py-1">
                <MenuItem
                  icon={<BellIcon />}
                  hint="Which emails Livery sends you"
                  onSelect={() => {
                    close();
                    onNotifications();
                  }}
                >
                  Notifications
                </MenuItem>
              </div>
              {/* Menu items, so the arrow keys reach them. */}
              <div className="-mx-1">
                <MenuSwitch
                  checked={darkMode}
                  hint={darkMode ? "Turn off for light colours" : "Turn on for dark colours"}
                  onChange={setDarkMode}
                >
                  Dark mode
                </MenuSwitch>
                <MenuSwitch
                  checked={developerDetails}
                  hint="For your developers: what their code calls each email, and more Settings tabs"
                  onChange={(on) => {
                    setDeveloperDetails(on);
                    // The menu closes only when the page under it changes.
                    if (!on && onDeveloperOff?.()) close();
                  }}
                >
                  Show developer details
                </MenuSwitch>
              </div>
            </div>
          )}
        </Menu>
        <Button variant="ghost" size="xs" onClick={onSignOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

/** What the Alerts page shows that's new since this browser last opened it: alerts an SDK reported. */
function useNewAlerts(workspaceId: string): number {
  const alerts = useQuery({ ...alertsQuery(workspaceId, ""), refetchInterval: 60_000 });
  const since = lastAlertsVisit(workspaceId);
  return alerts.data?.alerts.filter((alert) => alert.lastSeenAt > since).length ?? 0;
}
