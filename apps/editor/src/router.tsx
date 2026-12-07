import { SIGN_IN_PROVIDERS } from "@livery/contract";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  parseSearchWith,
  redirect,
} from "@tanstack/react-router";
import { AccountPeoplePage, AccountShell, AccountWorkspacesPage } from "./pages/account-area.tsx";
import type { AccountSectionSearch } from "./pages/account-section-page.tsx";
import type { CommonEmailSearch } from "./pages/common-email-page.tsx";
import type { SectionSearch } from "./pages/section-page.tsx";
import { NotFoundPage } from "./pages/dead-ends.tsx";
import { Home } from "./pages/home.tsx";
import { SignIn, SignUp, type SignInSearch } from "./pages/sign-in.tsx";
import { isLanguage } from "./languages.ts";
import type { TemplateSearch } from "./pages/template-page.tsx";
import { WorkspaceShell } from "./pages/workspace-shell.tsx";
import { queries } from "./queries.tsx";
import { searchString, searchValue } from "./search.ts";
import { safeRedirect, sessionQuery } from "./session.ts";
import { reportError } from "./telemetry.ts";

// Every page below is fetched when its route is first opened, or its link pointed at
// (`defaultPreload`), so the first load carries sign-in and the two shells, not every page.
const page = lazyRouteComponent;
const AccountThemePage = page(() => import("./pages/account-theme.tsx"), "AccountThemePage");
const AccountSettingsPage = page(
  () => import("./pages/account-settings.tsx"),
  "AccountSettingsPage",
);
const AlertsPage = page(() => import("./pages/alerts-page.tsx"), "AlertsPage");
const CommonEmailPage = page(() => import("./pages/common-email-page.tsx"), "CommonEmailPage");
const AccountFieldsPage = page(
  () => import("./pages/account-fields-page.tsx"),
  "AccountFieldsPage",
);
const CommonEmailsPage = page(() => import("./pages/common-emails.tsx"), "CommonEmailsPage");
const AssistantsPage = page(() => import("./pages/assistants-page.tsx"), "AssistantsPage");
const ConsentPage = page(() => import("./pages/consent-page.tsx"), "ConsentPage");
const AuditPage = page(() => import("./pages/audit-page.tsx"), "AuditPage");
const AccountActivityPage = page(
  () => import("./pages/account-activity-page.tsx"),
  "AccountActivityPage",
);
const InvitationPage = page(() => import("./pages/invitation-page.tsx"), "InvitationPage");
const AccountKeysPage = page(() => import("./pages/keys-page.tsx"), "AccountKeysPage");
const KeysPage = page(() => import("./pages/keys-page.tsx"), "KeysPage");
const AccountPlanPage = page(() => import("./pages/plan-page.tsx"), "AccountPlanPage");
const PlanRedirect = page(() => import("./pages/plan-page.tsx"), "PlanRedirect");
const LayoutPage = page(() => import("./pages/layout-page.tsx"), "LayoutPage");
const MembersPage = page(() => import("./pages/members-page.tsx"), "MembersPage");
const NotificationsPage = page(() => import("./pages/notifications-page.tsx"), "NotificationsPage");
const NotificationsRedirect = page(
  () => import("./pages/notifications-page.tsx"),
  "NotificationsRedirect",
);
const PublishRequestsPage = page(
  () => import("./pages/publish-requests-page.tsx"),
  "PublishRequestsPage",
);
const AccountSendingPage = page(() => import("./pages/sending-page.tsx"), "AccountSendingPage");
const SendingPage = page(() => import("./pages/sending-page.tsx"), "SendingPage");
const AccountSectionPage = page(
  () => import("./pages/account-section-page.tsx"),
  "AccountSectionPage",
);
const AccountSendingDomainPage = page(
  () => import("./pages/sending-domain-page.tsx"),
  "AccountSendingDomainPage",
);
const SendingDomainPage = page(
  () => import("./pages/sending-domain-page.tsx"),
  "SendingDomainPage",
);
const SentPage = page(() => import("./pages/sent-page.tsx"), "SentPage");
const SectionPage = page(() => import("./pages/section-page.tsx"), "SectionPage");
const SettingsPage = page(() => import("./pages/settings-page.tsx"), "SettingsPage");
const DetailsPage = page(() => import("./pages/details-page.tsx"), "DetailsPage");
const TemplatePage = page(() => import("./pages/template-page.tsx"), "TemplatePage");
const ThemePage = page(() => import("./pages/theme-page.tsx"), "ThemePage");
const VersionsPage = page(() => import("./pages/versions-page.tsx"), "VersionsPage");
const WorkspaceHome = page(() => import("./pages/workspace-home.tsx"), "WorkspaceHome");

/** Code-based routes (no generated route tree): research/STACK.md, editor app. */
const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFoundPage });

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  component: SignIn,
  validateSearch: (search: Record<string, unknown>): SignInSearch => {
    const error = searchString(search.error);
    const via = SIGN_IN_PROVIDERS.find((provider) => provider === search.via);
    return {
      redirect: safeRedirect(search.redirect),
      ...(error ? { error } : {}),
      ...(via ? { via } : {}),
    };
  },
});

const signUpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-up",
  component: SignUp,
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: safeRedirect(search.redirect),
  }),
});

/** Everything below needs a session; without one, sign in and come back. */
const signedInRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "_signedIn",
  beforeLoad: async ({ location }) => {
    const session = await queries.ensureQueryData(sessionQuery);
    if (!session) {
      const back = location.href === "/" ? undefined : location.href;
      throw redirect({ to: "/sign-in", search: { redirect: back } });
    }
  },
});

const homeRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: "/",
  component: Home,
});

/**
 * The Account area (docs/adr/0048): its Workspaces and its people, for its Owners and Admins.
 * Someone invited to one Workspace never sees it.
 */
const accountRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: "/a/$accountId",
  component: AccountShell,
});

const accountWorkspacesRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "/",
  component: AccountWorkspacesPage,
  // "New workspace" open, as the switcher's "New workspace" links to it.
  validateSearch: (search: Record<string, unknown>): { new?: "1" } =>
    searchString(search.new) === "1" ? { new: "1" } : {},
});

const accountPeopleRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "people",
  component: AccountPeoplePage,
});

const accountKeysRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "keys",
  component: AccountKeysPage,
});

/** The Account's common emails (docs/adr/0060), one of them, and its common templates. */
const accountEmailsRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "emails",
  component: CommonEmailsPage,
});

/** The Account's fields: what its app sends with each email, and what each workspace fills in. */
const accountFieldsRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "fields",
  component: AccountFieldsPage,
});

const accountEmailRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "emails/$id",
  component: CommonEmailPage,
  // The language it's shown and edited in (`language`, docs/adr/0122), as a Workspace's email
  // has it: a language's code, absent for English. Anything else opens the English.
  validateSearch: (search: Record<string, unknown>): CommonEmailSearch => {
    const language = searchString(search.language);
    return isLanguage(language) ? { language } : {};
  },
});

/** An Account section's own page (docs/adr/0079), opened from a common email's synced block. */
const accountSectionRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "sections/$sectionId",
  component: AccountSectionPage,
  validateSearch: (search: Record<string, unknown>): AccountSectionSearch => {
    const from = searchString(search.from);
    return from ? { from } : {};
  },
});

// Starting templates are on Common emails now; old links land there.
const accountTemplatesRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "templates",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/a/$accountId/emails",
      params: { accountId: params.accountId },
      hash: "templates",
    });
  },
});

/** The Account's Settings, for its Owners: deleting it (docs/adr/0075). */
const accountSettingsRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "settings",
  component: AccountSettingsPage,
});

/** How the Account's Workspaces send, unless one chooses its own (docs/adr/0051). */
const accountSendingRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "sending",
  component: AccountSendingPage,
});

/** The Account's own domain, which every Workspace of it sends from (docs/adr/0078). */
const accountSendingDomainRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "sending/domain",
  component: AccountSendingDomainPage,
});

/** The Brand the Account's new Workspaces start with (docs/adr/0063). */
const accountThemeRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "brand",
  component: AccountThemePage,
});

const accountPlanRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "plan",
  component: AccountPlanPage,
});

/**
 * Where the site's "Choose Brand" buttons lead (`/plan`): the Plan page of the Account of whoever
 * opens it. A visitor is most often new, so without a session they sign up first (the sign-up
 * page offers signing in) and come back here.
 */
const planRedirectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/plan",
  component: PlanRedirect,
  beforeLoad: async ({ location }) => {
    const session = await queries.ensureQueryData(sessionQuery);
    if (!session) throw redirect({ to: "/sign-up", search: { redirect: location.href } });
  },
});

/** Who did what to the Account itself (docs/adr/0073), for its Owners and Admins. */
const accountActivityRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: "activity",
  component: AccountActivityPage,
});

/** Where a notification email's "Turn these emails off" lands (docs/adr/0065). */
const notificationsRedirectRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: "/notifications",
  component: NotificationsRedirect,
});

/**
 * Where an invitation email's link lands, signed in or not: its secret joins in one step
 * (docs/adr/0075).
 */
const invitationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invitations/$invitationId",
  component: InvitationPage,
});

/**
 * Where an assistant's authorization request lands (docs/adr/0033). Its query is signed by the
 * authorization server, repeated keys included, so signing in comes back to the address bar's
 * own text rather than the router's re-encoding of it.
 */
const consentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/oauth/consent",
  component: ConsentPage,
  beforeLoad: async () => {
    const session = await queries.ensureQueryData(sessionQuery);
    if (!session) {
      const back = `${window.location.pathname}${window.location.search}`;
      throw redirect({ to: "/sign-in", search: { redirect: back } });
    }
  },
});

const workspaceRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: "/w/$workspaceId",
  component: WorkspaceShell,
});

const workspaceHomeRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/",
  component: WorkspaceHome,
});

const themeRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "theme",
  component: ThemePage,
});

const layoutRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "layout",
  component: LayoutPage,
});

const templateRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "templates/$key",
  component: TemplatePage,
  // What "Ready to send?" points at: a block of the design to select (`block`), or the subject
  // or the preview text to put the cursor in (`field`), and in that block a link to open (`link`,
  // its address, and `linkText`, its words, when the block has more than one).
  // And the language it's shown and edited in (`language`, docs/adr/0119): a language's code,
  // absent for English. Anything else opens the English.
  validateSearch: (search: Record<string, unknown>): TemplateSearch => {
    const block = searchString(search.block);
    const field = searchString(search.field);
    const link = searchString(search.link);
    const linkText = searchString(search.linkText);
    const language = searchString(search.language);
    const inBlock = block !== undefined && /^el_[A-Za-z0-9]{1,32}$/.test(block);
    return {
      ...(isLanguage(language) ? { language } : {}),
      ...(inBlock ? { block } : {}),
      ...(field === "subject" || field === "preheader" ? { field } : {}),
      ...(inBlock && link ? { link: link.slice(0, 2048) } : {}),
      ...(inBlock && link && linkText ? { linkText: linkText.slice(0, 200) } : {}),
    };
  },
});

const sectionRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "sections/$sectionId",
  component: SectionPage,
  // The email whose synced block opened it, for the way back.
  validateSearch: (search: Record<string, unknown>): SectionSearch => {
    const from = searchString(search.from);
    const language = searchString(search.language);
    return { ...(from ? { from } : {}), ...(isLanguage(language) ? { language } : {}) };
  },
});

const versionsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "versions",
  component: VersionsPage,
});

const alertsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "alerts",
  component: AlertsPage,
});

const publishRequestsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "publish-requests",
  component: PublishRequestsPage,
});

const membersRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "members",
  component: MembersPage,
});

const keysRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "keys",
  component: KeysPage,
});

const auditRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "audit",
  component: AuditPage,
});

const assistantsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "assistants",
  component: AssistantsPage,
});

/** What was sent in the last 30 days, and (`?view=test`) the Test inbox (docs/adr/0052). */
const sentRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "sent",
  component: SentPage,
  validateSearch: (search: Record<string, unknown>): { view?: "test" } =>
    searchString(search.view) === "test" ? { view: "test" } : {},
});

const sendingRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "sending",
  component: SendingPage,
});

/** Settings → Sending → Your own domain, for built-in sending (docs/adr/0059). */
const sendingDomainRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "sending/domain",
  component: SendingDomainPage,
});

const settingsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "settings",
  component: SettingsPage,
});

const detailsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "details",
  component: DetailsPage,
});

/** "You" → Notifications: the signed-in person's notification emails, in every Workspace. */
const notificationsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "notifications",
  component: NotificationsPage,
});

const routeTree = rootRoute.addChildren([
  signInRoute,
  signUpRoute,
  consentRoute,
  invitationRoute,
  planRedirectRoute,
  signedInRoute.addChildren([
    homeRoute,
    accountRoute.addChildren([
      accountWorkspacesRoute,
      accountEmailsRoute,
      accountEmailRoute,
      accountFieldsRoute,
      accountTemplatesRoute,
      accountThemeRoute,
      accountPeopleRoute,
      accountKeysRoute,
      accountSendingRoute,
      accountSendingDomainRoute,
      accountSectionRoute,
      accountPlanRoute,
      accountActivityRoute,
      accountSettingsRoute,
    ]),
    notificationsRedirectRoute,
    workspaceRoute.addChildren([
      workspaceHomeRoute,
      themeRoute,
      layoutRoute,
      templateRoute,
      sectionRoute,
      versionsRoute,
      alertsRoute,
      publishRequestsRoute,
      membersRoute,
      keysRoute,
      auditRoute,
      settingsRoute,
      detailsRoute,
      assistantsRoute,
      notificationsRoute,
      sentRoute,
      sendingRoute,
      sendingDomainRoute,
    ]),
  ]),
]);

// Search values stay the text in the URL: `?from=1.50` is "1.50", not the number 1.5.
export const router = createRouter({
  routeTree,
  parseSearch: parseSearchWith(searchValue),
  // An unknown address anywhere is the one "Page not found", not a shell around nothing.
  notFoundMode: "root",
  // Pointing at a link fetches its page's code ahead of the click. No route has a loader, so
  // nothing else is fetched.
  defaultPreload: "intent",
  // A page that failed to draw is an error report, if the editor reports them (telemetry.ts).
  defaultOnCatch: reportError,
});

// The pages the address bar asks for start loading now, beside the session read, not after it.
// Only their code is fetched: no route's `beforeLoad` runs, so nothing is read or redirected.
for (const route of router.getMatchedRoutes(window.location.pathname)[0]) {
  const component = route.options.component as { preload?: () => unknown } | undefined;
  void component?.preload?.();
}

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
