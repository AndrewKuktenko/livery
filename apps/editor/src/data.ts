import type { AuditActor, Role } from "@livery/contract";
import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useQuery,
} from "@tanstack/react-query";
import { api, call } from "./api.ts";
import { setEmailNames } from "./pages/template-title.ts";
import { setSectionNames } from "./pages/design-edits.ts";

/**
 * How long an answer counts as just read (ms): a part of the page that mounts within it shows
 * that answer and doesn't ask again, so one page load reads each of these once, not once for
 * each part that shows it. Only for the session and the lists of Workspaces, Accounts and
 * emails, whose every write invalidates them. Never for what an editor starts from (the Theme,
 * the Layout, an email's Slots and design) or the drafts: those are read again on every mount
 * (queries.tsx).
 */
export const JUST_READ_MS = 2_000;

/**
 * Every query key's prefix. Keys start with what they read, then the Workspace, then whatever
 * narrows them (a Template, a locale), so invalidating a prefix refreshes every narrower key:
 * `queries.invalidateQueries({ queryKey: queryKeys.slots(workspaceId) })` refreshes every
 * Template's Slots. Invalidate through these, never a hand-typed array.
 */
export const queryKeys = {
  /** The signed-in person's session (session.ts), Better Auth's. */
  session: () => ["session"] as const,
  /** The sign-in providers that are on (docs/adr/0115), for the sign-in and sign-up pages. */
  signInOptions: () => ["sign-in-options"] as const,
  /** An invitation link as its page reads it, before joining. */
  invitationLink: (invitationId: string) => ["invitation-link", invitationId] as const,
  invitation: (invitationId: string) => ["invitation", invitationId] as const,
  /** What a connected assistant's OAuth request asks for (the consent page). */
  assistantConsent: (oauthQuery: string) => ["assistant-consent", oauthQuery] as const,
  mcpUrl: () => ["mcp-url"] as const,
  workspaces: () => ["workspaces"] as const,
  accounts: () => ["accounts"] as const,
  /** Every Account's Workspaces, for a change that may show in whichever Account is open. */
  everyAccountWorkspaces: () => ["account-workspaces"] as const,
  accountWorkspaces: (accountId: string) => ["account-workspaces", accountId] as const,
  accountPeople: (accountId: string) => ["account-people", accountId] as const,
  /** Every Account's pending invitations, as `everyAccountWorkspaces`. */
  everyAccountInvitations: () => ["account-invitations"] as const,
  accountInvitations: (accountId: string) => ["account-invitations", accountId] as const,
  accountKeys: (accountId: string) => ["account-keys", accountId] as const,
  /** With an `id`: that common Template only (its draft, its Workspaces, its previews). */
  commonTemplates: (accountId: string, id?: string) =>
    id === undefined
      ? (["common-templates", accountId] as const)
      : ["common-templates", accountId, id],
  accountStarters: (accountId: string) => ["account-starters", accountId] as const,
  accountSending: (accountId: string) => ["account-sending", accountId] as const,
  accountSendingDomain: (accountId: string) => ["account-sending", accountId, "domain"] as const,
  accountPlan: (accountId: string) => ["account-plan", accountId] as const,
  heardFrom: (accountId: string) => ["heard-from", accountId] as const,
  accountTheme: (accountId: string) => ["account-theme", accountId] as const,
  accountAudit: (accountId: string) => ["account-audit", accountId] as const,
  connectedAssistants: () => ["connected-assistants"] as const,
  notificationSettings: () => ["notification-settings"] as const,
  templates: (workspaceId: string) => ["templates", workspaceId] as const,
  /**
   * Every Workspace's New email gallery: an Account's Starters show in each of its Workspaces',
   * so saving or deleting one refreshes them all, beside `accountStarters`.
   */
  everyWorkspaceStarters: () => ["starters"] as const,
  /** With an `id`: that Starter's preview only. */
  starters: (workspaceId: string, id?: string) =>
    id === undefined ? (["starters", workspaceId] as const) : ["starters", workspaceId, id],
  theme: (workspaceId: string) => ["theme", workspaceId] as const,
  images: (workspaceId: string) => ["images", workspaceId] as const,
  layout: (workspaceId: string) => ["layout", workspaceId] as const,
  sharedSlots: (workspaceId: string) => ["shared-slots", workspaceId] as const,
  /** With a `template`: that Template's Slots only. */
  slots: (workspaceId: string, template?: string) =>
    template === undefined ? (["slots", workspaceId] as const) : ["slots", workspaceId, template],
  /** With a `template`: that Template's previews only. */
  preview: (workspaceId: string, template?: string) =>
    template === undefined
      ? (["preview", workspaceId] as const)
      : ["preview", workspaceId, template],
  /** With a `template`: that Template's Body designs only. */
  bodyDesign: (workspaceId: string, template?: string) =>
    template === undefined
      ? (["body-design", workspaceId] as const)
      : ["body-design", workspaceId, template],
  testAddresses: (workspaceId: string) => ["test-addresses", workspaceId] as const,
  members: (workspaceId: string) => ["members", workspaceId] as const,
  me: (workspaceId: string) => ["me", workspaceId] as const,
  invitations: (workspaceId: string) => ["invitations", workspaceId] as const,
  keys: (workspaceId: string) => ["keys", workspaceId] as const,
  versions: (workspaceId: string) => ["versions", workspaceId] as const,
  /** A run of the publish checks on the drafts (`POST /v1/checks`). */
  checks: (workspaceId: string) => ["checks", workspaceId] as const,
  publishRequests: (workspaceId: string) => ["publish-requests", workspaceId] as const,
  settings: (workspaceId: string) => ["settings", workspaceId] as const,
  details: (workspaceId: string) => ["details", workspaceId] as const,
  alerts: (workspaceId: string) => ["alerts", workspaceId] as const,
  audit: (workspaceId: string) => ["audit", workspaceId] as const,
  draftStatus: (workspaceId: string) => ["draft-status", workspaceId] as const,
  drafts: (workspaceId: string) => ["drafts", workspaceId] as const,
  /** The Workspace's Account's name and fields. */
  accountFields: (workspaceId: string) => ["account-fields", workspaceId] as const,
  /** Every Workspace's `accountFields`: a change on Account › Fields shows in each. */
  everyAccountFields: () => ["account-fields"] as const,
  /** Account › Fields: the fields the Account's app sends, and those each Workspace fills in. */
  accountSentFields: (accountId: string) => ["account-sent-fields", accountId] as const,
  accountFilledFields: (accountId: string) => ["account-filled-fields", accountId] as const,
  sending: (workspaceId: string) => ["sending", workspaceId] as const,
  gettingStarted: (workspaceId: string) => ["getting-started", workspaceId] as const,
  sendingDomain: (workspaceId: string) => ["sending-domain", workspaceId] as const,
  sent: (workspaceId: string) => ["sent", workspaceId] as const,
  sections: (workspaceId: string) => ["sections", workspaceId] as const,
  accountSections: (accountId: string) => ["account-sections", accountId] as const,
};

/**
 * The published Version, and whether the drafts differ from it. Draft edits refresh it (see
 * queries.tsx); polling and focus catch changes made elsewhere, such as an agent's `livery push`.
 */
export const draftStatusQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.draftStatus(workspaceId),
    queryFn: () => call(api(workspaceId).v1.drafts.status.$get()),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

/**
 * Every draft, what publishing would change, and who saved each change last. Refreshed with the
 * draft status (queries.tsx). No `staleTime`: Publish reviews the first read since it opened
 * (`useReviewed`, pages/email-publish.tsx), which must be a new one.
 */
export const draftsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.drafts(workspaceId),
    queryFn: () => call(api(workspaceId).v1.drafts.$get()),
  });

/** The Workspace's Account's name and fields, which every email of it has beside its own. */
export const accountFieldsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.accountFields(workspaceId),
    queryFn: () => call(api(workspaceId).v1["account-fields"].$get()),
  });

export const workspacesQuery = queryOptions({
  queryKey: queryKeys.workspaces(),
  queryFn: () => call(api().v1.workspaces.$get()),
  staleTime: JUST_READ_MS,
});

/** The signed-in person's connected assistants, in every Workspace (no Workspace header). */
export const connectedAssistantsQuery = queryOptions({
  queryKey: queryKeys.connectedAssistants(),
  queryFn: () => call(api().v1["connected-assistants"].$get()),
});

/** Which notification emails the signed-in person gets, in every Workspace (no Workspace header). */
export const notificationSettingsQuery = queryOptions({
  queryKey: queryKeys.notificationSettings(),
  queryFn: () => call(api().v1["notification-settings"].$get()),
});

/** The Accounts the signed-in person owns or administers: none for someone only invited. */
export const accountsQuery = queryOptions({
  queryKey: queryKeys.accounts(),
  queryFn: () => call(api().v1.accounts.$get()),
  staleTime: JUST_READ_MS,
});

/** Every Workspace of an Account, for its Owners and Admins. */
export const accountWorkspacesQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountWorkspaces(accountId),
    queryFn: () => call(api().v1.accounts[":accountId"].workspaces.$get({ param: { accountId } })),
  });

/** The Account's common emails (docs/adr/0060), by name. */
export const commonTemplatesQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.commonTemplates(accountId),
    queryFn: () =>
      call(api().v1.accounts[":accountId"]["common-templates"].$get({ param: { accountId } })),
  });

/** One common email, with its draft. */
export const commonTemplateQuery = (accountId: string, id: string) =>
  queryOptions({
    queryKey: [...queryKeys.commonTemplates(accountId, id), "draft"],
    queryFn: () =>
      call(
        api().v1.accounts[":accountId"]["common-templates"][":id"].$get({
          param: { accountId, id },
        }),
      ),
  });

/**
 * How each Workspace stands with a common email; polled while one is on its way or being tried
 * again, until it lands or Livery gives up.
 */
export const commonWorkspacesQuery = (accountId: string, id: string) =>
  queryOptions({
    queryKey: [...queryKeys.commonTemplates(accountId, id), "workspaces"],
    queryFn: () =>
      call(
        api().v1.accounts[":accountId"]["common-templates"][":id"].workspaces.$get({
          param: { accountId, id },
        }),
      ),
    refetchInterval: (query) =>
      query.state.data?.workspaces.some((w) =>
        ["updating", "retrying", "removing"].includes(w.state),
      )
        ? 1500
        : false,
  });

/** The Account's common templates: Starters in every Workspace's gallery. */
export const accountStartersQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountStarters(accountId),
    queryFn: () => call(api().v1.accounts[":accountId"].starters.$get({ param: { accountId } })),
  });

/** Everyone in an Account, with their Account role and their Role in each Workspace. */
export const accountPeopleQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountPeople(accountId),
    queryFn: () => call(api().v1.accounts[":accountId"].people.$get({ param: { accountId } })),
  });

/** Invitations to the Account's Workspaces no one has accepted yet. */
export const accountInvitationsQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountInvitations(accountId),
    queryFn: () => call(api().v1.accounts[":accountId"].invitations.$get({ param: { accountId } })),
  });

/** The Account's plan and this month's emails against it (docs/adr/0054). */
export const accountPlanQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountPlan(accountId),
    queryFn: () => call(api().v1.accounts[":accountId"].plan.$get({ param: { accountId } })),
  });

/** How the Account's Owners heard of Livery, asked once on Emails. */
export const heardFromQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.heardFrom(accountId),
    queryFn: () =>
      call(api().v1.accounts[":accountId"]["heard-from"].$get({ param: { accountId } })),
  });

/** What was done to an Account itself, newest first, for its Owners and Admins (docs/adr/0073). */
export const accountAuditQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountAudit(accountId),
    queryFn: () =>
      call(api().v1.accounts[":accountId"].audit.$get({ param: { accountId }, query: {} })),
  });

/** Every key in an Account, its Account keys first, for its Owners and Admins. */
export const accountKeysQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountKeys(accountId),
    queryFn: () => call(api().v1.accounts[":accountId"].keys.$get({ param: { accountId } })),
  });

/**
 * Managers publish, roll back, approve publish requests, and manage keys and Members;
 * Editors draft; Viewers look and send themselves tests (GLOSSARY Role). An Account's Owners and
 * Admins are Managers in each of its Workspaces. The API decides; this only hides what would be
 * refused.
 */
export function isManager(role: Role | undefined): boolean {
  return role === "manager";
}

/** The signed-in person's Role in `workspaceId` (undefined while loading). */
export function useRole(workspaceId: string): Role | undefined {
  const workspaces = useQuery(workspacesQuery);
  return workspaces.data?.workspaces.find((w) => w.workspaceId === workspaceId)?.role;
}

/**
 * Whether the signed-in person edits drafts in `workspaceId`: anyone but a Viewer (false while
 * loading, so a Viewer never edits, even for a moment).
 */
export function useCanEdit(workspaceId: string): boolean {
  const role = useRole(workspaceId);
  return role !== undefined && role !== "viewer";
}

/** Whether the signed-in person is a Manager of `workspaceId` (false while loading). */
export function useIsManager(workspaceId: string): boolean {
  return isManager(useRole(workspaceId));
}

/** Who the signed-in person is in `workspaceId`: their Member ID and Role. */
export const currentMemberQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.me(workspaceId),
    queryFn: () => call(api(workspaceId).v1.me.$get()),
  });

/** Invitations no one has accepted yet (Managers only). */
export const invitationsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.invitations(workspaceId),
    queryFn: () => call(api(workspaceId).v1.invitations.$get()),
  });

export const templatesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.templates(workspaceId),
    queryFn: async () => {
      const listed = await call(api(workspaceId).v1.templates.$get());
      // Change lists name each email as the list does (pages/version-diff.tsx).
      setEmailNames(listed.templates);
      return listed;
    },
    staleTime: JUST_READ_MS,
  });

/** The Starters New email offers: the built-in ones, then the Workspace's saved ones. */
export const startersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.starters(workspaceId),
    queryFn: () => call(api(workspaceId).v1.starters.$get()),
  });

/** A Starter as an email in the Workspace's Brand, for its gallery thumbnail. */
export const starterPreviewQuery = (workspaceId: string, id: string) =>
  queryOptions({
    queryKey: [...queryKeys.starters(workspaceId, id), "preview"],
    queryFn: () => call(api(workspaceId).v1.starters[":id"].preview.$get({ param: { id } })),
  });

/**
 * The Brand page's sample email: the Welcome Starter in the Brand as drafted. Under the preview's
 * key, so every draft change refreshes it as it does the previews.
 */
export const themeSampleQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: [...queryKeys.preview(workspaceId), "theme-sample"],
    queryFn: () =>
      call(api(workspaceId).v1.starters[":id"].preview.$get({ param: { id: "welcome" } })),
    placeholderData: keepPreviousData,
  });

/** The Workspace's Theme as resolved, with each value's source (its own, or the default). */
export const themeQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.theme(workspaceId),
    queryFn: () => call(api(workspaceId).v1.theme.$get()),
  });

/** What an image upload accepts and where uploaded images are hosted. */
export const imageUploadsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.images(workspaceId),
    queryFn: () => call(api(workspaceId).v1.images.$get()),
    staleTime: Infinity,
  });

/** What an Account's logo upload accepts (Account › Brand). */
export const accountImageUploadsQuery = (accountId: string) =>
  queryOptions({
    // Beside the Workspaces' (one shape), under a key no Workspace ID can be.
    queryKey: queryKeys.images(`account/${accountId}`),
    queryFn: () => call(api().v1.accounts[":accountId"].images.$get({ param: { accountId } })),
    staleTime: Infinity,
  });

/** The Theme an Account's new Workspaces start with (docs/adr/0063): its Owners and Admins. */
export const accountThemeQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountTheme(accountId),
    queryFn: () => call(api().v1.accounts[":accountId"].theme.$get({ param: { accountId } })),
  });

export const layoutQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.layout(workspaceId),
    queryFn: () => call(api(workspaceId).v1.layout.$get()),
  });

/**
 * The Shared Slots (a custom Layout's own, developer docs) as resolved, per locale: the designer
 * draws them in the Layout's frame around the email.
 */
export const sharedSlotsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.sharedSlots(workspaceId),
    queryFn: () => call(api(workspaceId).v1.layout.slots.$get()),
  });

/** A Template's Slots as resolved, per locale, with each value's source. */
export const slotsQuery = (workspaceId: string, key: string) =>
  queryOptions({
    queryKey: queryKeys.slots(workspaceId, key),
    queryFn: () => call(api(workspaceId).v1.templates[":key"].slots.$get({ param: { key } })),
  });

/** A Template's Body design, or none (`design: null`). */
export const bodyDesignQuery = (workspaceId: string, key: string) =>
  queryOptions({
    queryKey: queryKeys.bodyDesign(workspaceId, key),
    queryFn: () =>
      call(api(workspaceId).v1.templates[":key"]["body-design"].$get({ param: { key } })),
  });

/** The signed-in member's own test addresses in this Workspace. */
export const testAddressesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.testAddresses(workspaceId),
    queryFn: () => call(api(workspaceId).v1["test-addresses"].$get()),
  });

/** What's live for one Template, as `previewQuery` renders the drafts: for "Compare with live". */
export const livePreviewQuery = (workspaceId: string, template: string, locale?: string) =>
  queryOptions({
    queryKey: [...queryKeys.preview(workspaceId, template), "live", locale ?? ""],
    queryFn: () =>
      call(
        api(workspaceId).v1.preview.$post({
          json: { template, live: true, ...(locale ? { locale } : {}) },
        }),
      ),
  });

/** Renders the current drafts of `template` with its sample payload, in `locale` (en-US by default). */
export const previewQuery = (workspaceId: string, template: string, locale?: string) =>
  queryOptions({
    queryKey: [...queryKeys.preview(workspaceId, template), locale ?? ""],
    queryFn: () =>
      call(
        api(workspaceId).v1.preview.$post({
          // A draft still being written shows wherever an email can be made from it, as a test
          // send sends it; what holds its publish back is among its checks (docs/adr/0092).
          json: { template, unfinished: true, ...(locale ? { locale } : {}) },
        }),
      ),
    // Keep showing the last email while the next one renders, so typing doesn't flash.
    placeholderData: keepPreviousData,
  });

/** The Workspace's Members and their Roles, oldest first; also names who published or asked. */
export const membersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.members(workspaceId),
    queryFn: () => call(api(workspaceId).v1.members.$get()),
  });

/** A Workspace's keys: every one for Managers; for anyone else, their own developer keys. */
export const keysQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.keys(workspaceId),
    queryFn: () => call(api(workspaceId).v1.keys.$get()),
  });

/** Every Version, newest first. Publishing invalidates it. */
/** One email as Version `version` published it, for Compare in the email's history. */
export const versionPreviewQuery = (workspaceId: string, template: string, version: number) =>
  queryOptions({
    queryKey: [...queryKeys.preview(workspaceId, template), "version", version],
    queryFn: () => call(api(workspaceId).v1.preview.$post({ json: { template, version } })),
    // A Version never changes.
    staleTime: Infinity,
  });

export const versionsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.versions(workspaceId),
    queryFn: () => call(api(workspaceId).v1.versions.$get()),
  });

/**
 * One email as approving a Publish request would publish it: the request's drafts, as they were
 * when asked.
 */
export const publishRequestPreviewQuery = (
  workspaceId: string,
  requestId: string,
  template: string,
) =>
  queryOptions({
    queryKey: [...queryKeys.publishRequests(workspaceId), requestId, "preview", template],
    queryFn: () =>
      call(
        api(workspaceId).v1["publish-requests"][":requestId"].preview.$post({
          param: { requestId },
          json: { template },
        }),
      ),
  });

/** Publish requests, newest first. Polled, so the sidebar's count shows a new agent request. */
export const publishRequestsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.publishRequests(workspaceId),
    queryFn: () => call(api(workspaceId).v1["publish-requests"].$get({ query: {} })),
    refetchInterval: 30_000,
  });

export const settingsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.settings(workspaceId),
    queryFn: () => call(api(workspaceId).v1.settings.$get()),
  });

/** The Workspace's details, which emails show as `workspace.<key>` (docs/adr/0056). */
export const detailsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.details(workspaceId),
    queryFn: () => call(api(workspaceId).v1.details.$get()),
  });

/** SDK alerts. An empty filter means every Template. */
export const alertsQuery = (workspaceId: string, template: string) =>
  queryOptions({
    queryKey: [...queryKeys.alerts(workspaceId), template],
    queryFn: () =>
      call(api(workspaceId).v1.alerts.$get({ query: { template: template || undefined } })),
    placeholderData: keepPreviousData,
  });

/** The audit log, newest first: every write, or only agents' or people's (`by`). */
export const auditQuery = (workspaceId: string, by: AuditActor | undefined) =>
  queryOptions({
    queryKey: [...queryKeys.audit(workspaceId), by ?? "all"],
    queryFn: () => call(api(workspaceId).v1.audit.$get({ query: by ? { by } : {} })),
    placeholderData: keepPreviousData,
  });

/** The signed-in person's Getting started here: dismissed, and whether they made an email. */
export const gettingStartedQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.gettingStarted(workspaceId),
    queryFn: () => call(api(workspaceId).v1["getting-started"].$get()),
  });

/** How this Workspace sends: its Sending method and Provider connections (Managers). */
export const sendingQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.sending(workspaceId),
    queryFn: () => call(api(workspaceId).v1.sending.$get()),
  });

/**
 * Who this Workspace's emails come from, beside the Brand's sender fields: built-in sending's
 * address and name (every member; sender.ts puts it together with the Brand's).
 */
export const sendsFromQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: [...queryKeys.sending(workspaceId), "from"],
    queryFn: () => call(api(workspaceId).v1.sending.from.$get()),
  });

/** How an Account's Workspaces send unless one chooses its own (its Owners and Admins). */
export const accountSendingQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountSending(accountId),
    queryFn: () => call(api().v1.accounts[":accountId"].sending.$get({ param: { accountId } })),
  });

/** The Account's own domain and its daily cap (docs/adr/0078, its Owners and Admins). */
export const accountSendingDomainQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountSendingDomain(accountId),
    queryFn: () =>
      call(api().v1.accounts[":accountId"].sending.domain.$get({ param: { accountId } })),
  });

/** Who Livery's emails come from, and the Workspace's own domain (docs/adr/0059, Managers). */
export const sendingDomainQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.sendingDomain(workspaceId),
    queryFn: () => call(api(workspaceId).v1.sending.domain.$get()),
  });

/** The Sent log of the last 30 days, or (`test`) the Test inbox, newest first, page by page. */
export const sentQuery = (workspaceId: string, test: boolean) =>
  infiniteQueryOptions({
    queryKey: [...queryKeys.sent(workspaceId), test ? "test" : "sent"],
    queryFn: ({ pageParam }) =>
      call(
        api(workspaceId).v1.sent.$get({
          query: { test: test ? "true" : "false", ...(pageParam ? { before: pageParam } : {}) },
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.before ?? undefined,
    refetchInterval: 30_000,
  });

/** One sent email, with its HTML when it's in the Test inbox. */
export const sentEmailQuery = (workspaceId: string, sentId: string) =>
  queryOptions({
    queryKey: [...queryKeys.sent(workspaceId), "email", sentId],
    queryFn: () => call(api(workspaceId).v1.sent[":sentId"].$get({ param: { sentId } })),
  });

/** The Workspace's Saved sections, with the emails holding each synced (docs/adr/0066). */
/** The Account's Saved sections, for its common emails (docs/adr/0079). */
export const accountSectionsQuery = (accountId: string) =>
  queryOptions({
    queryKey: queryKeys.accountSections(accountId),
    queryFn: async () => {
      const listed = await call(
        api().v1.accounts[":accountId"].sections.$get({ param: { accountId } }),
      );
      setSectionNames(listed.sections);
      return listed;
    },
  });

export const sectionsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.sections(workspaceId),
    queryFn: async () => {
      const listed = await call(api(workspaceId).v1.sections.$get());
      // Change lists name a synced section by its name (pages/design-edits.ts).
      setSectionNames(listed.sections);
      return listed;
    },
  });

/**
 * Whether this Workspace's emails are sent by its own app ("Your app sends"): the app needs a key,
 * so Settings lists Keys even with developer details off. Only Managers can read it.
 */
export function useAppSends(workspaceId: string): boolean {
  const manager = useIsManager(workspaceId);
  const sending = useQuery({ ...sendingQuery(workspaceId), enabled: manager });
  return manager && sending.data?.method === "app";
}
