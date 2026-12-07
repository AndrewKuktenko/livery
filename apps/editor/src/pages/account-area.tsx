import {
  type AccountInvitation,
  type AccountPerson,
  type AccountRole,
  type AccountWorkspace,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  getRouteApi,
  Link,
  Navigate,
  Outlet,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  DetailIcon,
  GaugeIcon,
  GearIcon,
  HistoryIcon,
  KeyIcon,
  MailIcon,
  MoreIcon,
  PaletteIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  UsersIcon,
  WorkspacesIcon,
} from "@/components/icons";
import { LiveryMark } from "@/components/livery-mark";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/popover";
import { Toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import {
  accountInvitationsQuery,
  accountPeopleQuery,
  accountSendingQuery,
  accountsQuery,
  accountWorkspacesQuery,
  queryKeys,
  workspacesQuery,
} from "../data.ts";
import { formatDay, formatMoment } from "../dates.ts";
import { queries } from "../queries.tsx";
import { ACCOUNT_ROLE_NAMES, ROLE_NAMES } from "../roles.ts";
import { setDeveloperPerson, useDeveloperDetails } from "../developer-mode.ts";
import { sessionQuery } from "../session.ts";
import { LoadFailed } from "@/components/load-failed";
import { SignOutAlert, useSignOut } from "./sign-out.tsx";
import { PlanNoticeBar } from "./plan-notice.tsx";
import { InviteForm } from "./invite-form.tsx";
import { Switcher } from "./switcher.tsx";
import { MenuButton, useMenuKeys, usePageTitle, YouMenu } from "./workspace-shell.tsx";

const shellRoute = getRouteApi("/_signedIn/a/$accountId");
const workspacesRoute = getRouteApi("/_signedIn/a/$accountId/");

/** How long a change's confirmation stays. */
const NOTICE_MS = 8000;

/** The top bar's right end, where a page puts how its saving goes ("Saved"). */
const HeaderSlot = createContext<HTMLElement | null>(null);

/** Puts `children` in the Account area's top bar, at its right end. */
export function InHeader({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderSlot);
  return slot ? createPortal(children, slot) : null;
}

/**
 * The Account area (docs/adr/0048): every Workspace of an Account, everyone in it and every key
 * (docs/adr/0055), for its Owners and Admins. Anyone else is sent home; the API would refuse them
 * anyway. Its frame is a Workspace's: the switcher in the header, the pages down the side (a
 * Menu drawer on a phone) and "You" at their foot.
 */
export function AccountShell() {
  const { accountId } = shellRoute.useParams();
  const accounts = useQuery(accountsQuery);
  const session = useQuery(sessionQuery);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  // Following a link closes the menu on narrow screens, so the page it opened is what shows.
  useEffect(() => setMenuOpen(false), [pathname]);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useMenuKeys(menuOpen, closeMenu);
  usePageTitle(accounts.data?.accounts.some((account) => account.accountId === accountId) ?? false);
  // Each person's "Show developer details", as in a Workspace, before anything reads it.
  setDeveloperPerson(session.data?.user.email);
  const developer = useDeveloperDetails();
  const { leave, problem, dismiss } = useSignOut();
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  // Keys are developers' (#80): with the switch off, there only while the app sends.
  const sending = useQuery({ ...accountSendingQuery(accountId), retry: false });
  if (accounts.isPending) return null;
  if (accounts.error) {
    return (
      <LoadFailed
        what="your account"
        error={accounts.error}
        onRetry={() => void accounts.refetch()}
        className="p-6"
      />
    );
  }
  const account = accounts.data.accounts.find((a) => a.accountId === accountId);
  if (!account) return <Navigate to="/" replace />;
  const owner = account.role === "owner";
  const page = /^\/a\/[^/]+\/?([^/]*)/.exec(pathname)?.[1] ?? "";

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#content"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-3 focus:ring-ring/70 focus:outline-none"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b bg-canvas">
        <div className="flex h-14 items-center gap-2 px-4 sm:gap-3 lg:px-6">
          <MenuButton open={menuOpen} onToggle={() => setMenuOpen((open) => !open)} />
          <Link
            to="/a/$accountId"
            params={{ accountId }}
            activeOptions={{ exact: true }}
            className="relative flex shrink-0 items-center gap-2 rounded-md font-semibold tracking-tight outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-3 focus-visible:ring-3 focus-visible:ring-ring/70"
          >
            <LiveryMark />
            <span className="max-sm:sr-only">Livery</span>
          </Link>
          <span aria-hidden className="hidden h-5 w-px bg-border sm:block" />
          <Switcher place={{ accountId }} className="hidden max-w-64 sm:inline-flex lg:-ml-1" />
          <div ref={setHeaderSlot} className="ml-auto flex items-center gap-3" />
        </div>
        <SignOutAlert problem={problem} onForce={() => void leave(true)} onDismiss={dismiss} />
      </header>
      <div className="flex flex-1">
        {menuOpen && (
          // Dims the page behind the menu on narrow screens; a click on it closes the menu.
          <div
            aria-hidden
            className="fixed inset-0 top-14 z-20 bg-[var(--scrim)] lg:hidden"
            onClick={() => setMenuOpen(false)}
          />
        )}
        <nav
          id="main-navigation"
          aria-label="Account"
          className={cn(
            "w-60 shrink-0 flex-col overflow-y-auto border-r bg-canvas px-3 py-4",
            // Beside the page on wide screens; on narrow ones, a panel the menu button opens.
            // Under the header, which is 3.5rem tall plus its 1px bottom border.
            "lg:sticky lg:top-[calc(3.5rem+1px)] lg:flex lg:h-[calc(100vh-3.5rem-1px)]",
            menuOpen ? "fixed top-14 bottom-0 left-0 z-20 flex shadow-lg" : "hidden",
          )}
        >
          {/* On a phone the header has no room for the switcher. */}
          {menuOpen && <Switcher place={{ accountId }} className="mb-4 w-full sm:hidden" />}
          <p
            className={cn(
              "px-2.5 pb-2 text-xs font-medium text-muted-foreground",
              // In the phone drawer the switcher above already names it.
              menuOpen && "max-sm:hidden",
            )}
          >
            {account.name}
          </p>
          <ul className="flex flex-col gap-0.5">
            <AreaLink
              to="/a/$accountId"
              accountId={accountId}
              icon={<WorkspacesIcon />}
              active={page === ""}
            >
              Workspaces
            </AreaLink>
            <AreaLink
              to="/a/$accountId/emails"
              accountId={accountId}
              icon={<MailIcon />}
              active={page === "emails" || page === "templates"}
            >
              Common emails
            </AreaLink>
            <AreaLink
              to="/a/$accountId/fields"
              accountId={accountId}
              icon={<DetailIcon />}
              active={page === "fields"}
            >
              Fields
            </AreaLink>
            <AreaLink
              to="/a/$accountId/brand"
              accountId={accountId}
              icon={<PaletteIcon />}
              active={page === "brand"}
            >
              Brand
            </AreaLink>
            <AreaLink
              to="/a/$accountId/people"
              accountId={accountId}
              icon={<UsersIcon />}
              active={page === "people"}
            >
              People
            </AreaLink>
            {(developer || sending.data?.method === "app" || page === "keys") && (
              <AreaLink
                to="/a/$accountId/keys"
                accountId={accountId}
                icon={<KeyIcon />}
                active={page === "keys"}
              >
                Keys
              </AreaLink>
            )}
            <AreaLink
              to="/a/$accountId/sending"
              accountId={accountId}
              icon={<SendIcon />}
              active={page === "sending"}
            >
              Sending
            </AreaLink>
            {/* The plan is the Owners' (docs/adr/0075). */}
            {owner && (
              <AreaLink
                to="/a/$accountId/plan"
                accountId={accountId}
                icon={<GaugeIcon />}
                active={page === "plan"}
              >
                Plan
              </AreaLink>
            )}
            {/* What was done to the Account (docs/adr/0073), in a sentence each. */}
            <AreaLink
              to="/a/$accountId/activity"
              accountId={accountId}
              icon={<HistoryIcon />}
              active={page === "activity"}
            >
              Activity
            </AreaLink>
          </ul>
          <div className="mt-auto flex flex-col gap-0.5 border-t pt-3">
            {owner && (
              <ul>
                <AreaLink
                  to="/a/$accountId/settings"
                  accountId={accountId}
                  icon={<GearIcon />}
                  active={page === "settings"}
                >
                  Settings
                </AreaLink>
              </ul>
            )}
            <YouMenu
              onNotifications={() => void navigate({ to: "/notifications" })}
              onSignOut={() => void leave()}
              // Keys leave the navigation with developer details: on to Workspaces.
              onDeveloperOff={() => {
                const leaves = page === "keys" && sending.data?.method !== "app";
                if (leaves) void navigate({ to: "/a/$accountId", params: { accountId } });
                return leaves;
              }}
            />
          </div>
        </nav>
        <main
          id="content"
          tabIndex={-1}
          // Under the open menu on a narrow screen, the page can't be tabbed into or pressed.
          inert={menuOpen}
          className="min-w-0 flex-1 bg-canvas px-4 py-6 outline-none lg:px-8 lg:py-8"
        >
          {owner && page !== "plan" && <PlanNoticeBar accountId={accountId} />}
          {(page === "plan" || page === "settings") && !owner ? (
            <p className="text-sm text-muted-foreground">
              Only the account's owners see this page.
            </p>
          ) : (
            <HeaderSlot.Provider value={headerSlot}>
              <Outlet />
            </HeaderSlot.Provider>
          )}
        </main>
      </div>
    </div>
  );
}

function AreaLink({
  to,
  accountId,
  icon,
  active,
  children,
}: {
  to:
    | "/a/$accountId"
    | "/a/$accountId/emails"
    | "/a/$accountId/fields"
    | "/a/$accountId/brand"
    | "/a/$accountId/people"
    | "/a/$accountId/keys"
    | "/a/$accountId/sending"
    | "/a/$accountId/plan"
    | "/a/$accountId/activity"
    | "/a/$accountId/settings";
  accountId: string;
  icon: ReactNode;
  active: boolean;
  children: string;
}) {
  return (
    <li>
      <Link
        to={to}
        params={{ accountId }}
        // `active` alone says which page is current (see the workspace's NavLink).
        activeOptions={{ exact: true }}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm pointer-coarse:py-3 whitespace-nowrap text-foreground/75 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70",
          active &&
            "bg-background font-medium text-foreground shadow-sm ring-1 ring-border hover:bg-background",
        )}
      >
        <span className={cn("text-muted-foreground", active && "text-primary")}>{icon}</span>
        {children}
      </Link>
    </li>
  );
}

export function useAccountName(accountId: string): string {
  const accounts = useQuery(accountsQuery);
  return accounts.data?.accounts.find((a) => a.accountId === accountId)?.name ?? "";
}

/** The page's title row: its heading, a line under it, and its one action. */
export function PageTitle({
  title,
  intro,
  tip,
  action,
  className,
}: {
  title: string;
  intro: string;
  /** The rest of the page's help, in an "i" after the title. */
  tip?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-6 flex flex-wrap items-start justify-between gap-4", className)}>
      <div className="min-w-0">
        <div className="mb-1.5 flex items-center gap-2.5">
          <h1 className="min-w-0 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
            {title}
          </h1>
          {tip && <InfoTip about={title}>{tip}</InfoTip>}
        </div>
        <p className="max-w-[68ch] text-sm text-muted-foreground">{intro}</p>
      </div>
      {action}
    </div>
  );
}

/** Every Workspace of the Account, with a search and "New workspace". */
export function AccountWorkspacesPage() {
  const { accountId } = workspacesRoute.useParams();
  const search = workspacesRoute.useSearch();
  const navigate = useNavigate();
  const accountName = useAccountName(accountId);
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const [query, setQuery] = useState("");
  // The Workspace just made: the page stays here, and says where to open it.
  const [made, setMade] = useState<{ workspaceId: string; name: string }>();
  const creating = search.new === "1";
  const setCreating = (open: boolean) =>
    void navigate({
      to: "/a/$accountId",
      params: { accountId },
      search: open ? { new: "1" } : {},
      replace: true,
    });
  const list = workspaces.data?.workspaces ?? [];
  const labels = workspaceLabels(list);
  const found = useMemo(() => {
    const words = query.trim().toLowerCase();
    return words ? list.filter((w) => w.name.toLowerCase().includes(words)) : list;
  }, [list, query]);

  return (
    <div className="flex max-w-3xl flex-col">
      <PageTitle
        title="Workspaces"
        intro={`Every workspace in ${accountName}.`}
        tip="Each has its own emails, Brand and people; you manage all of them."
        action={
          !creating && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <PlusIcon />
              New workspace
            </Button>
          )
        }
      />
      {creating && (
        <NewWorkspaceForm
          accountId={accountId}
          accountName={accountName}
          existing={list}
          onCancel={() => setCreating(false)}
          onCreated={(workspaceId, name) => {
            setMade({ workspaceId, name });
            setCreating(false);
          }}
        />
      )}
      {made && (
        <Toast
          tone="success"
          role="status"
          title={`Created ${made.name}`}
          onDismiss={() => setMade(undefined)}
        >
          <p className="mt-0.5 text-sm text-muted-foreground">
            Invite its people from People, or{" "}
            <Link
              to="/w/$workspaceId"
              params={{ workspaceId: made.workspaceId }}
              className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
            >
              open it
            </Link>
            .
          </p>
        </Toast>
      )}
      {list.length > 5 && (
        <div className="relative mb-3">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="Search workspaces"
            placeholder="Search workspaces"
            className="pl-9"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      {workspaces.error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {workspaces.error.message}
        </p>
      )}
      {workspaces.isSuccess && (
        <ul
          aria-label="Workspaces"
          className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
        >
          {found.map((workspace) => (
            <WorkspaceRow
              key={workspace.workspaceId}
              workspace={workspace}
              label={labels.get(workspace.workspaceId) ?? workspace.name}
            />
          ))}
          {found.length === 0 && (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">
              {list.length === 0
                ? "No workspaces yet. Make one for each business, team or building you look after."
                : `No workspace is called anything like “${query.trim()}”.`}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function WorkspaceRow({ workspace, label }: { workspace: AccountWorkspace; label: string }) {
  const invited = workspace.invited > 0 ? `${String(workspace.invited)} invited` : "";
  const people =
    workspace.members === 0
      ? invited
        ? `${invited}, not joined yet`
        : "No one invited yet"
      : [`${String(workspace.members)} ${workspace.members === 1 ? "person" : "people"}`, invited]
          .filter(Boolean)
          .join(" · ");
  return (
    <li>
      <Link
        to="/w/$workspaceId"
        params={{ workspaceId: workspace.workspaceId }}
        className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:ring-inset"
      >
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-sm font-semibold text-primary"
        >
          {workspace.name.trim().charAt(0).toUpperCase() || "W"}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{label}</span>
          <span className="text-xs text-muted-foreground">{people}</span>
        </span>
        <span aria-hidden className="text-sm text-muted-foreground">
          Open
        </span>
      </Link>
    </li>
  );
}

const ORDINALS = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];

/** Whether two Workspace names read the same, whatever their case and spacing. */
function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Each Workspace's name as lists and choices show it: two with the same name are told apart by
 * the day each was made, and by which was made first when that's the same too (never by the
 * slug, which is the developers'). Names may repeat (making one says so first).
 */
export function workspaceLabels(
  list: readonly Pick<AccountWorkspace, "workspaceId" | "name" | "createdAt" | "slug">[],
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const workspace of list) {
    const same = list.filter((other) => sameName(other.name, workspace.name));
    if (same.length < 2) {
      labels.set(workspace.workspaceId, workspace.name);
      continue;
    }
    const day = formatDay(workspace.createdAt);
    const sameDay = same.filter((other) => formatDay(other.createdAt) === day);
    // "Brightline (2nd made 3 Nov)": in the order they were made.
    const nth =
      sameDay
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.slug.localeCompare(b.slug))
        .indexOf(workspace) + 1;
    labels.set(
      workspace.workspaceId,
      sameDay.length > 1
        ? `${workspace.name} (${ORDINALS[nth - 1] ?? `no. ${String(nth)}`} made ${day})`
        : `${workspace.name} (made ${day})`,
    );
  }
  return labels;
}

function NewWorkspaceForm({
  accountId,
  accountName,
  existing,
  onCancel,
  onCreated,
}: {
  accountId: string;
  accountName: string;
  existing: readonly AccountWorkspace[];
  onCancel: () => void;
  onCreated: (workspaceId: string, name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const twin = name.trim()
    ? existing.find((workspace) => sameName(workspace.name, name))
    : undefined;
  const create = useMutation({
    mutationFn: () => call(api().v1.workspaces.$post({ json: { name: name.trim(), accountId } })),
    onSuccess: async ({ workspaceId }) => {
      await Promise.all([
        queries.invalidateQueries(workspacesQuery),
        queries.invalidateQueries({ queryKey: queryKeys.accountWorkspaces(accountId) }),
        queries.invalidateQueries({ queryKey: queryKeys.accountPlan(accountId) }),
      ]);
      onCreated(workspaceId, name.trim());
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  return (
    <form
      onSubmit={submit}
      aria-label="New workspace"
      className="mb-6 flex flex-col gap-4 rounded-lg border bg-canvas p-4"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <InfoTip about="Name" id={`${id}-about`}>
            The business, team or building it's for. You can invite its people once it's made.
          </InfoTip>
        </div>
        <Input
          id={`${id}-name`}
          autoFocus
          required
          placeholder="For example: Maple Court"
          aria-describedby={twin ? `${id}-about ${id}-hint` : `${id}-about`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {twin && (
          <p id={`${id}-hint`} role="status" className="text-xs text-warning">
            {accountName} already has a workspace called “{twin.name}”. You can make another, but
            two with one name are easy to mix up: add the place or team, such as “{name.trim()}{" "}
            West”.
          </p>
        )}
      </div>
      {create.error && (
        <p role="alert" className="text-sm text-destructive">
          {create.error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={create.isPending || !name.trim()}>
          {create.isPending ? "Creating…" : "Create workspace"}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Everyone in the Account, with their Account role and their Role in each Workspace. */
export function AccountPeoplePage() {
  const { accountId } = shellRoute.useParams();
  const accountName = useAccountName(accountId);
  const accounts = useQuery(accountsQuery);
  const myRole = accounts.data?.accounts.find((a) => a.accountId === accountId)?.role;
  const people = useQuery(accountPeopleQuery(accountId));
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const session = useQuery(sessionQuery);
  const [inviting, setInviting] = useState(false);
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const names = workspaceLabels(workspaces.data?.workspaces ?? []);

  return (
    <div className="flex max-w-3xl flex-col">
      {notice && (
        <Toast tone="success" role="status" title={notice} onDismiss={() => setNotice("")} />
      )}
      <PageTitle
        title="People"
        intro={`Everyone in ${accountName}.`}
        tip="Account owners and admins manage every workspace; everyone else works only in the workspaces they're invited to."
        action={
          !inviting && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAddingAdmin(true)}
                disabled={!workspaces.data?.workspaces.length}
              >
                Add account admin
              </Button>
              <Button
                size="sm"
                onClick={() => setInviting(true)}
                disabled={!workspaces.data?.workspaces.length}
              >
                <PlusIcon />
                Invite someone
              </Button>
            </div>
          )
        }
      />
      <AddAdminDialog
        open={addingAdmin}
        onClose={() => setAddingAdmin(false)}
        accountId={accountId}
        accountName={accountName}
        people={people.data?.people ?? []}
        // An invitation needs a workspace to join: the Account's first, by name.
        firstWorkspace={workspaces.data?.workspaces[0]?.workspaceId}
        onDone={(message) => {
          setAddingAdmin(false);
          setNotice(message);
        }}
      />
      {inviting && workspaces.data && (
        <InviteForm
          workspaces={workspaces.data.workspaces.map((w) => ({
            workspaceId: w.workspaceId,
            name: names.get(w.workspaceId) ?? w.name,
          }))}
          onCancel={() => setInviting(false)}
          onInvited={(message) => {
            setInviting(false);
            setNotice(message);
          }}
        />
      )}
      {people.error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {people.error.message}
        </p>
      )}
      <ul
        aria-label="People"
        className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
      >
        {people.data?.people.map((person) => (
          <PersonRow
            key={person.userId}
            accountId={accountId}
            accountName={accountName}
            person={person}
            names={names}
            isMe={person.email === session.data?.user.email}
            myRole={myRole}
            onNotice={setNotice}
          />
        ))}
      </ul>
      <AccountInvitations accountId={accountId} names={names} />
    </div>
  );
}

function PersonRow({
  accountId,
  accountName,
  person,
  names,
  isMe,
  myRole,
  onNotice,
}: {
  accountId: string;
  accountName: string;
  person: AccountPerson;
  names: Map<string, string>;
  isMe: boolean;
  myRole: AccountRole | undefined;
  onNotice: (notice: string) => void;
}) {
  const [confirming, setConfirming] = useState<AccountRole | null | undefined>();
  const [removing, setRemoving] = useState(false);
  const who = person.name ?? person.email;
  const remove = useMutation({
    mutationFn: () =>
      call(
        api().v1.accounts[":accountId"].people[":userId"].$delete({
          param: { accountId, userId: person.userId },
        }),
      ),
    onSuccess: async () => {
      setRemoving(false);
      onNotice(`Removed ${who} from ${accountName}.`);
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.accountPeople(accountId) }),
        queries.invalidateQueries({ queryKey: queryKeys.accountWorkspaces(accountId) }),
      ]);
    },
  });
  // Owners remove anyone but themselves; Admins anyone but Owners.
  const removable =
    Boolean(myRole) && !isMe && (person.accountRole !== "owner" || myRole === "owner");
  const change = useMutation({
    mutationFn: (accountRole: AccountRole | null) =>
      call(
        api().v1.accounts[":accountId"].people[":userId"].$patch({
          param: { accountId, userId: person.userId },
          json: { accountRole },
        }),
      ),
    onSuccess: async (changed) => {
      setConfirming(undefined);
      onNotice(
        changed.accountRole
          ? `${changed.email} is now an ${ACCOUNT_ROLE_NAMES[changed.accountRole].toLowerCase()}.`
          : `${changed.email} no longer manages every workspace.`,
      );
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.accountPeople(accountId) }),
        queries.invalidateQueries(accountsQuery),
        queries.invalidateQueries(workspacesQuery),
      ]);
    },
  });
  // Owners make and unmake Owners; Owners and Admins make and unmake Admins.
  const choices: { role: AccountRole | null; label: string }[] = [];
  if (myRole && !isMe) {
    if (person.accountRole !== "admin" && (person.accountRole !== "owner" || myRole === "owner")) {
      choices.push({ role: "admin", label: "Make account admin" });
    }
    if (myRole === "owner" && person.accountRole !== "owner") {
      choices.push({ role: "owner", label: "Make account owner" });
    }
    if (person.accountRole && (person.accountRole !== "owner" || myRole === "owner")) {
      choices.push({ role: null, label: "Take away account role" });
    }
  }

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {/* Their name, with the address beneath; the address alone when they gave no name. */}
          <span className="truncate text-sm">
            <span className={cn(person.name && "font-medium")}>{who}</span>
            {isMe && <span className="text-muted-foreground"> (you)</span>}
          </span>
          {person.name && (
            <span className="truncate text-xs text-muted-foreground">{person.email}</span>
          )}
          {person.accountRole ? (
            <span className="text-xs text-muted-foreground">
              Manages every workspace
              {person.workspaces.length > 0 &&
                ` · also in ${person.workspaces.map((w) => names.get(w.workspaceId) ?? "").join(", ")}`}
            </span>
          ) : (
            <ul aria-label={`Workspaces of ${person.email}`} className="flex flex-wrap gap-1.5">
              {person.workspaces.map((w) => (
                <li
                  key={w.workspaceId}
                  className="rounded-full border bg-canvas px-2 py-0.5 text-xs text-foreground/80"
                >
                  {names.get(w.workspaceId) ?? "A workspace"}
                  <span className="text-muted-foreground"> · {ROLE_NAMES[w.role]}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {person.accountRole && (
          <span className="shrink-0 rounded-sm bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
            {ACCOUNT_ROLE_NAMES[person.accountRole]}
          </span>
        )}
        {(choices.length > 0 || removable) && (
          <Menu label={`More for ${person.email}`} trigger={<MoreIcon />}>
            {(close) => (
              <>
                {choices.map((choice) => (
                  <MenuItem
                    key={String(choice.role)}
                    onSelect={() => {
                      close();
                      setConfirming(choice.role);
                    }}
                  >
                    {choice.label}
                  </MenuItem>
                ))}
                {removable && (
                  <>
                    {choices.length > 0 && <MenuSeparator />}
                    <MenuItem
                      tone="destructive"
                      onSelect={() => {
                        close();
                        setRemoving(true);
                      }}
                    >
                      Remove from account
                    </MenuItem>
                  </>
                )}
              </>
            )}
          </Menu>
        )}
      </div>
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Remove ${who} from ${accountName}?`}
        className="w-[min(30rem,calc(100vw-2rem))]"
      >
        <DialogBody>
          <p className="text-sm">
            {person.workspaces.length + (person.accountRole ? 1 : 0) > 1 || person.accountRole
              ? "They lose every workspace in this account."
              : "They lose the workspace they were invited to."}{" "}
            What they made stays, and so does their sign-in: invite them again at any time.
          </p>
          {remove.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {remove.error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setRemoving(false)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending ? "Removing…" : "Remove"}
          </Button>
        </DialogFooter>
      </Dialog>
      {confirming !== undefined && (
        <div
          role="alertdialog"
          aria-label={`Change ${person.email}'s account role?`}
          className="mt-3 rounded-md border border-warning/40 bg-warning/5 p-3"
        >
          <p className="text-sm">
            {confirming === null
              ? `${person.email} stops managing every workspace in ${accountName}. They keep the workspaces they were invited to.`
              : `${person.email} becomes an ${ACCOUNT_ROLE_NAMES[confirming].toLowerCase()}: they manage every workspace in ${accountName}${confirming === "owner" ? ", and can make other owners" : ""}.`}
          </p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={() => change.mutate(confirming)} disabled={change.isPending}>
              {confirming === null ? "Take it away" : "Confirm"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {change.error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {change.error.message}
        </p>
      )}
    </li>
  );
}

/**
 * "Add account admin": an address is all it asks. Someone already in the Account becomes an Admin
 * at once; anyone else is invited, and joining makes them one (docs/adr/0087).
 */
function AddAdminDialog({
  open,
  onClose,
  accountId,
  accountName,
  people,
  firstWorkspace,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  accountId: string;
  accountName: string;
  people: readonly AccountPerson[];
  firstWorkspace: string | undefined;
  onDone: (message: string) => void;
}) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState("");
  const address = email.trim().toLowerCase();
  const known = people.find((person) => person.email.toLowerCase() === address);
  const add = useMutation({
    mutationFn: async () => {
      if (known) {
        await call(
          api().v1.accounts[":accountId"].people[":userId"].$patch({
            param: { accountId, userId: known.userId },
            json: { accountRole: "admin" },
          }),
        );
        return `${known.name ?? known.email} is now an account admin.`;
      }
      await call(
        api(firstWorkspace ?? "").v1.invitations.$post({
          json: { email: address, role: "manager", accountRole: "admin" },
        }),
      );
      return `Invited ${address} as an account admin.`;
    },
    onSuccess: async (message) => {
      setEmail("");
      onDone(message);
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.accountPeople(accountId) }),
        queries.invalidateQueries({ queryKey: queryKeys.accountInvitations(accountId) }),
        queries.invalidateQueries({ queryKey: queryKeys.accountWorkspaces(accountId) }),
        queries.invalidateQueries(workspacesQuery),
      ]);
    },
  });
  const close = () => {
    add.reset();
    setProblem("");
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Add an account admin"
      className="w-[min(30rem,calc(100vw-2rem))]"
    >
      <form
        noValidate
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) {
            setProblem("Type their email address, such as name@example.com.");
            return;
          }
          if (known?.accountRole) {
            setProblem(
              `${known.name ?? known.email} is already an ${ACCOUNT_ROLE_NAMES[known.accountRole].toLowerCase()}.`,
            );
            return;
          }
          setProblem("");
          add.mutate();
        }}
      >
        <DialogBody>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-email`}>Their email address</Label>
            <Input
              id={`${id}-email`}
              type="email"
              data-autofocus
              placeholder="For example: name@example.com"
              value={email}
              aria-invalid={problem ? true : undefined}
              aria-describedby={`${id}-means`}
              onChange={(event) => {
                setEmail(event.target.value);
                setProblem("");
              }}
            />
            {(problem || add.error) && (
              <p role="alert" className="text-sm text-destructive">
                {problem || add.error?.message}
              </p>
            )}
          </div>
          <p id={`${id}-means`} className="mt-3 text-sm text-muted-foreground">
            An account admin manages every workspace in {accountName}: its emails, people and
            sending.{" "}
            {known && !known.accountRole
              ? "They're in this account already, so it takes effect at once."
              : "Someone new gets an email with a link to join."}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={add.isPending}>
            {add.isPending ? "Adding…" : "Add admin"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/**
 * Invitations to the Account's Workspaces no one has accepted yet, under its people: who, to
 * which workspace as what, who sent it, and Cancel.
 */
function AccountInvitations({
  accountId,
  names,
}: {
  accountId: string;
  names: Map<string, string>;
}) {
  const invitations = useQuery(accountInvitationsQuery(accountId));
  const list = invitations.data?.invitations ?? [];
  if (invitations.isSuccess && list.length === 0) return null;
  return (
    <section className="mt-8">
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
          <AccountInvitationRow
            key={invitation.invitationId}
            accountId={accountId}
            invitation={invitation}
            workspace={names.get(invitation.workspaceId) ?? "A workspace"}
          />
        ))}
      </ul>
    </section>
  );
}

function AccountInvitationRow({
  accountId,
  invitation,
  workspace,
}: {
  accountId: string;
  invitation: AccountInvitation;
  workspace: string;
}) {
  const cancel = useMutation({
    mutationFn: () =>
      call(
        api(invitation.workspaceId).v1.invitations[":invitationId"].$delete({
          param: { invitationId: invitation.invitationId },
        }),
      ),
    onSuccess: () =>
      Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.accountInvitations(accountId) }),
        queries.invalidateQueries({ queryKey: queryKeys.accountWorkspaces(accountId) }),
        queries.invalidateQueries({ queryKey: queryKeys.invitations(invitation.workspaceId) }),
      ]),
  });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm">{invitation.email}</span>
        <span className="text-xs text-muted-foreground">
          {invitation.accountRole
            ? "Account admin"
            : `${workspace} · ${ROLE_NAMES[invitation.role]}`}{" "}
          · invited by {invitation.inviter} · expires{" "}
          <time dateTime={invitation.expiresAt}>{formatMoment(invitation.expiresAt)}</time>
        </span>
      </div>
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Cancel the invitation to ${invitation.email}`}
        disabled={cancel.isPending}
        onClick={() => cancel.mutate()}
      >
        Cancel
      </Button>
      {cancel.error && (
        <p role="alert" className="w-full text-sm text-destructive">
          {cancel.error.message}
        </p>
      )}
    </li>
  );
}
