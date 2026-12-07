/**
 * The development API: what `pnpm dev` serves, and what the reference app runs against. An
 * in-memory PGlite, a throwaway signing key and a seeded dev person who owns an Account ("Dev")
 * whose first Workspace has a developer key and a send key, made through the real sign-up and
 * key endpoints. With `examples` (`pnpm dev`), the Account also gets two ready Workspaces with
 * published emails (`DEV_EXAMPLES`) and an Account send key, so a person opening the editor
 * sees something to work with.
 */
import { randomBytes } from "node:crypto";
import { PlanSettings, WORKSPACE_HEADER, type EditorTelemetry } from "@livery/contract";
import { z } from "zod";
import { createApp } from "./app.ts";
import { createAuth, type AuthSettings, type Mailer } from "./auth/better-auth.ts";
import { jobHandlers } from "./common-publish.ts";
import { inlineJobs } from "./jobs.ts";
import { notificationRound } from "./notifications.ts";
import type { App } from "./context.ts";
import { openPgliteDatabase } from "./db/client.ts";
import { definePlan, DEVELOPMENT_PLAN, setPlan } from "./plans.ts";
import { secretsFromEnv } from "./secrets.ts";
import { createMemoryOutbox, type MailSender } from "./mail/mail.ts";
import { createMemoryIdentities, type MemoryIdentities } from "./mail/ses-identities.ts";
import type { LinkChecker } from "./link-checks.ts";
import type { ScreenshotRenderer } from "./screenshots.ts";
import { createBundleSigner, generateSigningKey, type BundleSigner } from "./signing.ts";
import { createMemoryBundleStore } from "./storage/bundle-store.ts";
import { createMemoryImageStore } from "./storage/image-store.ts";

export interface DevWorkspace {
  email: string;
  password: string;
  workspaceId: string;
  /**
   * The Owner's live developer key (`lv_live_developer_...`): push, drafts and publish
   * requests. Publishing with it is refused unless the Workspace lets agents publish
   * (docs/adr/0022).
   */
  cliKey: string;
  /** A live send key (`lv_live_send_...`): reads published bundles and posts alert events. */
  sdkKey: string;
}

/** An example Workspace of the dev Account, as `examples` made it. */
export interface DevExampleWorkspace {
  workspaceId: string;
  name: string;
  slug: string;
  /** Its emails' keys, each published. */
  templates: string[];
}

/** What `examples` adds to the dev Account. */
export interface DevExamples {
  accountId: string;
  /** A live Account send key (`lv_live_send_...`), which names a Workspace on each call. */
  sendKey: string;
  workspaces: DevExampleWorkspace[];
}

export interface DevApi {
  app: App;
  /** Calls the app in memory; `input` must be under `baseUrl`. */
  fetch: typeof fetch;
  /** Pass as the SDK's `publicKeys`: the throwaway key bundles are signed with. */
  publicKeys: Readonly<Record<string, string>>;
  dev: DevWorkspace;
  /** The example Workspaces, with `examples`. */
  examples?: DevExamples;
  /** Own domains' SES identities, in memory: `POST /dev/sending-domains/verify` verifies one. */
  identities: MemoryIdentities;
  /**
   * Proves the sign-in email of the person who signed up with `email`, as opening an emailed
   * sign-in link would, but keeps their password (docs/adr/0071): `POST /dev/proven-emails`
   * `{email}` runs it, so the e2e suite's people can send themselves tests. False for nobody.
   */
  proveEmail(email: string): Promise<boolean>;
  /**
   * Defines `plan` and puts the Account on it, as the operator's plan script does
   * (docs/adr/0054): `POST /dev/plan` runs it, so the e2e suite can reach an allowance.
   */
  setPlan(accountId: string, plan: PlanSettings): Promise<void>;
  close(): Promise<void>;
}

/**
 * The dev person's password unless `password` names another. Fixed, so restarting the dev API
 * (which wipes its in-memory database) doesn't change it. The dev API never runs in production.
 */
export const DEV_PASSWORD = "livery-dev";

/** Built-in sending's domain in development: each Workspace sends as `<slug>@mail.livery.local`. */
export const DEV_BUILTIN_DOMAIN = "mail.livery.local";

/** The From of test sends in development (they never leave the process). */
export const DEV_TEST_SEND_FROM = "Livery test <test@test.liverymail.com>";

export interface DevApiOptions {
  /** The API's public origin, such as `http://localhost:8787`. */
  baseUrl: string;
  /** The dev person's password. Defaults to `DEV_PASSWORD`. */
  password?: string;
  /** Where sign-in and invitation emails go. Defaults to printing them to stdout. */
  mailer?: Mailer;
  /** Where test sends go. Defaults to an outbox in memory that prints each one to stdout. */
  testSender?: MailSender;
  /**
   * Where built-in sending (`POST /v1/send`) goes: the dev outbox, never a real inbox (docs/adr/0051).
   * Defaults to where test sends go.
   */
  builtinSender?: MailSender;
  /** Defaults to a fresh throwaway key. */
  signer?: BundleSigner;
  /** Better Auth's secret. Defaults to a random one, so sessions end with the process. */
  secret?: string;
  /** Origins allowed to call sign-in besides `baseUrl`, such as the editor's dev server. */
  trustedOrigins?: string[];
  /** The editor's origin, which invitation emails link to. Defaults to `baseUrl`. */
  editorUrl?: string;
  /**
   * Continue with Google or GitHub (docs/adr/0115), for whoever sets up an OAuth app of their own
   * for development. None by default.
   */
  signInProviders?: AuthSettings["signInProviders"];
  /** Renders preview screenshots. None by default. */
  screenshots?: ScreenshotRenderer;
  /** Checks the links designs show before a publish. None by default. */
  links?: LinkChecker;
  /** A built editor to serve on `baseUrl`, to try the production build locally. */
  editorDir?: string;
  /** Where that editor reports errors and product events (docs/adr/0112); none by default. */
  editorTelemetry?: EditorTelemetry;
  /**
   * Also give the dev Account the example Workspaces (`DEV_EXAMPLES`), each with published
   * emails made from Starters, and an Account send key. `pnpm dev` does; tests and the reference
   * app don't, so the dev Workspace is all they find.
   */
  examples?: boolean;
}

/**
 * The dev Account's example Workspaces: a building and a café, each with its Brand, details and
 * a few emails from the built-in Starters, published.
 */
export const DEV_EXAMPLES = [
  {
    name: "Maple Court",
    slug: "maple-court",
    theme: {
      primaryColor: "#1d4ed8",
      senderName: "Maple Court",
      senderAddress: "hello@maple-court.example",
    },
    details: {
      address: "12 Maple Street, Springfield",
      phone: "+1 555 0100",
      email: "hello@maple-court.example",
      website: "https://maple-court.example",
    },
    emails: [
      { key: "welcome", name: "Welcome", starter: "welcome" },
      { key: "newsletter", name: "Monthly news", starter: "newsletter" },
      { key: "password_reset", name: "Password reset", starter: "password_reset" },
    ],
  },
  {
    name: "Corner Café",
    slug: "corner-cafe",
    theme: {
      primaryColor: "#b45309",
      senderName: "Corner Café",
      senderAddress: "hello@corner-cafe.example",
    },
    details: {
      address: "3 Market Square, Springfield",
      phone: "+1 555 0123",
      email: "hello@corner-cafe.example",
      website: "https://corner-cafe.example",
    },
    emails: [
      { key: "booking_confirmation", name: "Table booked", starter: "booking_confirmation" },
      { key: "receipt", name: "Receipt", starter: "receipt" },
    ],
  },
] as const;

export async function startDevApi(options: DevApiOptions): Promise<DevApi> {
  const { baseUrl } = options;
  const signer = options.signer ?? createBundleSigner(generateSigningKey("dev"));
  const db = await openPgliteDatabase();
  const testSender =
    options.testSender ??
    createMemoryOutbox({
      onSend: ({ to, subject, messageId }) =>
        console.log(JSON.stringify({ testSend: { to, subject, messageId } })),
    });
  const bundles = createMemoryBundleStore();
  const images = createMemoryImageStore(`${baseUrl}/images`);
  // No worker process in development: background jobs run in this one.
  const jobs = inlineJobs();
  jobs.serve(jobHandlers({ db, bundles, signer, images }));
  const identities = createMemoryIdentities();
  // People signing up here (the dev person, the e2e suite's, the reference app's) get a plan with
  // more Workspaces than Free, defined as the operator's plan script would (docs/adr/0054).
  await definePlan(db, DEVELOPMENT_PLAN);
  const mailer: Mailer = options.mailer ?? {
    send: async (mail) => console.log(JSON.stringify({ mail })),
  };
  // The worker's notification round (docs/adr/0065), every minute, as its cron would.
  const round = notificationRound(db, mailer);
  const rounds = setInterval(() => void round().catch((error) => console.error(error)), 60_000);
  rounds.unref();
  const authSettings: AuthSettings = {
    secret: options.secret ?? randomBytes(32).toString("hex"),
    baseUrl,
    mailer,
    trustedOrigins: options.trustedOrigins,
    editorUrl: options.editorUrl,
    newAccountPlan: DEVELOPMENT_PLAN.name,
    signInProviders: options.signInProviders,
  };
  // The app's own auth, on the same database, for what only the dev API does to people.
  const devAuth = createAuth(db, authSettings);
  const app = createApp({
    db,
    jobs,
    bundles,
    images,
    signer,
    auth: authSettings,
    testSends: { sender: testSender, from: DEV_TEST_SEND_FROM },
    sending: {
      builtin: options.builtinSender ?? testSender,
      builtinDomain: DEV_BUILTIN_DOMAIN,
      // Own domains never reach AWS here: a domain verifies when /dev/sending-domains/verify says.
      identities,
      // A throwaway key: the in-memory database's connections end with the process.
      secrets: secretsFromEnv({}, { production: false }),
      // Local SMTP servers (Mailpit, a test server) work in development.
      providers: { allowPrivateHosts: true },
    },
    screenshots: options.screenshots,
    links: options.links,
    editorDir: options.editorDir,
    editorTelemetry: options.editorTelemetry,
  });
  const appFetch: typeof fetch = async (input, init) => app.request(new Request(input, init));
  const { cookie, ...dev } = await seedDevWorkspace(
    appFetch,
    baseUrl,
    options.password ?? DEV_PASSWORD,
  );
  // The dev person signs in with a password and sends themselves tests at once (docs/adr/0071).
  await devAuth.proveEmail(dev.email);
  const examples = options.examples ? await seedExamples(appFetch, baseUrl, cookie) : undefined;
  return {
    app,
    fetch: appFetch,
    publicKeys: signer.publicKeys,
    dev,
    ...(examples && { examples }),
    identities,
    proveEmail: (email) => devAuth.proveEmail(email),
    async setPlan(accountId, plan) {
      await definePlan(db, plan);
      await setPlan(db, plan.name, [accountId]);
    },
    async close() {
      clearInterval(rounds);
      await jobs.idle();
      await db.close();
    },
  };
}

/**
 * What the in-memory API serves (main.ts, never with Postgres): the app, plus a route for people
 * trying Livery locally and for the editor's e2e suite: `GET /dev/outbox` lists the mail sent so
 * far (sign-in links, invitations, test sends), `POST /dev/sending-domains/verify?domain=`
 * stands in for SES finding a domain's DNS records (docs/adr/0059), `POST /dev/proven-emails`
 * `{email}` for a person opening an emailed sign-in link (docs/adr/0071), and `POST /dev/plan`
 * `{accountId, plan}` for the operator's plan script (docs/adr/0054).
 */
export function devRequestHandler(
  devApi: DevApi,
  outbox: { sent: readonly unknown[] },
): (request: Request) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === "/dev/outbox") return Response.json({ mail: outbox.sent });
    if (pathname === "/dev/sending-domains/verify" && request.method === "POST") {
      const verified = devApi.identities.verify(url.searchParams.get("domain") ?? "");
      return Response.json({ verified }, { status: verified ? 200 : 404 });
    }
    if (pathname === "/dev/proven-emails" && request.method === "POST") {
      const parsed = DevProvenEmail.safeParse(await request.json().catch(() => undefined));
      if (!parsed.success) return Response.json({ error: parsed.error.issues }, { status: 400 });
      const proven = await devApi.proveEmail(parsed.data.email);
      return Response.json({ proven }, { status: proven ? 200 : 404 });
    }
    if (pathname === "/dev/plan" && request.method === "POST") {
      const parsed = DevPlanRequest.safeParse(await request.json().catch(() => undefined));
      if (!parsed.success) return Response.json({ error: parsed.error.issues }, { status: 400 });
      await devApi.setPlan(parsed.data.accountId, parsed.data.plan);
      return Response.json(parsed.data.plan);
    }
    return devApi.app.fetch(request);
  };
}

const DevPlanRequest = z.object({ accountId: z.uuid(), plan: PlanSettings });
const DevProvenEmail = z.object({ email: z.email() });

/** Signs up a dev person through the real endpoints, then makes a Workspace and both keys. */
async function seedDevWorkspace(
  appFetch: typeof fetch,
  baseUrl: string,
  password: string,
): Promise<DevWorkspace & { cookie: string }> {
  async function call(path: string, body: unknown, headers: Record<string, string> = {}) {
    const response = await appFetch(new URL(path, baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl, ...headers },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} failed with ${response.status}`);
    return response;
  }

  const email = "dev@livery.local";
  const signedUp = await call("/v1/auth/sign-up/email", { email, password, name: "Dev" });
  const cookie = signedUp.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  // Signing up made the dev person's Account, "Dev", with its first Workspace, also "Dev".
  const listed = await appFetch(new URL("/v1/workspaces", baseUrl), { headers: { cookie } });
  const [first] = ((await listed.json()) as { workspaces: { workspaceId: string }[] }).workspaces;
  if (!first) throw new Error("Signing up the dev person made no Workspace");
  const { workspaceId } = first;
  const inWorkspace = { cookie, [WORKSPACE_HEADER]: workspaceId };
  const keyFor = async (kind: "developer" | "send") =>
    (
      (await (await call("/v1/keys", { kind, name: `dev ${kind}` }, inWorkspace)).json()) as {
        key: string;
      }
    ).key;
  return {
    email,
    password,
    workspaceId,
    cliKey: await keyFor("developer"),
    sdkKey: await keyFor("send"),
    cookie,
  };
}

/**
 * The example Workspaces in the dev person's Account, made as a person would in the editor
 * (New workspace, Brand, Settings › Details, New email from a Starter, Publish), and an Account
 * send key for them.
 */
async function seedExamples(
  appFetch: typeof fetch,
  baseUrl: string,
  cookie: string,
): Promise<DevExamples> {
  async function call(method: string, path: string, body?: unknown, workspace?: string) {
    const response = await appFetch(new URL(path, baseUrl), {
      method,
      headers: {
        cookie,
        origin: baseUrl,
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(workspace && { [WORKSPACE_HEADER]: workspace }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`${method} ${path} failed with ${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as Record<string, unknown>;
  }

  const { accounts } = (await call("GET", "/v1/accounts")) as {
    accounts: { accountId: string }[];
  };
  const accountId = accounts[0]!.accountId;
  const workspaces: DevExampleWorkspace[] = [];
  for (const example of DEV_EXAMPLES) {
    const { workspaceId } = (await call("POST", "/v1/workspaces", {
      name: example.name,
      slug: example.slug,
      accountId,
    })) as { workspaceId: string };
    for (const [field, value] of Object.entries(example.theme)) {
      await call("PUT", `/v1/theme/${field}`, { value }, workspaceId);
    }
    await call("PATCH", "/v1/details", { values: example.details }, workspaceId);
    for (const { key, name, starter } of example.emails) {
      const body = { schema: { type: "object", properties: {} }, sample: {}, source: "editor" };
      await call("PUT", `/v1/templates/${key}`, { ...body, name, starter }, workspaceId);
    }
    await call("POST", "/v1/publish", {}, workspaceId);
    workspaces.push({
      workspaceId,
      name: example.name,
      slug: example.slug,
      templates: example.emails.map((email) => email.key),
    });
  }
  const { key: sendKey } = (await call("POST", `/v1/accounts/${accountId}/keys`, {
    kind: "send",
    name: "dev examples",
  })) as { key: string };
  return { accountId, sendKey, workspaces };
}
