/**
 * Seam 1 harness: the Hono app in memory (`app.request`, no port) against real Postgres.
 *
 * Default lane: PGlite in-process (no Docker). `pnpm test:pg` sets LIVERY_TEST_DB=postgres and
 * runs the same tests against a Testcontainers postgres:17 (see postgres-lane.ts).
 *
 * Everything goes through the real auth flows: people sign in with a magic link (read from
 * `outbox`) or a password, create Workspaces, invite each other and make API keys over HTTP.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  WORKSPACE_HEADER,
  type EditorTelemetry,
  type KeyKind,
  type KeyMode,
  type Role,
  type SignInProvider,
} from "@livery/contract";
import { sql } from "drizzle-orm";
import { expect, inject } from "vitest";
import type { Mailer } from "../src/auth/better-auth.ts";
import { definePlan, DEVELOPMENT_PLAN } from "../src/plans.ts";
import { createApp } from "../src/app.ts";
import { jobHandlers } from "../src/common-publish.ts";
import { inlineJobs, type Worker } from "../src/jobs.ts";
import type { WorkerDeps } from "../src/worker-jobs.ts";
import { notificationRound } from "../src/notifications.ts";
import type { AssistantRateLimit } from "../src/remote-mcp.ts";
import {
  createMemoryOutbox,
  noMailSender,
  type MailSender,
  type SentMail,
} from "../src/mail/mail.ts";
import type { ScreenshotRenderer } from "../src/screenshots.ts";
import type { LinkChecker } from "../src/link-checks.ts";
import type { TestSendLimits } from "../src/test-sends.ts";
import {
  authAdapter,
  openPgliteDatabase,
  openPostgresDatabase,
  withAccount,
  withWorkspace,
  type Database,
} from "../src/db/client.ts";
import {
  accountMembers,
  accounts,
  apiKeys,
  credentials,
  layouts,
  templates,
  users,
  workspaces,
} from "../src/db/schema.ts";
import {
  createMemoryIdentities,
  type MemoryIdentities,
  type SendingIdentities,
} from "../src/mail/ses-identities.ts";
import { secretsFromKeyring } from "../src/secrets.ts";
import { createFakeSns, TEST_TOPIC_ARN } from "./sns-fixtures.ts";
import {
  installFakeSignInProviders,
  providerCode,
  type ProviderProfile,
} from "./fake-sign-in-providers.ts";
import { createBundleSigner, generateSigningKey } from "../src/signing.ts";
import { createMemoryBundleStore, type BundleStore } from "../src/storage/bundle-store.ts";
import { createMemoryImageStore, type ImageStore } from "../src/storage/image-store.ts";
import { createTestDatabaseUrl } from "./postgres-lane.ts";

export const BASE_URL = "http://localhost";
/** The editor's origin, which invitation emails link to. */
export const EDITOR_URL = "http://editor.livery.test";
const AUTH_SECRET = "test-secret-test-secret-test-secret-0123";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Sends requests as one caller. `path` is relative to BASE_URL. */
export interface Caller {
  get(path: string, headers?: Record<string, string>): Promise<Response>;
  put(path: string, body: unknown): Promise<Response>;
  post(path: string, body?: unknown): Promise<Response>;
  patch(path: string, body: unknown): Promise<Response>;
  delete(path: string, body?: unknown): Promise<Response>;
}

/** A signed-in browser: a session cookie, and optionally the Workspace it acts in. */
export interface Person extends Caller {
  email: string;
  /** The session cookie, as a request sends it (`livery.session_token=…`). */
  cookie: string;
  /** The same person acting in `workspaceId` (sends the livery-workspace header). */
  in(workspaceId: string): Person;
  /** Posts a multipart form (an image upload) with this person's cookie. */
  postForm(path: string, form: FormData): Promise<Response>;
  /** Signs this person out (their session cookie stops working). */
  signOut(): Promise<void>;
}

export interface Member extends Person {
  memberId: string;
  workspaceId: string;
  /** Creates a Workspace key as this member and returns it (shown once); live by default. */
  createKey(kind: KeyKind, name?: string, mode?: KeyMode): Promise<string>;
}

export interface WorkspaceSession extends Caller {
  workspaceId: string;
  /** The Account it belongs to: the Owner's own, made when they signed up. */
  accountId: string;
  /** The Owner's developer key. `get`/`put`/`post`/... send it. */
  apiKey: string;
  /** A `fetch` that sends `apiKey`; inject it into the CLI. */
  fetch: typeof fetch;
  /** A live send key the Owner creates on first use; `createLivery` refuses developer keys. */
  sdkKey(): Promise<string>;
  /**
   * The Account's Owner, signed in. They act as this Workspace's Manager with no membership of
   * their own; `memberId` is their Account membership's ID.
   */
  owner: Member;
  /** Invites a new person with `role`; they sign in with a magic link and accept. */
  addMember(role: Role): Promise<Member>;
  /**
   * A live developer key of `member`, who isn't a Manager: only Managers make keys, so the Owner
   * makes them one for a moment, they make the key, and the Owner gives their role back. The key
   * carries their role, as one made before a demotion does.
   */
  developerKeyOf(member: Member, name?: string): Promise<string>;
  /** Sends requests with any API key. */
  withKey(apiKey: string): Caller & { fetch: typeof fetch };
}

export interface TestApi {
  /** A `fetch` with no credentials attached. */
  fetch: typeof fetch;
  /** The key this API signs bundles with; pass it as the SDK's `publicKeys`. */
  publicKeys: Readonly<Record<string, string>>;
  /** Every email the API has sent, oldest first. */
  outbox: Mail[];
  /** Every test send, oldest first (they go through their own sender, not `outbox`). */
  testSends: SentMail[];
  /** Every email built-in sending sent (`POST /v1/send`), oldest first. */
  builtinSends: SentMail[];
  /** Every request a Provider connection made to a provider's HTTP API, oldest first. */
  providerRequests: ProviderRequest[];
  /**
   * Livery's SES identities for own domains (docs/adr/0059), in memory: `verify(domain)` is SES
   * finding the domain's DNS records.
   */
  identities: MemoryIdentities;
  /** Every SNS subscription the API confirmed (the `SubscribeURL`s it fetched). */
  snsConfirmations: string[];
  /** Posts a body to the SES notifications webhook, as SNS does (`sns-fixtures.ts` signs it). */
  postSns(body: string): Promise<Response>;
  /**
   * A new person who signed in (which made their Account and its first Workspace), then created
   * a Workspace named `name` in that Account, and a CLI key as its Owner. With `layout`, the
   * Workspace starts with that Layout in place of the default one (as if it had always had it).
   */
  createWorkspace(name: string, options?: { layout?: string }): Promise<WorkspaceSession>;
  /**
   * Signs up with email and password, and the name the sign-up form asks for (by default the
   * email's first part).
   */
  signUp(email: string, password?: string, name?: string): Promise<Person>;
  /** Signs in with a magic link (which also verifies the email address). */
  signInWithMagicLink(email: string): Promise<Person>;
  /**
   * Continues with Google or GitHub (docs/adr/0115) as the editor's button does, as `profile` at
   * the provider: asks the API where to go, then comes back to its callback with a code for that
   * profile. `location` is where the callback sends the browser (the editor, or its sign-in page
   * with `?error=`), `person` who it signed in, if anyone, and `start` the provider's URL the
   * API sent the browser to.
   */
  continueWith(
    provider: SignInProvider,
    profile: ProviderProfile,
  ): Promise<{ location: URL; person: Person | undefined; start: URL }>;
  /** What's stored of `email`'s sign-ins besides passwords: each provider and its tokens. */
  signInCredentials(email: string): Promise<
    {
      providerId: string;
      accessToken: string | null;
      refreshToken: string | null;
      idToken: string | null;
      accessTokenExpiresAt: Date | null;
      refreshTokenExpiresAt: Date | null;
    }[]
  >;
  /**
   * Someone signed in by `response`, which set a session cookie (an invitation link's join).
   * Throws when it set none.
   */
  signedInBy(email: string, response: Response): Person;
  /** Runs a read-only catalog query (pg_tables, pg_roles, ...) as the app role. */
  catalog<T>(query: string): Promise<T[]>;
  /** Selects Template keys with no Workspace filter, to prove RLS is the backstop. */
  unfilteredTemplateKeys(workspaceId: string): Promise<string[]>;
  /** Selects Workspace names with no Account filter inside `withAccount()`, as RLS's backstop. */
  unfilteredAccountWorkspaces(accountId: string): Promise<string[]>;
  /** The Account IDs and Account memberships a Workspace's own transaction can see, unfiltered. */
  accountRowsSeenFrom(
    workspaceId: string,
  ): Promise<{ accounts: string[]; accountMembers: string[] }>;
  /**
   * A key in the form Livery made before v3 (`lv_sdk_…` or, with its Member, `lv_cli_…`), stored
   * as the v3 migration leaves such keys: a Workspace live key. No route makes these any more.
   */
  legacyKey(workspaceId: string, type: "sdk" | "cli", memberId?: string): Promise<string>;
  /** The API's database, for operator scripts that run beside the API (resign-manifests). */
  db: Database;
  /**
   * Resolves once every background job sent so far (a common Template's fan-out, with its
   * retries) has finished, as if the worker had caught up.
   */
  jobsDone(): Promise<void>;
  /**
   * The worker's notification round (docs/adr/0065), as its cron runs it every minute: sends the
   * notifications whose 10 minutes are up, by the test's `clock`. Resolves to how many it sent.
   */
  notificationRound(): Promise<number>;
  close(): Promise<void>;
}

async function openTestDatabase(): Promise<Database> {
  if (process.env.LIVERY_TEST_DB === "postgres") {
    return openPostgresDatabase(await createTestDatabaseUrl(inject("postgresOwnerUrl")));
  }
  return openPgliteDatabase();
}

/** A unique email address for a test person. */
export function testEmail(label = "person"): string {
  return `${label}-${randomUUID().slice(0, 8)}@example.test`;
}

function caller(appFetch: typeof fetch, baseHeaders: () => Record<string, string>): Caller {
  const send = (method: string, path: string, body?: unknown, headers = {}) =>
    appFetch(new URL(path, BASE_URL), {
      method,
      headers: { "content-type": "application/json", ...baseHeaders(), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return {
    get: (path, headers) => send("GET", path, undefined, headers),
    put: (path, body) => send("PUT", path, body),
    post: (path, body) => send("POST", path, body),
    patch: (path, body) => send("PATCH", path, body),
    delete: (path, body) => send("DELETE", path, body),
  };
}

function sessionCookie(response: Response): string {
  const cookies = response.headers.getSetCookie().map((header) => header.split(";")[0]!);
  const session = cookies.find((cookie) => cookie.startsWith("livery.session_token="));
  if (!session) throw new Error(`No session cookie (status ${response.status})`);
  return session;
}

function member(signedIn: Person, workspaceId: string, memberId: string): Member {
  const scoped = signedIn.in(workspaceId);
  return {
    ...scoped,
    memberId,
    workspaceId,
    async createKey(kind, name = `${kind} key`, mode = "live") {
      const response = await scoped.post("/v1/keys", { kind, mode, name });
      expect(response.status).toBe(201);
      return ((await response.json()) as { key: string }).key;
    },
  };
}

export const TEST_SEND_FROM = "Livery test <test@test.liverymail.com>";

/** Built-in sending's domain in tests. */
export const BUILTIN_DOMAIN = "mail.livery.test";

/** The tests' `LIVERY_SECRETS_KEY`: one key, `test-1`. */
export const TEST_SECRETS_KEY = `test-1:${Buffer.alloc(32, 7).toString("base64")}`;

/** A request a Provider connection made, as the provider received it. */
export interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Each provider's API, answering as it does when it accepts an email. */
export function acceptingProviders(request: Request): Response {
  const { hostname } = new URL(request.url);
  if (hostname === "api.resend.com") return Response.json({ id: "re-test-0001" });
  if (hostname.endsWith("sendgrid.com")) {
    return new Response(null, { status: 202, headers: { "x-message-id": "sg-test-0001" } });
  }
  if (hostname.endsWith("mailgun.net")) {
    return Response.json({ id: "<20261108.1@mg.acme.example>", message: "Queued. Thank you." });
  }
  if (hostname.endsWith("amazonaws.com")) return Response.json({ MessageId: "ses-test-0001" });
  return new Response("No such provider in the tests", { status: 404 });
}

/**
 * `bundles` and `images` swap the in-memory stores for others (the R2 stores against a fake
 * bucket). In-memory images are served by the API at `${BASE_URL}/images`.
 */
export async function createTestApi(
  options: {
    bundles?: BundleStore;
    images?: ImageStore;
    testSendLimits?: Partial<TestSendLimits>;
    /** Delivers test sends instead of the `testSends` outbox, for example one that fails. */
    testSender?: MailSender;
    /** Renders preview screenshots; none by default, like an API without a browser. */
    screenshots?: ScreenshotRenderer;
    /** Checks the links designs show; none by default, so no test fetches the internet. */
    links?: LinkChecker;
    /** A built editor to serve, as production does; none by default, like development. */
    editorDir?: string;
    /** What the served editor's pages say about its telemetry (docs/adr/0112); none by default. */
    editorTelemetry?: EditorTelemetry;
    /** The API's database; by default a fresh one in this run's lane (PGlite or postgres:17). */
    database?: Database;
    /** Turns on Better Auth's sign-in rate limits, which otherwise run in production only. */
    authRateLimit?: boolean;
    /** Requests per assistant grant on `/mcp`; the production default otherwise. */
    assistantRateLimit?: AssistantRateLimit;
    /**
     * The providers' HTTP APIs that Provider connections call (Resend, SendGrid, Mailgun, SES).
     * By default each answers as it does when it accepts an email; every request is recorded in
     * `providerRequests` either way.
     */
    providers?: (request: Request) => Response | Promise<Response>;
    /** Built-in sending's sender; by default an outbox kept in `builtinSends`. */
    builtinSender?: MailSender;
    /** Built-in sending switched off, as production is until LIVERY_BUILTIN_SENDING=on. */
    builtinSendingOff?: boolean;
    /** Livery's own mail (sign-in links, invitations) fails for the mail it's true of. */
    mailFails?: (mail: Mail) => boolean;
    /** `LIVERY_SECRETS_KEY`; a fixed test key by default, `null` for none. */
    secretsKeyring?: string | null;
    /** The Sent log's and notifications' clock. */
    clock?: () => Date;
    /** Lets SMTP reach this machine (the tests' SMTP server); true by default. */
    allowPrivateHosts?: boolean;
    /** Livery's SES identities for own domains; a fresh in-memory set (`identities`) by default. */
    identities?: SendingIdentities;
    /**
     * The plan signing up puts new Accounts on (docs/adr/0054). By default the plan script's
     * `development` plan, so a test's Owner can make more Workspaces than Free allows; `"free"`
     * signs up as production does.
     */
    accountPlan?: string;
    /** Awaited before each retry of a job, where pg-boss would wait between tries. */
    beforeJobRetry?: () => Promise<void>;
    /**
     * Turns Google or GitHub sign-in on (docs/adr/0115), with test apps whose token endpoints
     * and user API are faked (fake-sign-in-providers.ts). None by default, as when their
     * environment variables are unset.
     */
    signInProviders?: SignInProvider[];
    /**
     * Starts a pg-boss worker on the API's database, stores and mail (`startWorkerJobs`) that the
     * API sends its jobs to, as main.ts does with LIVERY_WORKER=inline (docs/adr/0113). Its jobs
     * run when pg-boss picks them up, so `jobsDone()` doesn't wait for them. In process by default.
     */
    worker?: (deps: WorkerDeps) => Promise<Worker>;
  } = {},
): Promise<TestApi> {
  const db = options.database ?? (await openTestDatabase());
  await definePlan(db, DEVELOPMENT_PLAN);
  const testSends = createMemoryOutbox();
  const builtin = createMemoryOutbox();
  const identities = createMemoryIdentities();
  const sns = createFakeSns();
  const providerRequests: ProviderRequest[] = [];
  const answer = options.providers ?? acceptingProviders;
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    providerRequests.push({
      url: request.url,
      headers: Object.fromEntries(request.headers.entries()),
      body: await request.clone().text(),
    });
    return answer(request);
  };
  const keyring = options.secretsKeyring === undefined ? TEST_SECRETS_KEY : options.secretsKeyring;
  const outbox: Mail[] = [];
  const mailer: Mailer = {
    send: async (mail) => {
      if (options.mailFails?.(mail)) throw new Error("The mail service is down");
      outbox.push(mail);
    },
  };
  const signer = createBundleSigner(generateSigningKey("test-key"));
  const bundles = options.bundles ?? createMemoryBundleStore();
  const images = options.images ?? createMemoryImageStore(`${BASE_URL}/images`);
  // The worker's jobs (a common Template's fan-out) run in this process, as in the dev API.
  const jobs = inlineJobs(options.beforeJobRetry);
  jobs.serve(jobHandlers({ db, bundles, images, signer }));
  // Or on a real pg-boss worker the test starts with the API's own deps, as main.ts does with
  // LIVERY_WORKER=inline.
  const worker = await options.worker?.({
    db,
    bundles,
    images,
    signer,
    mailer,
    identities: options.identities ?? identities,
  });
  const app = createApp({
    db,
    jobs: worker ?? jobs,
    notifications: { now: options.clock },
    bundles,
    images,
    signer,
    auth: {
      secret: AUTH_SECRET,
      baseUrl: BASE_URL,
      editorUrl: EDITOR_URL,
      mailer,
      rateLimit: options.authRateLimit,
      newAccountPlan: options.accountPlan ?? DEVELOPMENT_PLAN.name,
      signInProviders: Object.fromEntries(
        (options.signInProviders ?? []).map((provider) => [
          provider,
          { id: `${provider}-test-app`, secret: `${provider}-test-secret` },
        ]),
      ),
    },
    testSends: {
      sender: options.testSender ?? testSends,
      from: TEST_SEND_FROM,
      limits: options.testSendLimits,
    },
    screenshots: options.screenshots,
    links: options.links,
    editorDir: options.editorDir,
    editorTelemetry: options.editorTelemetry,
    assistantRateLimit: options.assistantRateLimit,
    sending: {
      builtin: options.builtinSendingOff ? noMailSender : (options.builtinSender ?? builtin),
      builtinOff: options.builtinSendingOff,
      builtinDomain: BUILTIN_DOMAIN,
      secrets: keyring === null ? undefined : secretsFromKeyring(keyring),
      providers: { fetch: providerFetch, allowPrivateHosts: options.allowPrivateHosts ?? true },
      identities: options.identities ?? identities,
      notifications: { topicArn: TEST_TOPIC_ARN, fetch: sns.fetch },
      now: options.clock,
    },
  });
  const appFetch: typeof fetch = async (input, init) => app.request(new Request(input, init));

  function person(email: string, cookie: string, workspaceId?: string): Person {
    const headers = () => ({
      cookie,
      origin: BASE_URL,
      ...(workspaceId ? { [WORKSPACE_HEADER]: workspaceId } : {}),
    });
    return {
      email,
      cookie,
      ...caller(appFetch, headers),
      in: (id) => person(email, cookie, id),
      postForm: (path, form) =>
        appFetch(new URL(path, BASE_URL), { method: "POST", headers: headers(), body: form }),
      async signOut() {
        const response = await caller(appFetch, headers).post("/v1/auth/sign-out", {});
        expect(response.status).toBe(200);
      },
    };
  }

  function withKey(apiKey: string) {
    const authed: typeof fetch = (input, init) => {
      const request = new Request(input, init);
      request.headers.set("authorization", `Bearer ${apiKey}`);
      return appFetch(request);
    };
    return { fetch: authed, ...caller(authed, () => ({})) };
  }

  async function signInWithMagicLink(email: string): Promise<Person> {
    const requested = await caller(appFetch, () => ({ origin: BASE_URL })).post(
      "/v1/auth/sign-in/magic-link",
      { email, callbackURL: "/" },
    );
    expect(requested.status).toBe(200);
    const mail = outbox.findLast((m) => m.to === email && m.subject === "Sign in to Livery");
    const link = mail?.text.match(/https?:\/\/\S+/)?.[0];
    if (!link) throw new Error(`No magic link was sent to ${email}`);
    const verified = await appFetch(link, { redirect: "manual" });
    return person(email, sessionCookie(verified));
  }

  if (options.signInProviders?.length) installFakeSignInProviders();

  async function continueWith(provider: SignInProvider, profile: ProviderProfile) {
    const started = await caller(appFetch, () => ({ origin: BASE_URL })).post(
      "/v1/auth/sign-in/social",
      {
        provider,
        callbackURL: `${BASE_URL}/`,
        newUserCallbackURL: `${BASE_URL}/`,
        errorCallbackURL: `${BASE_URL}/sign-in?via=${provider}`,
        disableRedirect: true,
      },
    );
    expect(started.status).toBe(200);
    const start = new URL(((await started.json()) as { url: string }).url);
    // The browser keeps the cookie starting set (the state); the provider sends it back here.
    const cookies = started.headers
      .getSetCookie()
      .map((header) => header.split(";")[0]!)
      .join("; ");
    const callback = new URL(`/v1/auth/callback/${provider}`, BASE_URL);
    callback.searchParams.set("code", providerCode(profile));
    callback.searchParams.set("state", start.searchParams.get("state") ?? "");
    const returned = await appFetch(callback, { headers: { cookie: cookies }, redirect: "manual" });
    expect(returned.status).toBe(302);
    const location = new URL(returned.headers.get("location") ?? "", BASE_URL);
    const signedIn = returned.headers
      .getSetCookie()
      .some((header) => header.startsWith("livery.session_token=") && !/max-age=0/i.test(header));
    return {
      location,
      start,
      person: signedIn ? person(profile.email, sessionCookie(returned)) : undefined,
    };
  }

  async function signInCredentials(email: string) {
    // Read as Better Auth reads them, in the auth scope (docs/adr/0010).
    const adapter = authAdapter(db, { users, credentials })({
      user: { modelName: "users" },
      account: { modelName: "credentials", fields: { accountId: "providerUserId" } },
    });
    const found = await adapter.findOne<{ id: string }>({
      model: "user",
      where: [{ field: "email", value: email.toLowerCase() }],
    });
    if (!found) return [];
    const rows = await adapter.findMany<{
      providerId: string;
      accessToken: string | null;
      refreshToken: string | null;
      idToken: string | null;
      accessTokenExpiresAt: Date | null;
      refreshTokenExpiresAt: Date | null;
    }>({ model: "account", where: [{ field: "userId", value: found.id }] });
    return rows
      .filter((row) => row.providerId !== "credential")
      .map((row) => ({
        providerId: row.providerId,
        accessToken: row.accessToken ?? null,
        refreshToken: row.refreshToken ?? null,
        idToken: row.idToken ?? null,
        accessTokenExpiresAt: row.accessTokenExpiresAt ?? null,
        refreshTokenExpiresAt: row.refreshTokenExpiresAt ?? null,
      }));
  }

  return {
    fetch: appFetch,
    publicKeys: signer.publicKeys,
    continueWith,
    signInCredentials,
    outbox,
    testSends: testSends.sent,
    builtinSends: builtin.sent,
    providerRequests,
    identities,
    snsConfirmations: sns.confirmed,
    async postSns(body) {
      return appFetch(new URL("/webhooks/ses", BASE_URL), {
        method: "POST",
        headers: {
          "content-type": "text/plain; charset=UTF-8",
          "x-amz-sns-message-type": "Notification",
        },
        body,
      });
    },
    signInWithMagicLink,
    signedInBy: (email, response) => person(email, sessionCookie(response)),

    async signUp(email, password = "correct horse battery staple", name = email.split("@")[0]) {
      const response = await caller(appFetch, () => ({ origin: BASE_URL })).post(
        "/v1/auth/sign-up/email",
        { email, password, name },
      );
      expect(response.status).toBe(200);
      return person(email, sessionCookie(response));
    },

    async createWorkspace(name, { layout } = {}) {
      const signedIn = await signInWithMagicLink(testEmail("owner"));
      const created = await signedIn.post("/v1/workspaces", { name });
      expect(created.status).toBe(201);
      const { workspaceId, accountId } = (await created.json()) as {
        workspaceId: string;
        accountId: string;
      };
      if (layout !== undefined) {
        await withWorkspace(db, workspaceId, (tx) => tx.update(layouts).set({ mjml: layout }));
      }
      const me = await signedIn.in(workspaceId).get("/v1/me");
      const { memberId: ownerId } = (await me.json()) as { memberId: string };
      const owner = member(signedIn, workspaceId, ownerId);
      const apiKey = await owner.createKey("developer", "owner cli");
      let sdkKey: Promise<string> | undefined;

      return {
        workspaceId,
        accountId,
        apiKey,
        sdkKey: () => (sdkKey ??= owner.createKey("send", "owner sdk")),
        owner,
        withKey,
        ...withKey(apiKey),

        async addMember(role) {
          const email = testEmail(role);
          const invited = await owner.post("/v1/invitations", { email, role });
          expect(invited.status).toBe(201);
          const { invitationId } = (await invited.json()) as { invitationId: string };
          const invitee = await signInWithMagicLink(email);
          const accepted = await invitee.post(`/v1/invitations/${invitationId}/accept`);
          expect(accepted.status).toBe(200);
          const { memberId } = (await accepted.json()) as { memberId: string };
          return member(invitee, workspaceId, memberId);
        },

        async developerKeyOf(someone, keyName = "developer key") {
          const { role } = (await (await someone.get("/v1/me")).json()) as { role: Role };
          const setRole = async (to: Role) =>
            expect(
              (await owner.patch(`/v1/members/${someone.memberId}`, { role: to })).status,
            ).toBe(200);
          await setRole("manager");
          const key = await someone.createKey("developer", keyName);
          await setRole(role);
          return key;
        },
      };
    },

    async catalog<T>(query: string) {
      return withWorkspace(db, randomUUID(), (tx) =>
        tx.execute<T & object>(sql.raw(query), "objects"),
      );
    },

    async unfilteredTemplateKeys(workspaceId) {
      const rows = await withWorkspace(db, workspaceId, (tx) =>
        tx.select({ key: templates.key }).from(templates).orderBy(templates.key),
      );
      return rows.map((row) => row.key);
    },

    async unfilteredAccountWorkspaces(accountId) {
      const rows = await withAccount(db, accountId, (tx) =>
        tx.select({ name: workspaces.name }).from(workspaces).orderBy(workspaces.name),
      );
      return rows.map((row) => row.name);
    },

    async accountRowsSeenFrom(workspaceId) {
      return withWorkspace(db, workspaceId, async (tx) => ({
        accounts: (await tx.select({ id: accounts.id }).from(accounts)).map((row) => row.id),
        accountMembers: (
          await tx.select({ accountId: accountMembers.accountId }).from(accountMembers)
        ).map((row) => row.accountId),
      }));
    },

    async legacyKey(workspaceId, type, memberId) {
      const letters = "abcdefghijklmnopqrstuvwxyz";
      const secret = Array.from({ length: 64 }, (_, i) => letters[(i * 7) % 26]).join("");
      const key = `lv_${type}_${workspaceId}_${randomUUID().replaceAll("-", "")}${secret}`;
      const kind = type === "sdk" ? "send" : "developer";
      await withWorkspace(db, workspaceId, async (tx) => {
        const [workspace] = await tx
          .select({ accountId: workspaces.accountId })
          .from(workspaces)
          .where(sql`${workspaces.id} = ${workspaceId}`);
        await tx.insert(apiKeys).values({
          configId: kind,
          kind,
          mode: "live",
          scope: "workspace",
          scopeId: workspaceId,
          workspaceId,
          accountId: workspace!.accountId,
          name: `legacy ${type}`,
          start: key.slice(0, 6),
          prefix: `lv_${type}_${workspaceId}_`,
          key: createHash("sha256").update(key).digest("base64url"),
          metadata: memberId ? JSON.stringify({ memberId }) : null,
          permissions:
            type === "sdk" ? JSON.stringify({ bundle: ["read"], alert: ["create"] }) : null,
        });
      });
      return key;
    },

    db,
    jobsDone: () => jobs.idle(),
    notificationRound: notificationRound(db, mailer, { now: options.clock }),
    async close() {
      await jobs.idle();
      await worker?.stop();
      await db.close();
    },
  };
}
