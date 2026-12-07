import type { OpenAPIHono } from "@hono/zod-openapi";
import type { MiddlewareHandler } from "hono";
import type {
  AccountRole,
  AuditChange,
  EditorTelemetry,
  ErrorBody,
  KeyMode,
  Role,
} from "@livery/contract";
import type { AuthSettings } from "./auth/better-auth.ts";
import type { Database } from "./db/client.ts";
import type { JobQueue } from "./jobs.ts";
import type { NotificationOptions } from "./notifications.ts";
import type { AssistantRateLimit } from "./remote-mcp.ts";
import type { ScreenshotRenderer } from "./screenshots.ts";
import type { BundleSigner } from "./signing.ts";
import type { BundleStore } from "./storage/bundle-store.ts";
import type { SendingSettings } from "./sending.ts";
import type { TestSendSettings } from "./test-sends.ts";
import type { ImageStore } from "./storage/image-store.ts";
import type { LinkChecker } from "./link-checks.ts";

/** The API's version: `info.version` in /openapi.json, and what the MCP server reports. */
export const API_VERSION = "1";

/** Everything the app needs from the outside world. Tests pass PGlite and in-memory storage. */
export interface AppDeps {
  db: Database;
  bundles: BundleStore;
  /** Uploaded logos and header images. */
  images: ImageStore;
  signer: BundleSigner;
  auth: AuthSettings;
  /** Test sends: where they go, from which address, and their rate limits. */
  testSends: TestSendSettings;
  /** `POST /v1/send`: built-in sending, Provider connections' secrets and the providers. */
  sending: SendingSettings;
  /**
   * Where background jobs go (a common Template's fan-out, docs/adr/0060): pg-boss, which the
   * worker serves, in production; `inlineJobs()` in the dev API and the tests.
   */
  jobs: JobQueue;
  /** Notification emails' clock (docs/adr/0065); the real one by default. */
  notifications?: NotificationOptions;
  /** Requests per grant on `/mcp` (remote-mcp.ts). Defaults to `DEFAULT_ASSISTANT_RATE_LIMIT`. */
  assistantRateLimit?: AssistantRateLimit;
  /** Renders preview screenshots. Without it, previews say `screenshot_unavailable`. */
  screenshots?: ScreenshotRenderer;
  /**
   * Fetches the links designs show for the `links` publish check (docs/adr/0058). Without it, no
   * link is checked, as in tests that don't ask for it.
   */
  links?: LinkChecker;
  /**
   * The built editor (`apps/editor/dist`), served on the API's origin in production
   * (docs/adr/0029). Unset in development, where Vite serves it and proxies `/v1` here.
   */
  editorDir?: string;
  /**
   * Where the served editor reports errors and product events (docs/adr/0112), written into its
   * pages. Unset, the editor loads neither SDK.
   */
  editorTelemetry?: EditorTelemetry;
}

/**
 * Who is making a request (set by the `authenticate` middleware).
 *
 * - `member`: a person acting in a Workspace, signed in (`keyId` undefined) or through their
 *   developer key (a Workspace's, or an Account's naming this Workspace, docs/adr/0055). Their role is read on every request. An Owner or Admin of the Workspace's Account
 *   acts as a Manager (`accountRole` set) with no membership: `memberId` is then their Account
 *   membership's ID (docs/adr/0048). An assistant they connected acts as them too (`assistant`
 *   set, docs/adr/0033), and like a CLI key it is an agent: `keyId` is its grant's ID, so every
 *   rule that hangs on `keyId` (ADR 0011, 0022) holds for it.
 * - `send`: a send key, live or test: the Workspace's own, or an Account's naming this
 *   Workspace on the call. It sends (`POST /v1/send`), reads published bundles and posts alert
 *   events, nothing else.
 * - `person`: signed in without naming a Workspace; can list and create Workspaces, read their
 *   Accounts, and accept an invitation.
 */
export type Principal =
  | {
      kind: "member";
      workspaceId: string;
      memberId: string;
      userId: string;
      role: Role;
      /** Set when their Account role is what makes them a Manager here (docs/adr/0048). */
      accountRole?: AccountRole;
      keyId: string | undefined;
      /** Set when an assistant's access token made the request. */
      assistant?: { grantId: string; name: string };
    }
  | { kind: "send"; workspaceId: string; keyId: string; mode: KeyMode }
  | { kind: "person"; userId: string; email: string }
  /**
   * An Account developer key naming no Workspace, on the few routes that act on its Account
   * itself (`ACCOUNT_KEY_ROUTES` in auth/middleware.ts): its person, while an Owner or Admin.
   */
  | {
      kind: "account_key";
      accountId: string;
      userId: string;
      /** Their Account membership's ID, the key's member (docs/adr/0055). */
      accountMemberId: string;
      accountRole: AccountRole;
      keyId: string;
      /** A test key never delivers to a real inbox: it sends no invitation (docs/adr/0055). */
      mode: KeyMode;
    };

/**
 * Hono context variables set by middleware. `workspaceId` is set unless the principal is a
 * `person` or an `account_key`. `auditChange` is set by draft routes for the audit log (`recordChange` in audit.ts),
 * and `auditImplied` by a write that changed other drafts too (`recordImpliedWrites`).
 */
export interface AppEnv {
  Variables: {
    workspaceId: string;
    principal: Principal;
    auditChange: AuditChange | undefined;
    auditImplied: ImpliedWrite[] | undefined;
  };
}

/** A draft another write changed along with its own, recorded as its own audit entry. */
export interface ImpliedWrite {
  method: "PUT" | "DELETE";
  /** The draft route's path, as if it had been called: `/v1/templates/{key}/slots/{slot}/{locale}`. */
  path: string;
  change: AuditChange;
}

export type App = OpenAPIHono<AppEnv>;

/**
 * Registers middleware (a permission gate) for exactly one contract route, by the route's own
 * method and path, so renaming a route in the contract can't silently drop its gate.
 */
export function gate(
  app: App,
  route: { method: string; path: string },
  ...middleware: MiddlewareHandler<AppEnv>[]
): void {
  const path = route.path.replaceAll(/\{(\w+)\}/g, ":$1");
  app.on([route.method.toUpperCase()], [path], ...middleware);
}

export function errorBody(code: string, message: string): ErrorBody {
  return { error: { code, message } };
}
