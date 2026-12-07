/**
 * The auth adapter: the only file that knows Livery runs on Better Auth.
 *
 * Better Auth calls a Workspace an "organization", and its credential table "account". Those
 * words stay in here (glossary-allowlist.txt); everything this module exports speaks Livery:
 * Workspaces, members, roles, send and developer keys. See docs/adr/0010 for how it reaches the
 * database and why most Better Auth endpoints are not served.
 *
 * Livery's Accounts (docs/adr/0048) are its own: Better Auth's adapter only reads them here, in
 * the auth scope, to find a person's Accounts. Livery creates Workspaces itself (workspaces.ts),
 * and invites, changes roles, removes members and makes keys through the adapter rather than
 * Better Auth's endpoints, whose permission checks need a members row that an Account's Owners
 * and Admins don't have.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { apiKey } from "@better-auth/api-key";
import { mcp } from "@better-auth/mcp";
import {
  ASSISTANT_SCOPE,
  apiKeyPrefix,
  isEditorPath,
  isUuid,
  readKeyText,
  type AccountMembership,
  type AccountPerson,
  type AccountRole,
  type AccountWorkspace,
  type ApiKey,
  type CreatedApiKey,
  type Invitation,
  type InvitationLink,
  type InvitationState,
  type KeyKind,
  type KeyMode,
  type KeyScope,
  type Member,
  type ReceivedInvitation,
  type Role,
  SIGN_IN_PROVIDERS,
  type SignInProvider,
  type WorkspaceMembership,
} from "@livery/contract";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { magicLink, organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { authAdapter, type Database } from "../db/client.ts";
import {
  assistantAccessTokens,
  assistantAssertions,
  assistantGrants,
  assistantRefreshTokens,
  assistantResources,
  assistants,
  oauthResources,
} from "../db/assistant-schema.ts";
import {
  accountMembers,
  accounts,
  apiKeys,
  credentials,
  invitations,
  members,
  sessions,
  users,
  verifications,
  workspaces,
} from "../db/schema.ts";
import { createAccount } from "../workspaces.ts";
import { isAccountRole, isRole } from "./roles.ts";

/** Sends the emails auth needs: magic links and invitations. */
export interface Mailer {
  send(mail: { to: string; subject: string; text: string; html?: string }): Promise<void>;
}

/** Someone who can sign in, as Livery's own mail addresses them. */
export interface Person {
  userId: string;
  email: string;
  /** What they gave as their name on signing up (their email's first part by default). */
  name: string;
}

export interface AuthSettings {
  /** Signs session cookies. At least 32 random characters; keep it stable across restarts. */
  secret: string;
  /** The API's public origin, such as https://api.liverymail.com. */
  baseUrl: string;
  /**
   * The editor's public origin, which invitation emails link to. Defaults to `baseUrl`: in
   * production the editor is served on the API's origin (ADR 0017).
   */
  editorUrl?: string;
  mailer: Mailer;
  /**
   * The plan signing up puts a new Account on (docs/adr/0054): Free unless named. The dev API and
   * the tests name one with more Workspaces, defined first with the plan script's `definePlan`.
   */
  newAccountPlan?: string;
  /** Origins (the editor) allowed to call the sign-in endpoints from a browser. */
  trustedOrigins?: string[];
  /** Rate-limits the sign-in endpoints per visitor. Defaults to on in production only. */
  rateLimit?: boolean;
  /**
   * Continue with Google and Continue with GitHub (docs/adr/0115): each provider whose OAuth app
   * is given here is on, and the others' routes refuse.
   */
  signInProviders?: Partial<Record<SignInProvider, SignInApp>>;
}

/** The OAuth app Livery has at a sign-in provider: its ID and secret there. */
export interface SignInApp {
  id: string;
  secret: string;
}

/** A failure Better Auth reported, as an HTTP status and a Livery error body. */
export class AuthError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409;
  readonly code: string;
  constructor(status: AuthError["status"], code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Where a confirmation link opens (routes/email-confirmation.ts): the token is its credential. */
export const EMAIL_CONFIRMATION_PATH = "/v1/email-confirmation";

/** How long a confirmation link works, and how many a person is emailed in an hour. */
const CONFIRMATION_HOURS = 24;
const CONFIRMATIONS_PER_HOUR = 5;

/** Where Better Auth's own endpoints are served. */
export const AUTH_BASE_PATH = "/v1/auth";

/**
 * The OAuth endpoints assistants call (docs/adr/0033). The consent decision is not one of
 * them: the consent screen posts to Livery's own route, which checks the Workspace first.
 */
const OAUTH_PATHS = [
  "/oauth2/authorize",
  "/oauth2/token",
  "/oauth2/register",
  "/oauth2/revoke",
  "/.well-known/oauth-authorization-server",
];

/** The Better Auth endpoints Livery serves. The rest are reached only through Livery routes. */
const SERVED_PATHS = new Set([
  "/sign-up/email",
  "/sign-in/email",
  "/sign-in/magic-link",
  "/magic-link/verify",
  "/sign-out",
  "/get-session",
  ...OAUTH_PATHS,
]);

/** Where a sign-in provider's sign-in starts; served only while one is on (docs/adr/0115). */
const SOCIAL_SIGN_IN_PATH = "/sign-in/social";

/** Where a sign-in provider sends the browser back, which its OAuth app registers. */
function providerCallbackPath(provider: SignInProvider): string {
  return `/callback/${provider}`;
}

/** What the editor sends to start a provider's sign-in; anything else is refused. */
const SOCIAL_SIGN_IN_FIELDS = new Set([
  "provider",
  "callbackURL",
  "newUserCallbackURL",
  "errorCallbackURL",
  "disableRedirect",
]);

/** Where the MCP server is served (#35); its URL is the resource tokens are issued for. */
export const MCP_PATH = "/mcp";
const PROTECTED_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";

/**
 * The discovery documents, served at the origin's root. RFC 8414 inserts the issuer's path
 * (`/v1/auth`) after the well-known prefix; RFC 9728 inserts the resource's path (`/mcp`).
 */
const DISCOVERY_PATHS = new Set([
  `/.well-known/oauth-authorization-server${AUTH_BASE_PATH}`,
  PROTECTED_RESOURCE_METADATA_PATH,
  `${PROTECTED_RESOURCE_METADATA_PATH}${MCP_PATH}`,
]);

/** The protected resource an MCP server serves, as RFC 9728 and the MCP spec name it. */
export interface ProtectedResource {
  /** The canonical URI of Livery's MCP server: the `resource` (and audience) of its tokens. */
  resource: string;
  /** Where its RFC 9728 metadata is: the `resource_metadata` of a 401's WWW-Authenticate. */
  metadataUrl: string;
  /** The scope a token needs; a challenge's `scope`. */
  scope: string;
}

export function protectedResource(baseUrl: string): ProtectedResource {
  return {
    resource: new URL(MCP_PATH, baseUrl).href,
    metadataUrl: new URL(`${PROTECTED_RESOURCE_METADATA_PATH}${MCP_PATH}`, baseUrl).href,
    scope: ASSISTANT_SCOPE,
  };
}

/** Access tokens last an hour; refresh tokens, which rotate on every use, 30 days. */
const ACCESS_TOKEN_SECONDS = 60 * 60;
const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;
/** Recognisable prefixes (secret scanners, and `verifyAssistantToken` skips anything else). */
const ASSISTANT_ACCESS_TOKEN_PREFIX = "lv_at_";
const ASSISTANT_REFRESH_TOKEN_PREFIX = "lv_rt_";
/** A grant's `lastUsedAt` is written at most this often, not on every request. */
const LAST_USED_RESOLUTION_MS = 60_000;

/** OAuth's tokens are stored as SHA-256, base64url (the plugin's default, made explicit here). */
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * https, or http on a loopback address: an assistant's redirect URIs (native apps, RFC 8252) and
 * the browser origins that may call `/mcp` (remote-mcp.ts).
 */
export function isHttpsOrLoopback(url: URL): boolean {
  return (
    url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
  );
}

/**
 * Only https redirect URIs, or http on a loopback address (native apps, RFC 8252), may be
 * registered. Custom schemes and plain http elsewhere are refused.
 */
function isAllowedRedirectUri(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || uri.includes("#") || url.username || url.password) return false;
  return isHttpsOrLoopback(url);
}

/** The Workspace the consent screen chose, while Livery's consent route hands it to Better Auth. */
const consentWorkspace = new AsyncLocalStorage<string>();

/**
 * Livery's own field on a grant (`lastUsedAt`). Better Auth merges plugin schemas per model, so
 * this adds the field without touching oauth-provider's.
 */
const assistantActivity = {
  id: "livery-assistants",
  schema: {
    oauthConsent: {
      modelName: "assistant_grants",
      fields: { lastUsedAt: { type: "date", required: false } },
    },
  },
} satisfies BetterAuthPlugin;

export interface VerifiedKey {
  keyId: string;
  kind: KeyKind;
  mode: KeyMode;
  scope: KeyScope;
  /** The Workspace a Workspace key works in; undefined for an Account key. */
  workspaceId: string | undefined;
  /** The Account the key belongs to: its own, or its Workspace's. */
  accountId: string;
  /** The member (or, for an Account key, the Account membership) a developer key belongs to. */
  memberId: string | undefined;
}

/** Where a key belongs, to make or find one: a Workspace, or a whole Account. */
export type KeyPlace = { workspaceId: string } | { accountId: string };

export interface SignedInUser {
  userId: string;
  email: string;
}

/** An assistant's valid access token: who granted it, for which Workspace (docs/adr/0033). */
export interface VerifiedAssistantToken {
  /** The grant (consent) it came from; revoking that stops the token at once. */
  grantId: string;
  userId: string;
  workspaceId: string;
  /** The assistant's OAuth client ID and the name it registered with. */
  assistantId: string;
  assistantName: string;
  scopes: string[];
  expiresAt: Date;
}

/** One of a person's grants, for the "Connected assistants" page. */
export interface AssistantGrant {
  grantId: string;
  assistantName: string;
  workspaceId: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

/** Livery's view of auth. `headers` carry the signed-in person's session cookie. */
export interface Auth {
  /**
   * Serves the sign-up, sign-in, magic link, sign-out and session endpoints. Someone signing up
   * with no invitation waiting gets an Account and a first Workspace (`createAccount`).
   */
  handle(request: Request): Promise<Response>;
  /** The sign-in providers that are on (docs/adr/0115), in the order the editor shows them. */
  signInProviders(): SignInProvider[];
  signedInUser(headers: Headers): Promise<SignedInUser | undefined>;
  verifyKey(key: string): Promise<VerifiedKey | undefined>;
  /**
   * The Workspace's Members, oldest first, after its Account's Owners and Admins, who act as
   * Managers here (`accountRole` set).
   */
  listMembers(workspaceId: string): Promise<Member[]>;
  /**
   * Who may publish in the Workspace, as people (for notifications, docs/adr/0065): its own
   * Managers, and its Account's Owners and Admins (`accountRole` set), each once.
   */
  listManagers(workspaceId: string): Promise<(Person & { accountRole: AccountRole | null })[]>;
  /** People by user ID; IDs of nobody are left out. */
  findPeople(userIds: readonly string[]): Promise<Person[]>;
  /**
   * A person's sign-in email, and whether it's proven: an emailed link sets that (a sign-in link,
   * or the confirmation link opened where they're signed in, docs/adr/0086), and a
   * password sign-up doesn't (docs/adr/0071).
   */
  signInEmail(userId: string): Promise<{ email: string; verified: boolean } | undefined>;
  /**
   * Whether one of the Account's Owners or Admins has proven their sign-in email (docs/adr/0071):
   * built-in sending sends for an Account's keys only then.
   */
  accountProven(accountId: string): Promise<boolean>;
  /**
   * The Workspace's people (`listMembers`) whose sign-in email is proven: a test goes to them
   * with nothing more to confirm (docs/adr/0086).
   */
  provenPeople(workspaceId: string): Promise<{ email: string; name?: string }[]>;
  /**
   * Marks the sign-in email of `email`'s person proven, as an emailed sign-in link would, but
   * keeps their password. Only the dev API calls it, for the people it seeds (docs/adr/0071); no
   * route does. False if nobody signed up with `email`.
   */
  proveEmail(email: string): Promise<boolean>;
  /**
   * Emails the person the link that confirms their sign-in email (docs/adr/0086), unless it's
   * proven already (`confirmed`) or they were sent 5 in the last hour (`limited`, with the
   * seconds to wait). `redirect` is the editor page the link lands on.
   */
  sendEmailConfirmation(
    userId: string,
    redirect?: string,
  ): Promise<
    | { outcome: "sent" | "confirmed"; email: string }
    | { outcome: "limited"; retryAfter: number }
    | undefined
  >;
  /**
   * Opens a confirmation link: proves the address when the browser (`headers`) is signed in as
   * the person the link was made for, and keeps their password and sessions. Anyone else's
   * opening proves nothing (`sign_in`), so a stranger who gets the email of someone who signed
   * up under their address can't prove it for them.
   */
  confirmEmail(
    headers: Headers,
    token: string,
  ): Promise<
    | { outcome: "confirmed"; redirect: string }
    | { outcome: "sign_in"; email: string; signIn: string }
    | { outcome: "invalid" }
  >;
  /**
   * The Workspaces a person works in, by name, with their Role in each: as a Member, or as a
   * Manager of every Workspace of an Account they own or administer.
   */
  listWorkspaces(userId: string): Promise<WorkspaceMembership[]>;
  /** The Accounts a person is an Owner or Admin of, by name. */
  listAccounts(userId: string): Promise<AccountMembership[]>;
  /** The Account's Workspaces by name, with how many Members each has. */
  listAccountWorkspaces(accountId: string): Promise<AccountWorkspace[]>;
  /** Everyone with a place in the Account (contract `AccountPerson`), Owners then Admins first. */
  listAccountPeople(accountId: string): Promise<AccountPerson[]>;
  /** The Account's Owners: who hears of its plan and its paused sending. */
  listAccountOwners(accountId: string): Promise<AccountPerson[]>;
  /**
   * Invites `invitee` to `workspaceId` and emails them the link. 400 if they're a Member already,
   * invited already, or an Owner or Admin of its Account. The caller has checked the inviter may.
   */
  invite(
    inviter: { userId: string },
    workspaceId: string,
    invitee: { email: string; role: Role; accountRole?: "admin" },
  ): Promise<Invitation>;
  /** Invitations still waiting to be accepted, oldest first. */
  listInvitations(workspaceId: string): Promise<Invitation[]>;
  /** Cancels one of `workspaceId`'s pending invitations; 404 if it has no such invitation. */
  cancelInvitation(workspaceId: string, invitationId: string): Promise<void>;
  /**
   * Sends one of `workspaceId`'s pending invitations again: a new one, same email, role and
   * Account role, is emailed, and then the old one is cancelled (its link stops working). If the
   * email can't be sent the old one stays as it was. 404 if none such waits; 403 for an Account
   * admin's invitation unless the inviter has an Account role (`inAccount`).
   */
  resendInvitation(
    inviter: { userId: string; inAccount: boolean },
    workspaceId: string,
    invitationId: string,
  ): Promise<Invitation>;
  /**
   * A pending invitation, for the signed-in person it was sent to, before they accept it. Under
   * the same rules as accepting: 404 unless pending and unexpired, 403 unless their verified
   * email is the invitation's.
   */
  getInvitation(headers: Headers, invitationId: string): Promise<ReceivedInvitation>;
  /**
   * An invitation, read by whoever holds its email's link (`token`), in any state, signed in or
   * not (docs/adr/0075). 404 for an unknown invitation or a token that isn't its own.
   */
  openInvitation(headers: Headers, invitationId: string, token: string): Promise<InvitationLink>;
  /**
   * Joins the invitee to the invitation's Workspace with its email's link (`token`), in one
   * step (docs/adr/0075). The token proves the mailbox as an emailed sign-in link does, and is
   * redeemed as one: someone with no sign-in gets one (with `name`) and an empty Account; an
   * unproven person's password and sessions go. Unless this browser is already signed in as the
   * proven invitee, it's signed in as them: `cookies` are the session's Set-Cookie headers, and
   * whoever else was signed in here is signed out. 404 for a wrong token; 409 once it's used,
   * cancelled or expired; 400 `name_required` for a new person with no name.
   */
  joinInvitation(
    headers: Headers,
    invitationId: string,
    input: { token: string; name?: string },
  ): Promise<{ member: Member & { workspaceId: string }; userId: string; cookies: string[] }>;
  /** Every pending, unexpired invitation to the Account's Workspaces, oldest first. */
  listAccountInvitations(
    accountId: string,
  ): Promise<(Invitation & { workspaceId: string; inviter: string })[]>;
  acceptInvitation(
    headers: Headers,
    invitationId: string,
  ): Promise<Member & { workspaceId: string }>;
  /** 404 unless `memberId` is one of the Workspace's own Members. */
  updateMemberRole(workspaceId: string, memberId: string, role: Role): Promise<Member>;
  /** 404 unless `memberId` is one of the Workspace's own Members. */
  removeMember(workspaceId: string, memberId: string): Promise<void>;
  /**
   * Makes a key (docs/adr/0055). A developer key names its `owner`: the member, or for an Account
   * key the Account membership, and the person. The caller has checked who may.
   */
  createKey(input: {
    place: KeyPlace;
    kind: KeyKind;
    mode: KeyMode;
    name: string;
    owner: { memberId: string; userId: string } | undefined;
  }): Promise<CreatedApiKey>;
  /**
   * A Workspace's own keys, oldest first; or every key in an Account, its Account keys first and
   * then its Workspaces' keys, each oldest first. Never the secrets.
   */
  listKeys(place: KeyPlace): Promise<ApiKey[]>;
  /** Deletes one of the place's keys (any in an Account); it stops working at once. */
  revokeKey(place: KeyPlace, keyId: string): Promise<void>;
  /**
   * Replaces one of the place's keys with a new one of the same kind, mode, scope, name and
   * owner, and deletes the old one. Undefined if the place has no such key. A developer key is
   * rotated only by its own person (`byUserId`): the new secret acts as them, so anyone else
   * holding it could act as them (403 `not_your_key`). Anyone who may manage it can revoke it.
   */
  rotateKey(place: KeyPlace, keyId: string, byUserId: string): Promise<CreatedApiKey | undefined>;
  /**
   * The assistant behind a consent screen's signed query, and where it returns to. 400 if the
   * query isn't one the authorization server signed, or has expired.
   */
  assistantConsentRequest(
    oauthQuery: string,
  ): Promise<{ assistantName: string; redirectHost: string }>;
  /**
   * Hands the signed-in person's decision to the authorization server and returns where to send
   * the browser. Approving binds the grant to `workspaceId`, which the caller has checked the
   * person belongs to.
   */
  decideAssistantConsent(
    request: Request,
    oauthQuery: string,
    decision: { approve: true; workspaceId: string } | { approve: false },
  ): Promise<string>;
  /** A person's grants, newest first. */
  listAssistantGrants(userId: string): Promise<AssistantGrant[]>;
  /**
   * Deletes one of a person's grants with every access and refresh token it issued; they stop
   * working at once. False if they have no such grant.
   */
  revokeAssistantGrant(userId: string, grantId: string): Promise<boolean>;
  /**
   * Verifies an assistant's access token (`lv_at_…`) for Livery's MCP server: unexpired, not
   * revoked, issued for `/mcp`, and its grant still there. Stamps the grant's `lastUsedAt`.
   * Whether the person is still a Member, and their Role, is the caller's to check.
   */
  verifyAssistantToken(token: string): Promise<VerifiedAssistantToken | undefined>;
}

/**
 * The Workspace Roles, as Better Auth's organization plugin needs them declared. Livery calls
 * none of its permission-checked endpoints (accepting an invitation checks none), so they grant
 * nothing: Livery's own roles.ts decides.
 */
const accessControl = createAccessControl({ member: ["create"] } as const);

const roles = {
  manager: accessControl.newRole({}),
  editor: accessControl.newRole({}),
  viewer: accessControl.newRole({}),
} satisfies Record<Role, unknown>;

const SEND_KEY_PERMISSIONS = { bundle: ["read"], alert: ["create"] };

/** An invitation's link works for 48 hours. */
const INVITATION_SECONDS = 48 * 60 * 60;

/**
 * Livery's Account tables, declared to Better Auth so its adapter can read them in the auth
 * scope (a person's Accounts span Accounts, which `withAccount()` can't). Nothing in Better Auth
 * uses them.
 */
const liveryAccounts = {
  id: "livery-accounts",
  schema: {
    liveryAccount: {
      modelName: "accounts",
      fields: {
        name: { type: "string", required: true },
        plan: { type: "string", required: true },
        createdAt: { type: "date", required: true },
      },
    },
    accountMember: {
      modelName: "account_members",
      fields: {
        accountId: { type: "string", required: true },
        userId: { type: "string", required: true },
        role: { type: "string", required: true },
        createdAt: { type: "date", required: true },
      },
    },
  },
} satisfies BetterAuthPlugin;

/** The people a request signed up, while `handle()` serves it, so it can give each an Account. */
const signUps = new AsyncLocalStorage<{ userId: string; email: string; name: string }[]>();

/**
 * Set while joining by an invitation's link (docs/adr/0075) mints a sign-in link for the
 * invitee: the link's token lands here instead of in an email, and is redeemed at once.
 */
const mintedLinks = new AsyncLocalStorage<{ token?: string }>();

/** The secret an invitation email's link carries after `#`, and the hash stored for it. */
function invitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashInvitationToken(token) };
}

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Whether `token` is the one whose hash is `tokenHash`, in constant time. */
function tokenMatches(token: string, tokenHash: string | null | undefined): boolean {
  if (!tokenHash) return false;
  const given = Buffer.from(hashInvitationToken(token), "hex");
  const stored = Buffer.from(tokenHash, "hex");
  return given.length === stored.length && timingSafeEqual(given, stored);
}

/** 64 letters, as Better Auth's own key generator makes them. */
function keySecret(): string {
  const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return Array.from({ length: 64 }, () => letters[randomInt(letters.length)]).join("");
}

/**
 * Each key is created with its mode, kind and Workspace or Account in the prefix
 * (`lv_live_send_<workspace id>_`), so the SDK knows which Workspace's bundles to accept from a
 * Workspace key alone (ADR 0014, ADR 0055). Each kind is a Better Auth configuration.
 */
const MAX_PREFIX_LENGTH = apiKeyPrefix({ mode: "live", kind: "developer" }, randomUUID()).length;

/**
 * The key fields Livery adds to Better Auth's: what kind, mode and scope a key is, and the
 * Workspace and Account it belongs to (Better Auth's `referenceId` is the scope's ID).
 */
const liveryKeys = {
  id: "livery-keys",
  schema: {
    apikey: {
      modelName: "api_keys",
      fields: {
        kind: { type: "string", required: true },
        mode: { type: "string", required: true },
        scope: { type: "string", required: true },
        workspaceId: { type: "string", required: false },
        accountId: { type: "string", required: true },
      },
    },
  },
} satisfies BetterAuthPlugin;

/** An `api_keys` row as Better Auth's adapter reads it. */
interface KeyRow {
  id: string;
  configId: string;
  kind: string;
  mode: string;
  scope: string;
  workspaceId: string | null;
  accountId: string;
  name: string | null;
  start: string | null;
  metadata: unknown;
  createdAt: Date | string;
  lastRequest: Date | string | null;
}

function isKeyRow(row: KeyRow): row is KeyRow & { kind: KeyKind; mode: KeyMode; scope: KeyScope } {
  return (
    (row.kind === "send" || row.kind === "developer") &&
    (row.mode === "live" || row.mode === "test") &&
    (row.scope === "account" || row.scope === "workspace")
  );
}

/** What a provider's sign-in row holds of its tokens: nothing (docs/adr/0115). */
const NO_PROVIDER_TOKENS = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
};

/** A provider's profile picture isn't kept: Livery shows none. */
function noPicture() {
  return { image: undefined };
}

/**
 * Better Auth's social providers for the sign-in providers that are on, asking each for the
 * person's email and profile only: Google's `openid email profile`, GitHub's `read:user
 * user:email` (Better Auth's defaults, named here so they can't grow unseen).
 */
function socialProviders(apps: Partial<Record<SignInProvider, SignInApp>>) {
  return {
    ...(apps.google && {
      google: {
        clientId: apps.google.id,
        clientSecret: apps.google.secret,
        disableDefaultScope: true,
        scope: ["openid", "email", "profile"],
        // Asks which Google account each time, so a shared browser doesn't pick one silently.
        prompt: "select_account" as const,
        mapProfileToUser: noPicture,
      },
    }),
    ...(apps.github && {
      github: {
        clientId: apps.github.id,
        clientSecret: apps.github.secret,
        disableDefaultScope: true,
        scope: ["read:user", "user:email"],
        mapProfileToUser: noPicture,
      },
    }),
  };
}

function createBetterAuth(db: Database, settings: AuthSettings) {
  return betterAuth({
    secret: settings.secret,
    baseURL: settings.baseUrl,
    basePath: AUTH_BASE_PATH,
    trustedOrigins: [settings.baseUrl, ...(settings.trustedOrigins ?? [])],
    telemetry: { enabled: false },
    database: authAdapter(db, {
      users,
      sessions,
      credentials,
      verifications,
      workspaces,
      members,
      invitations,
      accounts,
      account_members: accountMembers,
      api_keys: apiKeys,
      assistants,
      oauth_resources: oauthResources,
      assistant_resources: assistantResources,
      assistant_grants: assistantGrants,
      assistant_refresh_tokens: assistantRefreshTokens,
      assistant_access_tokens: assistantAccessTokens,
      assistant_assertions: assistantAssertions,
    }),
    session: { modelName: "sessions" },
    account: {
      modelName: "credentials",
      fields: { accountId: "providerUserId" },
      // A sign-in provider's sign-in meets a person with its email (docs/adr/0115): it joins
      // them only when the provider verified the email (no provider is trusted without that)
      // and Livery has it proven too. Better Auth refuses the rest as `account_not_linked`, so a
      // password sign-up under someone else's address never gets their Google or GitHub.
      accountLinking: {
        enabled: true,
        trustedProviders: [],
        requireLocalEmailVerified: true,
        allowDifferentEmails: false,
        updateUserInfoOnLink: false,
      },
      // Livery never calls a provider's API after sign-in: their tokens aren't kept (below), and
      // signing in again writes none.
      updateAccountOnSignIn: false,
    },
    verification: { modelName: "verifications" },
    emailAndPassword: { enabled: true },
    socialProviders: socialProviders(settings.signInProviders ?? {}),
    user: {
      modelName: "users",
      // A provider's email it hasn't verified proves nothing (docs/adr/0115): it signs nobody up,
      // signs nobody in and joins nobody.
      validateUserInfo: ({ user, source }) =>
        source.method !== "oauth" || user.emailVerified
          ? undefined
          : {
              error: "email_not_verified",
              errorDescription: "The provider hasn't verified this email address.",
            },
    },
    databaseHooks: {
      user: {
        create: {
          // Noted, not acted on: this runs inside the adapter's transaction, and the Account is
          // written in transactions of its own once the request is served (`handle()`).
          after: async (user) => {
            signUps.getStore()?.push({ userId: user.id, email: user.email, name: user.name });
          },
        },
      },
      account: {
        create: {
          // A provider's sign-in is kept as who the person is there (its ID), never its tokens.
          before: async (row) =>
            row.providerId === "credential"
              ? undefined
              : { data: { ...row, ...NO_PROVIDER_TOKENS } },
        },
      },
    },
    ...(settings.rateLimit === undefined ? {} : { rateLimit: { enabled: settings.rateLimit } }),
    advanced: {
      // Fly's proxy sets Fly-Client-IP to the visitor's address and overwrites any a visitor
      // sends. X-Forwarded-For lists every hop, which Better Auth won't trust, so without this
      // the sign-in rate limit puts every visitor in one shared bucket.
      ipAddress: { ipAddressHeaders: ["fly-client-ip"] },
      cookiePrefix: "livery",
      database: { generateId: "uuid" },
    },
    plugins: [
      magicLink({
        storeToken: "hashed",
        sendMagicLink: async ({ email, url, token }) => {
          // An invitation's join redeems the link in-process: nothing is emailed (docs/adr/0075).
          const minted = mintedLinks.getStore();
          if (minted) {
            minted.token = token;
            return;
          }
          await settings.mailer.send({
            to: email,
            subject: "Sign in to Livery",
            text: `Sign in to Livery: ${url}\n\nThe link works once and expires in 5 minutes.`,
          });
        },
      }),
      organization({
        ac: accessControl,
        roles,
        creatorRole: "manager",
        // A password sign-up proves nothing about the email; a magic link does.
        requireEmailVerificationOnInvitation: true,
        sendInvitationEmail: async ({ id, email, role, organization: workspace, inviter }) => {
          const link = new URL(`/invitations/${id}`, settings.editorUrl ?? settings.baseUrl);
          await settings.mailer.send({
            to: email,
            subject: `Join ${workspace.name} on Livery`,
            text:
              `${inviter.user.email} invited you to ${workspace.name} as ${role}.\n\n` +
              `Accept the invitation: ${link.href}\n\n` +
              `Sign in as ${email} to accept it. The link expires in 48 hours.`,
          });
        },
        schema: {
          session: { fields: { activeOrganizationId: "activeWorkspaceId" } },
          organization: {
            modelName: "workspaces",
            additionalFields: { accountId: { type: "string", required: false, input: false } },
          },
          member: { modelName: "members", fields: { organizationId: "workspaceId" } },
          invitation: {
            modelName: "invitations",
            fields: { organizationId: "workspaceId" },
            additionalFields: {
              tokenHash: { type: "string", required: false, input: false },
              accountRole: { type: "string", required: false, input: false },
            },
          },
        },
      }),
      apiKey(
        [
          {
            configId: "send",
            references: "organization",
            defaultPrefix: "lv_live_send_",
            maximumPrefixLength: MAX_PREFIX_LENGTH,
            rateLimit: { enabled: false },
            permissions: { defaultPermissions: SEND_KEY_PERMISSIONS },
          },
          {
            configId: "developer",
            references: "organization",
            defaultPrefix: "lv_live_developer_",
            maximumPrefixLength: MAX_PREFIX_LENGTH,
            enableMetadata: true,
            rateLimit: { enabled: false },
          },
        ],
        { schema: { apikey: { modelName: "api_keys", fields: { referenceId: "scopeId" } } } },
      ),
      liveryKeys,
      assistantServer(settings),
      assistantActivity,
      liveryAccounts,
    ],
  });
}

/**
 * The OAuth 2.1 authorization server for MCP assistants (docs/adr/0033): authorization code with
 * PKCE (S256 only), open dynamic client registration, exact redirect URIs, opaque access tokens
 * of an hour bound to `/mcp`, and rotating refresh tokens. Consent is always asked, and the
 * grant is bound to the Workspace chosen on the consent screen (`consentReferenceId`).
 */
function assistantServer(settings: AuthSettings) {
  const consentPage = new URL("/oauth/consent", settings.editorUrl ?? settings.baseUrl).href;
  const grant = { referenceId: "workspaceId" };
  return mcp({
    resource: protectedResource(settings.baseUrl).resource,
    // Signed out, the consent page sends the person to sign in and back.
    loginPage: consentPage,
    consentPage,
    scopes: [ASSISTANT_SCOPE, "offline_access"],
    grantTypes: ["authorization_code", "refresh_token"],
    // Opaque tokens, looked up on every request, so revoking a grant stops them at once.
    disableJwtPlugin: true,
    accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
    refreshTokenExpiresIn: REFRESH_TOKEN_SECONDS,
    storeTokens: { hash: hashToken },
    prefix: {
      opaqueAccessToken: ASSISTANT_ACCESS_TOKEN_PREFIX,
      refreshToken: ASSISTANT_REFRESH_TOKEN_PREFIX,
    },
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    clientRegistrationDefaultApplicationType: "infer",
    // Lets the consent route read the assistant's name, for a query the server signed.
    allowPublicClientPrelogin: true,
    // Exactly a registered URI: no loopback port wildcard.
    validateRedirectUri: (uri, registered) => registered.includes(uri),
    postLogin: {
      page: consentPage,
      shouldRedirect: () => false,
      // Unset while the browser authorizes, so no stored consent matches and the consent screen
      // shows; set to the chosen Workspace while Livery's consent route approves.
      consentReferenceId: () => consentWorkspace.getStore() || undefined,
    },
    schema: {
      oauthClient: { modelName: "assistants" },
      oauthResource: { modelName: "oauth_resources" },
      oauthClientResource: { modelName: "assistant_resources" },
      oauthConsent: { modelName: "assistant_grants", fields: grant },
      oauthRefreshToken: { modelName: "assistant_refresh_tokens", fields: grant },
      oauthAccessToken: { modelName: "assistant_access_tokens", fields: grant },
      oauthClientAssertion: { modelName: "assistant_assertions" },
    },
  });
}

function toRole(role: string): Role {
  if (!isRole(role)) throw new Error(`Unknown role "${role}"`);
  return role;
}

/** The Account's people list Owners first, then Admins, then everyone else. */
function peopleRank(person: AccountPerson): number {
  return person.accountRole === "owner" ? 0 : person.accountRole === "admin" ? 1 : 2;
}

function toAccountRole(role: string): AccountRole {
  if (!isAccountRole(role)) throw new Error(`Unknown Account role "${role}"`);
  return role;
}

/**
 * The member a developer key belongs to, and the person when it says, from its metadata. Better
 * Auth hands metadata back parsed from its own endpoints and as stored JSON text from the
 * adapter, so this takes either.
 */
function ownerOf(metadata: unknown): { memberId: string | null; userId: string | null } {
  const parsed: unknown = typeof metadata === "string" ? JSON.parse(metadata) : metadata;
  if (typeof parsed !== "object" || parsed === null) return { memberId: null, userId: null };
  const field = (name: string) => {
    const value = (parsed as Record<string, unknown>)[name];
    return typeof value === "string" ? value : null;
  };
  return { memberId: field("memberId"), userId: field("userId") };
}

/** The keys of a Workspace, or every key of an Account, as an adapter `where`. */
function placeFilter(place: KeyPlace) {
  return "workspaceId" in place
    ? { field: "workspaceId", value: place.workspaceId }
    : { field: "accountId", value: place.accountId };
}

function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

/** A Role as an invitation says it: "as a Manager". */
const ROLE_ARTICLES: Record<Role, string> = {
  manager: "a Manager",
  editor: "an Editor",
  viewer: "a Viewer",
};

/**
 * Who someone is, as an invitation names them: "Ana Ruiz (ana@stayline.com)", or the email
 * alone when they gave no name of their own (signing up without one names them after it).
 */
function personName(person: { email: string; name: string }): string {
  const name = person.name.trim();
  return name && name !== person.email.split("@")[0] ? `${name} (${person.email})` : person.email;
}

/** How many of `rows` each Workspace has. */
function perWorkspace(rows: { organizationId: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.organizationId, (counts.get(row.organizationId) ?? 0) + 1);
  return counts;
}

/** Where an invitation row stands (Better Auth spells it "canceled"). */
function invitationState(row: { status: string; expiresAt: Date | string }): InvitationState {
  if (row.status === "accepted") return "accepted";
  if (row.status !== "pending") return "cancelled";
  return new Date(row.expiresAt) > new Date() ? "pending" : "expired";
}

/** The refusal to join by a link that can't be used any more. */
function closedInvitation(state: Exclude<InvitationState, "pending">): AuthError {
  const messages = {
    accepted: "This invitation was already used.",
    cancelled: "This invitation was cancelled.",
    expired: "This invitation has expired.",
  };
  return new AuthError(409, `invitation_${state}`, messages[state]);
}

function toInvitation(row: {
  id: string;
  email: string;
  role: string;
  accountRole?: string | null;
  expiresAt: Date | string;
}): Invitation {
  return {
    invitationId: row.id,
    email: row.email,
    role: toRole(row.role),
    ...(row.accountRole === "admin" && { accountRole: "admin" as const }),
    expiresAt: new Date(row.expiresAt).toISOString(),
  };
}

/**
 * Better Auth throws `APIError`s with an HTTP status and a body; anything else is a bug. Its
 * messages speak of users and organizations; `messages` replaces them by Better Auth's error
 * code, and any other mention of an organization reads "Workspace" (GLOSSARY.md).
 */
async function translateErrors<T>(
  fn: () => Promise<T>,
  messages: Record<string, string> = {},
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "APIError") throw error;
    const { statusCode, body } = error as Error & {
      statusCode?: number;
      body?: { code?: string; message?: string };
    };
    const message =
      (body?.code ? messages[body.code] : undefined) ??
      (body?.message ?? error.message).replace(/\borganizations?\b/gi, "Workspace");
    switch (statusCode) {
      case 400:
        throw new AuthError(400, "invalid_request", message);
      case 401:
        throw new AuthError(401, "unauthorized", message);
      case 403:
        throw new AuthError(403, "forbidden", message);
      case 404:
        throw new AuthError(404, "not_found", message);
      default:
        throw error;
    }
  }
}

/** The refusal of a password for a person who has none, shaped like Better Auth's own. */
function linksOnly(): Response {
  return Response.json(
    {
      code: "SIGNS_IN_WITH_LINKS",
      message:
        "This email address signs in with emailed links, so it has no password. Ask for a sign-in link instead.",
    },
    { status: 401 },
  );
}

/** A consent screen opened from a query the server didn't sign, or opened too late. */
function expiredConsent(): AuthError {
  return new AuthError(
    400,
    "consent_expired",
    "This request to connect an assistant has expired or was changed. Start connecting from the assistant again.",
  );
}

/** OAuth endpoints a browser-based assistant may call from its own origin (no cookies). */
const CROSS_ORIGIN_PATHS = new Set([
  "/oauth2/token",
  "/oauth2/revoke",
  "/.well-known/oauth-authorization-server",
]);

/**
 * Lets any origin read the discovery documents and call the token, registration and revocation
 * endpoints. No credentials: these take client credentials or tokens, never the session cookie.
 */
async function withCors(request: Request, respond: () => Promise<Response>): Promise<Response> {
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
    "access-control-max-age": "600",
  };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const response = await respond();
  const withHeaders = new Response(response.body, response);
  for (const [name, value] of Object.entries(headers)) withHeaders.headers.set(name, value);
  return withHeaders;
}

export function createAuth(db: Database, settings: AuthSettings): Auth {
  const auth = createBetterAuth(db, settings);
  const providersOn = SIGN_IN_PROVIDERS.filter((provider) => settings.signInProviders?.[provider]);
  const servedPaths = new Set([
    ...SERVED_PATHS,
    ...(providersOn.length ? [SOCIAL_SIGN_IN_PATH] : []),
    ...providersOn.map(providerCallbackPath),
  ]);

  /**
   * Refuses starting a provider's sign-in for a provider that's off, and with anything but what
   * the editor sends: Better Auth would also take an ID token minted elsewhere (`idToken`) or
   * more scopes (`scopes`), neither of which Livery uses.
   */
  async function refuseSocialSignIn(request: Request): Promise<Response | undefined> {
    const body: unknown = await request
      .clone()
      .json()
      .catch(() => undefined);
    if (typeof body !== "object" || body === null) {
      return Response.json(
        { code: "invalid_request", message: "Name the provider to continue with" },
        { status: 400 },
      );
    }
    const provider = (body as { provider?: unknown }).provider;
    if (!providersOn.some((on) => on === provider)) {
      return Response.json(
        { code: "provider_off", message: "Signing in with that provider is off here" },
        { status: 404 },
      );
    }
    const extra = Object.keys(body).find((field) => !SOCIAL_SIGN_IN_FIELDS.has(field));
    if (extra) {
      return Response.json(
        { code: "invalid_request", message: `Signing in with a provider takes no ${extra}` },
        { status: 400 },
      );
    }
    return undefined;
  }

  /**
   * Whether `email` is a person with no password: they signed up with a magic link, or one
   * cleared their password (ADR 0024). A wrong-password refusal then says to ask for a link.
   * (Signing up already tells anyone whether an address is signed up.)
   */
  async function signsInWithLinks(email: string): Promise<boolean> {
    const context = await auth.$context;
    const person = await context.adapter.findOne<{ id: string }>({
      model: "user",
      where: [{ field: "email", value: email.toLowerCase() }],
    });
    if (!person) return false;
    const withPassword = await context.adapter.findOne<{ id: string }>({
      model: "account",
      where: [
        { field: "userId", value: person.id },
        { field: "providerId", value: "credential" },
      ],
    });
    return !withPassword;
  }

  /** The Owners and Admins of an Account, oldest first. */
  async function accountMembersOf(accountId: string) {
    const context = await auth.$context;
    return context.adapter.findMany<{ id: string; userId: string; role: string }>({
      model: "accountMember",
      where: [{ field: "accountId", value: accountId }],
      sortBy: { field: "createdAt", direction: "asc" },
    });
  }

  /**
   * Makes `userId` an Admin of the Account of `workspaceId`, as their invitation said
   * (docs/adr/0087). Someone with an Account role there already keeps it.
   */
  async function makeAccountAdmin(workspaceId: string, userId: string): Promise<void> {
    const context = await auth.$context;
    const workspace = await context.adapter.findOne<{ accountId: string }>({
      model: "organization",
      where: [{ field: "id", value: workspaceId }],
    });
    if (!workspace) return;
    if ((await accountMembersOf(workspace.accountId)).some((row) => row.userId === userId)) return;
    await context.adapter.create({
      model: "accountMember",
      data: { accountId: workspace.accountId, userId, role: "admin", createdAt: new Date() },
    });
  }

  /**
   * Refuses an Account admin's invitation whose sender has no Account role any more
   * (docs/adr/0087): only the Account's Owners and Admins make an Admin, so an invitation they
   * sent stops making one when they stop being one.
   */
  async function checkInviterStillManages(
    row: { organizationId: string; inviterId: string; accountRole?: string | null },
    refusal: { status: 403; code: "forbidden" } | { status: 409; code: "invitation_cancelled" },
  ): Promise<void> {
    if (row.accountRole !== "admin") return;
    const context = await auth.$context;
    const workspace = await context.adapter.findOne<{ accountId: string }>({
      model: "organization",
      where: [{ field: "id", value: row.organizationId }],
    });
    const managers = workspace ? await accountMembersOf(workspace.accountId) : [];
    if (managers.some((manager) => manager.userId === row.inviterId)) return;
    throw new AuthError(
      refusal.status,
      refusal.code,
      "This invitation would make you an account admin, but the person who sent it no longer " +
        "manages the account. Ask the account's owner for a new invitation.",
    );
  }

  /** People's emails, by user ID. */
  async function emailsOf(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const context = await auth.$context;
    const people = await context.adapter.findMany<{ id: string; email: string }>({
      model: "user",
      where: [{ field: "id", operator: "in", value: [...new Set(userIds)] }],
    });
    return new Map(people.map((person) => [person.id, person.email]));
  }

  /**
   * Each person's name as they gave it, by user ID: only a real one (not empty, not their email
   * or its first part, which sign-up fills in when no name is given).
   */
  async function namesOf(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const context = await auth.$context;
    const people = await context.adapter.findMany<{ id: string; email: string; name: string }>({
      model: "user",
      where: [{ field: "id", operator: "in", value: [...new Set(userIds)] }],
    });
    return new Map(
      people.flatMap((person) => {
        const name = person.name?.trim() ?? "";
        const local = person.email.split("@")[0] ?? "";
        return name && name !== person.email && name !== local ? [[person.id, name] as const] : [];
      }),
    );
  }

  /**
   * Someone who just signed up gets an Account named after them (their name, else their email's
   * first part) with a first Workspace. When an invitation is waiting for them they came to join
   * someone else's Workspace, so their Account has no Workspace yet: the one they join is all
   * they see, and they can still make their own later, even if the invitation lapses.
   */
  async function giveAccount(
    person: { userId: string; email: string; name: string },
    joining?: boolean,
  ) {
    const context = await auth.$context;
    const invited =
      joining === undefined
        ? await context.adapter.findMany<{ expiresAt: Date }>({
            model: "invitation",
            where: [
              { field: "email", value: person.email.toLowerCase() },
              { field: "status", value: "pending" },
            ],
          })
        : [];
    const toJoin = joining ?? invited.some((row) => new Date(row.expiresAt) > new Date());
    const name = person.name.trim() || person.email.split("@")[0] || person.email;
    await createAccount(db, { userId: person.userId, name }, settings.newAccountPlan, {
      firstWorkspace: !toJoin,
    });
  }

  /**
   * An invitation by its ID, for whoever holds its email's link: 404 unless `token` is its own.
   * Invitations made before links carried a token have none, and never match.
   */
  async function invitationByToken(invitationId: string, token: string) {
    const notFound = new AuthError(404, "not_found", "No such invitation");
    if (!isUuid(invitationId)) throw notFound;
    const context = await auth.$context;
    const row = await context.adapter.findOne<{
      id: string;
      email: string;
      role: string;
      status: string;
      expiresAt: Date;
      organizationId: string;
      inviterId: string;
      tokenHash: string | null;
      accountRole: string | null;
    }>({ model: "invitation", where: [{ field: "id", value: invitationId }] });
    if (!row || !tokenMatches(token, row.tokenHash)) throw notFound;
    return row;
  }

  /**
   * Signs `email` in as an emailed sign-in link would (docs/adr/0075): Better Auth mints one,
   * and it's redeemed at once, here. Someone with no sign-in gets one, named `name`, and an empty
   * Account (they came to join); an unproven person's password and sessions go as the link
   * proves the address. The session's Set-Cookie headers come back for the response.
   */
  async function signInByLink(email: string, name: string | undefined) {
    const minted: { token?: string } = {};
    const created: { userId: string; email: string; name: string }[] = [];
    const verified = await signUps.run(created, () =>
      mintedLinks.run(minted, async () => {
        await auth.api.signInMagicLink({
          body: { email, ...(name ? { name } : {}) },
          headers: new Headers(),
        });
        if (!minted.token) throw new Error("No sign-in link was minted for the invitation");
        return auth.api.magicLinkVerify({
          query: { token: minted.token },
          headers: new Headers(),
          returnHeaders: true,
        });
      }),
    );
    for (const person of created) await giveAccount(person, true);
    const body = verified.response as unknown as { user: { id: string } };
    return { userId: body.user.id, cookies: verified.headers.getSetCookie() };
  }

  /**
   * When each address was emailed a confirmation link in the last hour, to cap them: kept in this
   * process, so each instance of the API counts its own (docs/adr/0086).
   */
  const confirmationsSent = new Map<string, number[]>();

  /**
   * The confirmation links emailed to `email` in the last hour. Reading it forgets every address
   * whose links are all older, so the map holds only the last hour's.
   */
  function recentConfirmations(email: string): number[] {
    const hourAgo = Date.now() - 3_600_000;
    for (const [address, sent] of confirmationsSent) {
      const recent = sent.filter((at) => at > hourAgo);
      if (recent.length) confirmationsSent.set(address, recent);
      else confirmationsSent.delete(address);
    }
    return confirmationsSent.get(email) ?? [];
  }

  /** Signs what a confirmation link claims, so only Livery makes one. */
  function signConfirmation(payload: string): string {
    return createHmac("sha256", settings.secret)
      .update(`confirm-email:${payload}`)
      .digest("base64url");
  }

  /** What a confirmation link's token says, if Livery made it and it's under a day old. */
  function readConfirmation(
    token: string,
  ): { userId: string; email: string; redirect: string } | undefined {
    const [payload, signature, ...rest] = token.split(".");
    if (!payload || !signature || rest.length > 0) return undefined;
    const expected = Buffer.from(signConfirmation(payload));
    const given = Buffer.from(signature);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    try {
      const claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        u: string;
        e: string;
        r: string;
        x: number;
      };
      if (claim.x < Date.now() || !isEditorPath(claim.r)) return undefined;
      return { userId: claim.u, email: claim.e, redirect: claim.r };
    } catch {
      return undefined;
    }
  }

  /**
   * Emails `person` the link that confirms their sign-in email (docs/adr/0086). It names them and
   * the address, signed, and proves nothing by itself: `confirmEmail` asks for their session too.
   * Every send, signing up's included, counts toward the address's hourly cap and is refused past
   * it: the answer is how many seconds until the next may go.
   */
  async function mailConfirmation(
    person: { userId: string; email: string },
    redirect: string | undefined,
  ): Promise<{ sent: true } | { sent: false; retryAfter: number }> {
    const address = person.email.toLowerCase();
    const recent = recentConfirmations(address);
    if (recent.length >= CONFIRMATIONS_PER_HOUR) {
      return { sent: false, retryAfter: Math.ceil((recent[0]! + 3_600_000 - Date.now()) / 1000) };
    }
    confirmationsSent.set(address, [...recent, Date.now()]);
    const payload = Buffer.from(
      JSON.stringify({
        u: person.userId,
        e: person.email.toLowerCase(),
        r: redirect ?? "/",
        x: Date.now() + CONFIRMATION_HOURS * 3_600_000,
      }),
    ).toString("base64url");
    const link = new URL(EMAIL_CONFIRMATION_PATH, settings.baseUrl);
    link.searchParams.set("token", `${payload}.${signConfirmation(payload)}`);
    await settings.mailer.send({
      to: person.email,
      subject: "Confirm your email",
      text:
        `Confirm your email for Livery: ${link.href}\n\n` +
        `Open this link in the browser where you're signed in to Livery. It confirms ` +
        `${person.email}, so you can send yourself test emails and send from Livery. ` +
        `Your password stays the same.\n\n` +
        `The link works for ${String(CONFIRMATION_HOURS)} hours. If you didn't sign up for ` +
        `Livery, ignore this email.`,
    });
    return { sent: true };
  }

  /** The Better Auth endpoints Livery serves, and the refusal of every other. */
  async function serve(request: Request): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (DISCOVERY_PATHS.has(pathname)) return withCors(request, () => auth.handler(request));
    const path = pathname.slice(AUTH_BASE_PATH.length);
    if (!pathname.startsWith(`${AUTH_BASE_PATH}/`) || !servedPaths.has(path)) {
      return Response.json(
        { error: { code: "not_found", message: "No such route" } },
        { status: 404 },
      );
    }
    if (path === "/oauth2/register") return withCors(request, () => register(request));
    if (CROSS_ORIGIN_PATHS.has(path)) return withCors(request, () => auth.handler(request));
    if (path === SOCIAL_SIGN_IN_PATH && request.method === "POST") {
      return (await refuseSocialSignIn(request)) ?? auth.handler(request);
    }
    if (path !== "/sign-in/email") return auth.handler(request);
    const body: unknown = await request
      .clone()
      .json()
      .catch(() => undefined);
    const email =
      typeof body === "object" && body !== null && "email" in body ? body.email : undefined;
    const response = await auth.handler(request);
    if (response.status !== 401 || typeof email !== "string") return response;
    return (await signsInWithLinks(email)) ? linksOnly() : response;
  }

  /** Dynamic client registration, refusing redirect URIs that are not https or loopback. */
  async function register(request: Request): Promise<Response> {
    const body: unknown = await request
      .clone()
      .json()
      .catch(() => undefined);
    const uris =
      typeof body === "object" && body !== null && "redirect_uris" in body
        ? body.redirect_uris
        : undefined;
    if (
      Array.isArray(uris) &&
      uris.some((uri) => typeof uri !== "string" || !isAllowedRedirectUri(uri))
    ) {
      return Response.json(
        {
          error: "invalid_redirect_uri",
          error_description: "Redirect URIs must use https, or http on a loopback address",
        },
        { status: 400 },
      );
    }
    return auth.handler(request);
  }

  /** The grant (consent) a token was issued under, if it still exists. */
  async function grantOf(row: { clientId: string; userId: string; workspaceId: string }) {
    const context = await auth.$context;
    return context.adapter.findOne<{ id: string; lastUsedAt: Date | null }>({
      model: "oauthConsent",
      where: [
        { field: "clientId", value: row.clientId },
        { field: "userId", value: row.userId },
        { field: "referenceId", value: row.workspaceId },
      ],
    });
  }

  /** The person behind a member or Account membership ID (a key made before v3 names only that). */
  async function userOfMember(memberId: string): Promise<string | undefined> {
    if (!isUuid(memberId)) return undefined;
    const context = await auth.$context;
    for (const model of ["member", "accountMember"]) {
      const found = await context.adapter.findOne<{ userId: string }>({
        model,
        where: [{ field: "id", value: memberId }],
      });
      if (found) return found.userId;
    }
    return undefined;
  }

  /**
   * Keys as the API shows them, with the email of the person each developer key belongs to
   * (from its metadata, or for a key made before v3, its member).
   */
  async function toApiKeys(rows: KeyRow[]): Promise<ApiKey[]> {
    const keys = rows.filter(isKeyRow).map((row) => ({ row, owner: ownerOf(row.metadata) }));
    const memberUsers = new Map<string, string>();
    for (const { owner } of keys) {
      if (owner.userId !== null || owner.memberId === null) continue;
      const userId = await userOfMember(owner.memberId);
      if (userId) memberUsers.set(owner.memberId, userId);
    }
    const userOf = ({ memberId, userId }: { memberId: string | null; userId: string | null }) =>
      userId ?? (memberId ? memberUsers.get(memberId) : undefined) ?? null;
    const emails = await emailsOf(keys.flatMap(({ owner }) => userOf(owner) ?? []));
    return keys.map(({ row, owner }) => {
      const developer = row.kind === "developer";
      const userId = userOf(owner);
      return {
        keyId: row.id,
        kind: row.kind,
        mode: row.mode,
        scope: row.scope,
        workspaceId: row.workspaceId ?? null,
        name: row.name ?? "",
        start: row.start ?? "",
        memberId: developer ? owner.memberId : null,
        ownerEmail: developer && userId ? (emails.get(userId) ?? null) : null,
        createdAt: new Date(row.createdAt).toISOString(),
        lastUsedAt: isoOrNull(row.lastRequest),
      };
    });
  }

  /**
   * Invites `invitee` and emails them the link. `replaces` is the pending invitation this one is
   * sent in place of (sending again): it's cancelled once the new email has gone. An invitation
   * whose email can't be sent isn't kept, so nothing waits that no one has the link to.
   */
  async function sendInvitation(
    inviter: { userId: string },
    workspaceId: string,
    invitee: { email: string; role: Role; accountRole?: "admin" },
    replaces?: string,
  ): Promise<Invitation> {
    const context = await auth.$context;
    const email = invitee.email.toLowerCase();
    const workspace = await context.adapter.findOne<{ name: string; accountId: string }>({
      model: "organization",
      where: [{ field: "id", value: workspaceId }],
    });
    if (!workspace) throw new AuthError(404, "not_found", "No such Workspace");
    const person = await context.adapter.findOne<{ id: string }>({
      model: "user",
      where: [{ field: "email", value: email }],
    });
    if (person) {
      const member = await context.adapter.findOne<{ id: string }>({
        model: "member",
        where: [
          { field: "organizationId", value: workspaceId },
          { field: "userId", value: person.id },
        ],
      });
      if (member) {
        throw new AuthError(400, "invalid_request", `${email} is already in this workspace.`);
      }
      const inAccount = (await accountMembersOf(workspace.accountId)).some(
        (row) => row.userId === person.id,
      );
      if (inAccount) {
        throw new AuthError(
          400,
          "invalid_request",
          `${email} already manages this workspace as an owner or admin of its account.`,
        );
      }
    }
    const waiting = await context.adapter.findMany<{ id: string; expiresAt: Date }>({
      model: "invitation",
      where: [
        { field: "organizationId", value: workspaceId },
        { field: "email", value: email },
        { field: "status", value: "pending" },
      ],
    });
    if (waiting.some((row) => row.id !== replaces && new Date(row.expiresAt) > new Date())) {
      throw new AuthError(400, "invalid_request", `${email} is already invited to this workspace.`);
    }
    const from = await context.adapter.findOne<{ email: string; name: string }>({
      model: "user",
      where: [{ field: "id", value: inviter.userId }],
    });
    // The link's secret proves the mailbox (docs/adr/0075); only its hash is kept, so no one
    // who lists invitations can join, or sign in, as the invitee.
    const { token, tokenHash } = invitationToken();
    const created = await context.adapter.create<
      Record<string, unknown>,
      { id: string; email: string; role: string; accountRole: string | null; expiresAt: Date }
    >({
      model: "invitation",
      data: {
        organizationId: workspaceId,
        email,
        role: invitee.role,
        accountRole: invitee.accountRole ?? null,
        status: "pending",
        expiresAt: new Date(Date.now() + INVITATION_SECONDS * 1000),
        inviterId: inviter.userId,
        tokenHash,
        createdAt: new Date(),
      },
    });
    const link = new URL(`/invitations/${created.id}`, settings.editorUrl ?? settings.baseUrl);
    // After `#`, so the secret never reaches a server's logs or another site's Referer.
    link.hash = token;
    const inviterName = from ? personName(from) : "Someone";
    try {
      await settings.mailer.send({
        to: email,
        subject: `Join ${workspace.name} on Livery`,
        text:
          (invitee.accountRole
            ? `${inviterName} invited you to ${workspace.name} as an account admin: you'll manage every workspace of its account.\n\n`
            : `${inviterName} invited you to ${workspace.name} as ${ROLE_ARTICLES[toRole(invitee.role)]}.\n\n`) +
          `Join ${workspace.name}: ${link.href}\n\n` +
          `The link is for ${email} only and works for 48 hours.`,
      });
    } catch (error) {
      await context.adapter.delete({
        model: "invitation",
        where: [{ field: "id", value: created.id }],
      });
      throw error;
    }
    if (replaces) {
      await context.adapter.update({
        model: "invitation",
        where: [
          { field: "id", value: replaces },
          { field: "organizationId", value: workspaceId },
        ],
        update: { status: "canceled" },
      });
    }
    return toInvitation(created);
  }

  return {
    async handle(request) {
      const created: { userId: string; email: string; name: string }[] = [];
      const response = await signUps.run(created, () => serve(request));
      for (const person of created) await giveAccount(person);
      // A password sign-up proves nothing about the address: the link that does goes out at
      // once (docs/adr/0086). Signing up never waits on it or fails with it.
      if (response.ok && new URL(request.url).pathname === `${AUTH_BASE_PATH}/sign-up/email`) {
        for (const person of created) {
          await mailConfirmation(person, undefined).catch(() => undefined);
        }
      }
      return response;
    },

    signInProviders: () => [...providersOn],

    async sendEmailConfirmation(userId, redirect) {
      if (!isUuid(userId)) return undefined;
      const context = await auth.$context;
      const person = await context.adapter.findOne<{ email: string; emailVerified: boolean }>({
        model: "user",
        where: [{ field: "id", value: userId }],
      });
      if (!person) return undefined;
      if (person.emailVerified) return { outcome: "confirmed", email: person.email };
      const mailed = await mailConfirmation({ userId, email: person.email }, redirect);
      if (!mailed.sent) return { outcome: "limited", retryAfter: mailed.retryAfter };
      return { outcome: "sent", email: person.email };
    },

    async confirmEmail(headers, token) {
      const claim = readConfirmation(token);
      if (!claim) return { outcome: "invalid" };
      const context = await auth.$context;
      const person = await context.adapter.findOne<{ email: string; emailVerified: boolean }>({
        model: "user",
        where: [{ field: "id", value: claim.userId }],
      });
      // The address the link was made for is still theirs.
      if (!person || person.email.toLowerCase() !== claim.email) return { outcome: "invalid" };
      const editor = settings.editorUrl ?? settings.baseUrl;
      const session = await auth.api.getSession({ headers });
      if (session?.user.id !== claim.userId) {
        return {
          outcome: "sign_in",
          email: person.email,
          signIn: new URL("/sign-in", editor).href,
        };
      }
      if (!person.emailVerified) {
        await context.internalAdapter.updateUser(claim.userId, { emailVerified: true });
      }
      // The link was signed with a path of the editor; if it somehow resolves elsewhere, home.
      const landing = new URL(claim.redirect, editor);
      return {
        outcome: "confirmed",
        redirect:
          landing.origin === new URL(editor).origin ? landing.href : new URL("/", editor).href,
      };
    },

    async signedInUser(headers) {
      const session = await auth.api.getSession({ headers });
      return session ? { userId: session.user.id, email: session.user.email } : undefined;
    },

    async verifyKey(key) {
      // The text names the kind (lv_sdk_ and lv_cli_ too); verification then checks the stored
      // kind matches. Verifying records when the key was last used.
      const kind = readKeyText(key)?.kind;
      if (!kind) return undefined;
      const result = await translateErrors(() =>
        auth.api.verifyApiKey({ body: { key, configId: kind } }),
      ).catch((error: unknown) => {
        if (error instanceof AuthError) return { valid: false, key: null };
        throw error;
      });
      if (!result.valid || !result.key) return undefined;
      // Livery's own fields, which Better Auth's typed result doesn't know.
      const row = result.key as unknown as KeyRow;
      if (!isKeyRow(row) || row.kind !== kind) return undefined;
      return {
        keyId: row.id,
        kind: row.kind,
        mode: row.mode,
        scope: row.scope,
        workspaceId: row.workspaceId ?? undefined,
        accountId: row.accountId,
        memberId: ownerOf(row.metadata).memberId ?? undefined,
      };
    },

    async listManagers(workspaceId) {
      const context = await auth.$context;
      const workspace = await context.adapter.findOne<{ accountId: string }>({
        model: "organization",
        where: [{ field: "id", value: workspaceId }],
      });
      if (!workspace) return [];
      const rows = await context.adapter.findMany<{ userId: string; role: string }>({
        model: "member",
        where: [{ field: "organizationId", value: workspaceId }],
      });
      const accountRoles = new Map(
        (await accountMembersOf(workspace.accountId)).map((row) => [
          row.userId,
          toAccountRole(row.role),
        ]),
      );
      const managers = new Set([
        ...accountRoles.keys(),
        ...rows.filter((row) => row.role === "manager").map((row) => row.userId),
      ]);
      return (await this.findPeople([...managers])).map((person) => ({
        ...person,
        accountRole: accountRoles.get(person.userId) ?? null,
      }));
    },

    async findPeople(userIds) {
      if (!userIds.length) return [];
      const context = await auth.$context;
      const people = await context.adapter.findMany<{ id: string; email: string; name: string }>({
        model: "user",
        where: [{ field: "id", operator: "in", value: [...new Set(userIds)] }],
      });
      return people
        .map((person) => ({ userId: person.id, email: person.email, name: person.name }))
        .toSorted((a, b) => a.email.localeCompare(b.email));
    },

    async signInEmail(userId) {
      if (!isUuid(userId)) return undefined;
      const context = await auth.$context;
      const person = await context.adapter.findOne<{ email: string; emailVerified: boolean }>({
        model: "user",
        where: [{ field: "id", value: userId }],
      });
      return person ? { email: person.email, verified: person.emailVerified } : undefined;
    },

    async accountProven(accountId) {
      const runners = await accountMembersOf(accountId);
      if (runners.length === 0) return false;
      const context = await auth.$context;
      const proven = await context.adapter.findMany<{ id: string }>({
        model: "user",
        where: [
          { field: "id", operator: "in", value: runners.map((row) => row.userId) },
          { field: "emailVerified", value: true },
        ],
      });
      return proven.length > 0;
    },

    async provenPeople(workspaceId) {
      const people = await this.listMembers(workspaceId);
      if (people.length === 0) return [];
      const context = await auth.$context;
      const proven = await context.adapter.findMany<{ email: string }>({
        model: "user",
        where: [
          { field: "email", operator: "in", value: people.map((member) => member.email) },
          { field: "emailVerified", value: true },
        ],
      });
      const emails = new Set(proven.map((person) => person.email));
      return people
        .filter((member) => emails.has(member.email))
        .map(({ email, name }) => ({ email, ...(name !== undefined && { name }) }));
    },

    async proveEmail(email) {
      const context = await auth.$context;
      const person = await context.internalAdapter.findUserByEmail(email.toLowerCase());
      if (!person) return false;
      await context.internalAdapter.updateUser(person.user.id, { emailVerified: true });
      return true;
    },

    async listMembers(workspaceId) {
      const context = await auth.$context;
      const workspace = await context.adapter.findOne<{ accountId: string }>({
        model: "organization",
        where: [{ field: "id", value: workspaceId }],
      });
      if (!workspace) return [];
      const rows = await context.adapter.findMany<{ id: string; userId: string; role: string }>({
        model: "member",
        where: [{ field: "organizationId", value: workspaceId }],
        sortBy: { field: "createdAt", direction: "asc" },
      });
      const accountRows = await accountMembersOf(workspace.accountId);
      const emails = await emailsOf([...rows, ...accountRows].map((row) => row.userId));
      const names = await namesOf([...rows, ...accountRows].map((row) => row.userId));
      const named = (userId: string) => {
        const name = names.get(userId);
        return name === undefined ? {} : { name };
      };
      const byAccount = new Map(accountRows.map((row) => [row.userId, row]));
      const own = new Set(rows.map((row) => row.userId));
      return [
        // The Account's Owners and Admins with no membership here, under their Account row's ID.
        ...accountRows
          .filter((row) => !own.has(row.userId))
          .map((row) => ({
            memberId: row.id,
            email: emails.get(row.userId) ?? "",
            role: "manager" as const,
            accountRole: toAccountRole(row.role),
            ...named(row.userId),
          })),
        ...rows.map((row) => {
          const accountRole = byAccount.get(row.userId)?.role;
          return {
            memberId: row.id,
            email: emails.get(row.userId) ?? "",
            role: accountRole ? ("manager" as const) : toRole(row.role),
            accountRole: accountRole ? toAccountRole(accountRole) : null,
            ...named(row.userId),
          };
        }),
      ];
    },

    async listWorkspaces(userId) {
      const context = await auth.$context;
      const rows = await context.adapter.findMany<{ organizationId: string; role: string }>({
        model: "member",
        where: [{ field: "userId", value: userId }],
      });
      const theirAccounts = await context.adapter.findMany<{ accountId: string; role: string }>({
        model: "accountMember",
        where: [{ field: "userId", value: userId }],
      });
      const accountRoles = new Map(theirAccounts.map((row) => [row.accountId, row.role]));
      const memberRoles = new Map(rows.map((row) => [row.organizationId, row.role]));
      type Found = { id: string; name: string; accountId: string };
      const joined = memberRoles.size
        ? await context.adapter.findMany<Found>({
            model: "organization",
            where: [{ field: "id", operator: "in", value: [...memberRoles.keys()] }],
          })
        : [];
      const managed = accountRoles.size
        ? await context.adapter.findMany<Found>({
            model: "organization",
            where: [{ field: "accountId", operator: "in", value: [...accountRoles.keys()] }],
          })
        : [];
      const named = new Map([...joined, ...managed].map((workspace) => [workspace.id, workspace]));
      return [...named.values()]
        .map((workspace) => {
          const accountRole = accountRoles.get(workspace.accountId);
          return {
            workspaceId: workspace.id,
            name: workspace.name,
            role: accountRole ? ("manager" as const) : toRole(memberRoles.get(workspace.id) ?? ""),
            accountId: workspace.accountId,
            accountRole: accountRole ? toAccountRole(accountRole) : null,
          };
        })
        .toSorted(
          (a, b) => a.name.localeCompare(b.name) || a.workspaceId.localeCompare(b.workspaceId),
        );
    },

    async listAccounts(userId) {
      const context = await auth.$context;
      const rows = await context.adapter.findMany<{ accountId: string; role: string }>({
        model: "accountMember",
        where: [{ field: "userId", value: userId }],
      });
      if (!rows.length) return [];
      const named = await context.adapter.findMany<{ id: string; name: string }>({
        model: "liveryAccount",
        where: [{ field: "id", operator: "in", value: rows.map((row) => row.accountId) }],
      });
      const names = new Map(named.map((row) => [row.id, row.name]));
      return rows
        .map((row) => ({
          accountId: row.accountId,
          name: names.get(row.accountId) ?? "",
          role: toAccountRole(row.role),
        }))
        .toSorted((a, b) => a.name.localeCompare(b.name) || a.accountId.localeCompare(b.accountId));
    },

    async listAccountWorkspaces(accountId) {
      const context = await auth.$context;
      const found = await context.adapter.findMany<{
        id: string;
        name: string;
        slug: string;
        createdAt: Date;
      }>({
        model: "organization",
        where: [{ field: "accountId", value: accountId }],
      });
      const rows = found.length
        ? await context.adapter.findMany<{ organizationId: string }>({
            model: "member",
            where: [{ field: "organizationId", operator: "in", value: found.map((w) => w.id) }],
          })
        : [];
      const invited = found.length
        ? await context.adapter.findMany<{ organizationId: string; expiresAt: Date }>({
            model: "invitation",
            where: [
              { field: "organizationId", operator: "in", value: found.map((w) => w.id) },
              { field: "status", value: "pending" },
            ],
          })
        : [];
      const counts = perWorkspace(rows);
      const waiting = perWorkspace(invited.filter((row) => new Date(row.expiresAt) > new Date()));
      return found
        .map((workspace) => ({
          workspaceId: workspace.id,
          name: workspace.name,
          slug: workspace.slug,
          createdAt: new Date(workspace.createdAt).toISOString(),
          members: counts.get(workspace.id) ?? 0,
          invited: waiting.get(workspace.id) ?? 0,
        }))
        .toSorted(
          (a, b) => a.name.localeCompare(b.name) || a.workspaceId.localeCompare(b.workspaceId),
        );
    },

    async listAccountPeople(accountId) {
      const context = await auth.$context;
      const accountRows = await accountMembersOf(accountId);
      const found = await context.adapter.findMany<{ id: string; name: string }>({
        model: "organization",
        where: [{ field: "accountId", value: accountId }],
      });
      const names = new Map(found.map((workspace) => [workspace.id, workspace.name]));
      const rows = found.length
        ? await context.adapter.findMany<{
            id: string;
            userId: string;
            organizationId: string;
            role: string;
          }>({
            model: "member",
            where: [{ field: "organizationId", operator: "in", value: [...names.keys()] }],
          })
        : [];
      const emails = await emailsOf([...accountRows, ...rows].map((row) => row.userId));
      const givenNames = await namesOf([...accountRows, ...rows].map((row) => row.userId));
      const people = new Map<string, AccountPerson>();
      const personOf = (userId: string): AccountPerson => {
        let person = people.get(userId);
        if (!person) {
          const name = givenNames.get(userId);
          person = {
            userId,
            email: emails.get(userId) ?? "",
            ...(name !== undefined && { name }),
            accountRole: null,
            workspaces: [],
          };
          people.set(userId, person);
        }
        return person;
      };
      for (const row of accountRows) personOf(row.userId).accountRole = toAccountRole(row.role);
      for (const row of rows) {
        personOf(row.userId).workspaces.push({
          workspaceId: row.organizationId,
          memberId: row.id,
          role: toRole(row.role),
        });
      }
      return [...people.values()]
        .map((person) => ({
          ...person,
          workspaces: person.workspaces.toSorted((a, b) =>
            (names.get(a.workspaceId) ?? "").localeCompare(names.get(b.workspaceId) ?? ""),
          ),
        }))
        .toSorted((a, b) => peopleRank(a) - peopleRank(b) || a.email.localeCompare(b.email));
    },

    async listAccountOwners(accountId) {
      return (await this.listAccountPeople(accountId)).filter(
        (person) => person.accountRole === "owner",
      );
    },

    async invite(inviter, workspaceId, invitee) {
      return sendInvitation(inviter, workspaceId, invitee);
    },

    async listInvitations(workspaceId) {
      const context = await auth.$context;
      const rows = await context.adapter.findMany<{
        id: string;
        email: string;
        role: string;
        accountRole: string | null;
        expiresAt: Date;
      }>({
        model: "invitation",
        where: [
          { field: "organizationId", value: workspaceId },
          { field: "status", value: "pending" },
        ],
        sortBy: { field: "createdAt", direction: "asc" },
      });
      return rows.map(toInvitation);
    },

    async cancelInvitation(workspaceId, invitationId) {
      const pending = await this.listInvitations(workspaceId);
      if (!pending.some((invitation) => invitation.invitationId === invitationId)) {
        throw new AuthError(404, "not_found", "No such invitation");
      }
      const context = await auth.$context;
      await context.adapter.update({
        model: "invitation",
        where: [
          { field: "id", value: invitationId },
          { field: "organizationId", value: workspaceId },
        ],
        update: { status: "canceled" },
      });
    },

    async resendInvitation(inviter, workspaceId, invitationId) {
      const pending = await this.listInvitations(workspaceId);
      const old = pending.find((invitation) => invitation.invitationId === invitationId);
      if (!old) throw new AuthError(404, "not_found", "No such invitation");
      if (old.accountRole && !inviter.inAccount) {
        throw new AuthError(
          403,
          "forbidden",
          "Only the account's owners and admins can send an account admin's invitation again.",
        );
      }
      // A link's secret is kept only as a hash, so sending again means a new link. The old one
      // is cancelled only once the new email has gone.
      return sendInvitation(
        inviter,
        workspaceId,
        { email: old.email, role: old.role, ...(old.accountRole && { accountRole: "admin" }) },
        invitationId,
      );
    },

    async getInvitation(headers, invitationId) {
      const session = await auth.api.getSession({ headers });
      if (!session) throw new AuthError(401, "unauthorized", "Sign in to read an invitation");
      const notFound = new AuthError(404, "not_found", "No such invitation");
      if (!isUuid(invitationId)) throw notFound;
      // The invitee isn't a member yet, so this reads through the auth adapter (as accepting
      // does), not withWorkspace().
      const context = await auth.$context;
      const invitation = await context.adapter.findOne<{
        email: string;
        role: string;
        status: string;
        expiresAt: Date;
        organizationId: string;
      }>({ model: "invitation", where: [{ field: "id", value: invitationId }] });
      if (
        !invitation ||
        invitation.status !== "pending" ||
        new Date(invitation.expiresAt) < new Date()
      ) {
        throw notFound;
      }
      if (invitation.email.toLowerCase() !== session.user.email.toLowerCase()) {
        throw new AuthError(403, "forbidden", "This invitation is for another email address");
      }
      if (!session.user.emailVerified) {
        throw new AuthError(
          403,
          "forbidden",
          "Sign in with a magic link to prove this email address first",
        );
      }
      const workspace = await context.adapter.findOne<{ name: string }>({
        model: "organization",
        where: [{ field: "id", value: invitation.organizationId }],
      });
      if (!workspace) throw notFound;
      return {
        workspaceName: workspace.name,
        role: toRole(invitation.role),
        email: invitation.email,
        expiresAt: new Date(invitation.expiresAt).toISOString(),
      };
    },

    async acceptInvitation(headers, invitationId) {
      if (isUuid(invitationId)) {
        const context = await auth.$context;
        const row = await context.adapter.findOne<{
          organizationId: string;
          inviterId: string;
          status: string;
          accountRole: string | null;
        }>({ model: "invitation", where: [{ field: "id", value: invitationId }] });
        if (row?.status === "pending") {
          await checkInviterStillManages(row, { status: 403, code: "forbidden" });
        }
      }
      const accepted = await translateErrors(() =>
        auth.api.acceptInvitation({ headers, body: { invitationId } }),
      );
      if (!accepted) throw new AuthError(404, "not_found", "No such invitation");
      const admin =
        (accepted.invitation as { accountRole?: string | null }).accountRole === "admin";
      if (admin) await makeAccountAdmin(accepted.member.organizationId, accepted.member.userId);
      return {
        workspaceId: accepted.member.organizationId,
        memberId: accepted.member.id,
        email: accepted.invitation.email,
        role: toRole(accepted.member.role),
        accountRole: null,
      };
    },

    async openInvitation(headers, invitationId, token) {
      const row = await invitationByToken(invitationId, token);
      const context = await auth.$context;
      const session = await auth.api.getSession({ headers });
      const workspace = await context.adapter.findOne<{ name: string }>({
        model: "organization",
        where: [{ field: "id", value: row.organizationId }],
      });
      if (!workspace) throw new AuthError(404, "not_found", "No such invitation");
      const inviter = await context.adapter.findOne<{ email: string; name: string }>({
        model: "user",
        where: [{ field: "id", value: row.inviterId }],
      });
      const person = await context.internalAdapter.findUserByEmail(row.email.toLowerCase());
      return {
        workspaceId: row.organizationId,
        workspaceName: workspace.name,
        inviter: inviter ? personName(inviter) : "Someone",
        role: toRole(row.role),
        ...(row.accountRole === "admin" && { accountRole: "admin" as const }),
        email: row.email,
        expiresAt: new Date(row.expiresAt).toISOString(),
        state: invitationState(row),
        newPerson: !person,
        endsPassword: person ? !person.user.emailVerified : false,
        signedInAs: session?.user.email ?? null,
      };
    },

    async joinInvitation(headers, invitationId, { token, name }) {
      const row = await invitationByToken(invitationId, token);
      const state = invitationState(row);
      if (state !== "pending") throw closedInvitation(state);
      await checkInviterStillManages(row, { status: 409, code: "invitation_cancelled" });
      const context = await auth.$context;
      const email = row.email.toLowerCase();
      const session = await auth.api.getSession({ headers });
      // Already signed in here as the invitee, with the address proven: they just join.
      const signedIn =
        session?.user.email.toLowerCase() === email && session.user.emailVerified
          ? session.user.id
          : undefined;
      const newName = name?.trim() || undefined;
      if (!signedIn && !newName && !(await context.internalAdapter.findUserByEmail(email))) {
        throw new AuthError(400, "name_required", "Say your name to join");
      }
      // Claimed before anyone is signed in, so the link works once even if two tabs race.
      const claimed = await context.adapter.updateMany({
        model: "invitation",
        where: [
          { field: "id", value: row.id },
          { field: "status", value: "pending" },
        ],
        update: { status: "accepted" },
      });
      if (!claimed) throw closedInvitation("accepted");
      try {
        let userId = signedIn;
        let cookies: string[] = [];
        if (!userId) {
          // Whoever else was signed in here is signed out: this browser becomes the invitee's.
          if (session) await context.internalAdapter.deleteSession(session.session.token);
          ({ userId, cookies } = await signInByLink(email, newName));
        }
        const own = [
          { field: "organizationId", value: row.organizationId },
          { field: "userId", value: userId },
        ];
        const member =
          (await context.adapter.findOne<{ id: string; role: string }>({
            model: "member",
            where: own,
          })) ??
          (await context.adapter.create<Record<string, unknown>, { id: string; role: string }>({
            model: "member",
            data: {
              organizationId: row.organizationId,
              userId,
              role: row.role,
              createdAt: new Date(),
            },
          }));
        if (row.accountRole === "admin") await makeAccountAdmin(row.organizationId, userId);
        return {
          member: {
            workspaceId: row.organizationId,
            memberId: member.id,
            email,
            role: toRole(member.role),
            accountRole: null,
          },
          userId,
          cookies,
        };
      } catch (error) {
        await context.adapter.update({
          model: "invitation",
          where: [{ field: "id", value: row.id }],
          update: { status: "pending" },
        });
        throw error;
      }
    },

    async listAccountInvitations(accountId) {
      const context = await auth.$context;
      const found = await context.adapter.findMany<{ id: string }>({
        model: "organization",
        where: [{ field: "accountId", value: accountId }],
      });
      if (!found.length) return [];
      const rows = await context.adapter.findMany<{
        id: string;
        email: string;
        role: string;
        accountRole: string | null;
        expiresAt: Date;
        organizationId: string;
        inviterId: string;
      }>({
        model: "invitation",
        where: [
          { field: "organizationId", operator: "in", value: found.map((w) => w.id) },
          { field: "status", value: "pending" },
        ],
        sortBy: { field: "createdAt", direction: "asc" },
      });
      const waiting = rows.filter((row) => new Date(row.expiresAt) > new Date());
      const inviters = new Map(
        (await this.findPeople(waiting.map((row) => row.inviterId))).map((p) => [p.userId, p]),
      );
      return waiting.map((row) => {
        const inviter = inviters.get(row.inviterId);
        return {
          ...toInvitation(row),
          workspaceId: row.organizationId,
          inviter: inviter ? personName(inviter) : "Someone",
        };
      });
    },

    async updateMemberRole(workspaceId, memberId, role) {
      const context = await auth.$context;
      const own = [
        { field: "id", value: memberId },
        { field: "organizationId", value: workspaceId },
      ];
      const found = isUuid(memberId)
        ? await context.adapter.findOne<{ id: string }>({ model: "member", where: own })
        : null;
      if (!found) throw new AuthError(404, "not_found", "No such member");
      await context.adapter.update({ model: "member", where: own, update: { role } });
      const member = (await this.listMembers(workspaceId)).find((m) => m.memberId === memberId);
      if (!member) throw new AuthError(404, "not_found", "No such member");
      return member;
    },

    async removeMember(workspaceId, memberId) {
      const context = await auth.$context;
      const own = [
        { field: "id", value: memberId },
        { field: "organizationId", value: workspaceId },
      ];
      const found = isUuid(memberId)
        ? await context.adapter.findOne<{ id: string }>({ model: "member", where: own })
        : null;
      if (!found) throw new AuthError(404, "not_found", "No such member");
      await context.adapter.delete({ model: "member", where: own });
    },

    async createKey({ place, kind, mode, name, owner }) {
      // Made here rather than by Better Auth's endpoint, which wants its creator to be a member
      // (an Account's Owners and Admins aren't). Better Auth verifies it as one of its own: the
      // prefix, 64 letters and SHA-256 (base64url) of its generator and hasher.
      const context = await auth.$context;
      let scope: {
        scope: KeyScope;
        scopeId: string;
        workspaceId: string | null;
        accountId: string;
      };
      if ("workspaceId" in place) {
        const workspace = await context.adapter.findOne<{ accountId: string }>({
          model: "organization",
          where: [{ field: "id", value: place.workspaceId }],
        });
        if (!workspace) throw new AuthError(404, "not_found", "No such Workspace");
        scope = {
          scope: "workspace",
          scopeId: place.workspaceId,
          workspaceId: place.workspaceId,
          accountId: workspace.accountId,
        };
      } else {
        scope = {
          scope: "account",
          scopeId: place.accountId,
          workspaceId: null,
          accountId: place.accountId,
        };
      }
      const prefix = apiKeyPrefix({ mode, kind }, scope.scopeId);
      const key = `${prefix}${keySecret()}`;
      const now = new Date();
      const created = await context.adapter.create<Record<string, unknown>, KeyRow>({
        model: "apikey",
        data: {
          configId: kind,
          kind,
          mode,
          scope: scope.scope,
          // Better Auth's referenceId is the scope_id column.
          referenceId: scope.scopeId,
          workspaceId: scope.workspaceId,
          accountId: scope.accountId,
          name,
          prefix,
          start: key.slice(0, 6),
          key: hashToken(key),
          enabled: true,
          expiresAt: null,
          lastRefillAt: null,
          lastRequest: null,
          metadata: kind === "developer" && owner ? JSON.stringify(owner) : null,
          rateLimitEnabled: false,
          rateLimitMax: null,
          rateLimitTimeWindow: null,
          remaining: null,
          refillAmount: null,
          refillInterval: null,
          requestCount: 0,
          permissions: kind === "send" ? JSON.stringify(SEND_KEY_PERMISSIONS) : null,
          createdAt: now,
          updatedAt: now,
        },
      });
      const [listed] = await toApiKeys([created]);
      return { ...listed!, key };
    },

    async listKeys(place) {
      const context = await auth.$context;
      const rows = await context.adapter.findMany<KeyRow>({
        model: "apikey",
        where: [placeFilter(place)],
        sortBy: { field: "createdAt", direction: "asc" },
      });
      const keys = await toApiKeys(rows);
      // Account keys first, then the Workspaces' (a stable sort keeps each oldest first).
      return keys.toSorted((a, b) => Number(a.scope !== "account") - Number(b.scope !== "account"));
    },

    async rotateKey(place, keyId, byUserId) {
      const context = await auth.$context;
      const old = isUuid(keyId)
        ? await context.adapter.findOne<KeyRow>({
            model: "apikey",
            where: [{ field: "id", value: keyId }, placeFilter(place)],
          })
        : null;
      if (!old || !isKeyRow(old)) return undefined;
      const owner = ownerOf(old.metadata);
      const ownerUserId = owner.memberId
        ? (owner.userId ?? (await userOfMember(owner.memberId)) ?? "")
        : undefined;
      if (ownerUserId !== undefined && ownerUserId !== byUserId) {
        throw new AuthError(
          403,
          "not_your_key",
          "Only the person a developer key belongs to can rotate it; revoke it instead",
        );
      }
      const replacement = await this.createKey({
        place: old.workspaceId ? { workspaceId: old.workspaceId } : { accountId: old.accountId },
        kind: old.kind,
        mode: old.mode,
        name: old.name ?? "",
        owner:
          owner.memberId && ownerUserId !== undefined
            ? { memberId: owner.memberId, userId: ownerUserId }
            : undefined,
      });
      await this.revokeKey(place, keyId);
      return replacement;
    },

    async revokeKey(place, keyId) {
      // Livery's keys routes have already checked who may revoke it; Better Auth's own delete
      // endpoint would check its roles instead, which don't know "your own developer key".
      const context = await auth.$context;
      if (!isUuid(keyId)) return;
      await context.adapter.delete({
        model: "apikey",
        where: [{ field: "id", value: keyId }, placeFilter(place)],
      });
    },

    async assistantConsentRequest(oauthQuery) {
      const query = new URLSearchParams(oauthQuery);
      const assistantId = query.get("client_id");
      const redirectUri = query.get("redirect_uri");
      if (!assistantId || !redirectUri || !URL.canParse(redirectUri)) {
        throw new AuthError(400, "invalid_request", "This isn't a request to connect an assistant");
      }
      const assistant = await translateErrors(() =>
        auth.api.getOAuthClientPublicPrelogin({
          body: { client_id: assistantId, oauth_query: oauthQuery },
        }),
      ).catch((error: unknown) => {
        if (error instanceof AuthError && error.status !== 404) throw expiredConsent();
        if (error instanceof AuthError) throw new AuthError(404, "not_found", "No such assistant");
        throw error;
      });
      return {
        assistantName: assistant.client_name ?? assistantId,
        redirectHost: new URL(redirectUri).host,
      };
    },

    async decideAssistantConsent(request, oauthQuery, decision) {
      const headers = new Headers({
        "content-type": "application/json",
        accept: "application/json",
        // The person's own request reached Livery's consent route; this hands it on.
        origin: settings.baseUrl,
      });
      for (const name of ["cookie", "user-agent", "fly-client-ip"]) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      const forwarded = new Request(new URL(`${AUTH_BASE_PATH}/oauth2/consent`, settings.baseUrl), {
        method: "POST",
        headers,
        body: JSON.stringify({ accept: decision.approve, oauth_query: oauthQuery }),
      });
      const response = await consentWorkspace.run(
        decision.approve ? decision.workspaceId : "",
        () => auth.handler(forwarded),
      );
      const body = (await response.json().catch(() => undefined)) as
        { url?: string; error?: string; error_description?: string } | undefined;
      if (response.status === 401) throw new AuthError(401, "unauthorized", "Sign in first");
      if (!response.ok || typeof body?.url !== "string") {
        if (body?.error === "invalid_signature") throw expiredConsent();
        throw new AuthError(
          400,
          "invalid_request",
          body?.error_description ?? "The assistant's request was refused",
        );
      }
      return body.url;
    },

    async listAssistantGrants(userId) {
      const context = await auth.$context;
      const grants = await context.adapter.findMany<{
        id: string;
        clientId: string;
        referenceId: string | null;
        createdAt: Date;
        lastUsedAt: Date | null;
      }>({
        model: "oauthConsent",
        where: [{ field: "userId", value: userId }],
        sortBy: { field: "createdAt", direction: "desc" },
      });
      const bound = grants.filter((grant) => grant.referenceId);
      const named = bound.length
        ? await context.adapter.findMany<{ clientId: string; name: string | null }>({
            model: "oauthClient",
            where: [
              { field: "clientId", operator: "in", value: bound.map((grant) => grant.clientId) },
            ],
          })
        : [];
      const names = new Map(named.map((row) => [row.clientId, row.name]));
      return bound.map((grant) => ({
        grantId: grant.id,
        assistantName: names.get(grant.clientId) ?? grant.clientId,
        workspaceId: grant.referenceId!,
        createdAt: new Date(grant.createdAt),
        lastUsedAt: grant.lastUsedAt ? new Date(grant.lastUsedAt) : null,
      }));
    },

    async revokeAssistantGrant(userId, grantId) {
      if (!isUuid(grantId)) return false;
      const context = await auth.$context;
      return context.adapter.transaction(async (tx) => {
        const grant = await tx.findOne<{ id: string; clientId: string; referenceId: string }>({
          model: "oauthConsent",
          where: [
            { field: "id", value: grantId },
            { field: "userId", value: userId },
          ],
        });
        if (!grant) return false;
        const issued = [
          { field: "clientId", value: grant.clientId },
          { field: "userId", value: userId },
          { field: "referenceId", value: grant.referenceId },
        ];
        await tx.deleteMany({ model: "oauthAccessToken", where: issued });
        await tx.deleteMany({ model: "oauthRefreshToken", where: issued });
        await tx.delete({ model: "oauthConsent", where: [{ field: "id", value: grant.id }] });
        return true;
      });
    },

    async verifyAssistantToken(token) {
      if (!token.startsWith(ASSISTANT_ACCESS_TOKEN_PREFIX)) return undefined;
      const context = await auth.$context;
      const row = await context.adapter.findOne<{
        clientId: string;
        userId: string | null;
        referenceId: string | null;
        resources: string[] | null;
        scopes: string[];
        expiresAt: Date;
        revoked: Date | null;
      }>({
        model: "oauthAccessToken",
        where: [
          {
            field: "token",
            value: hashToken(token.slice(ASSISTANT_ACCESS_TOKEN_PREFIX.length)),
          },
        ],
      });
      const now = new Date();
      if (!row || row.revoked || new Date(row.expiresAt) <= now) return undefined;
      if (!row.userId || !row.referenceId) return undefined;
      if (!row.resources?.includes(protectedResource(settings.baseUrl).resource)) return undefined;
      if (!row.scopes.includes(ASSISTANT_SCOPE)) return undefined;
      const workspaceId = row.referenceId;
      const grant = await grantOf({ clientId: row.clientId, userId: row.userId, workspaceId });
      if (!grant) return undefined;
      const assistant = await context.adapter.findOne<{
        name: string | null;
        disabled: boolean | null;
      }>({
        model: "oauthClient",
        where: [{ field: "clientId", value: row.clientId }],
      });
      if (!assistant || assistant.disabled) return undefined;
      const lastUsed = grant.lastUsedAt ? new Date(grant.lastUsedAt).getTime() : 0;
      if (now.getTime() - lastUsed >= LAST_USED_RESOLUTION_MS) {
        await context.adapter.update({
          model: "oauthConsent",
          where: [{ field: "id", value: grant.id }],
          update: { lastUsedAt: now },
        });
      }
      return {
        grantId: grant.id,
        userId: row.userId,
        workspaceId,
        assistantId: row.clientId,
        assistantName: assistant.name ?? row.clientId,
        scopes: row.scopes,
        expiresAt: new Date(row.expiresAt),
      };
    },
  };
}
