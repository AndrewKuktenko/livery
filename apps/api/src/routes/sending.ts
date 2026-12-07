import {
  getAccountSending,
  getSendsFrom,
  getSentEmail,
  getWorkspaceSending,
  isUuid,
  listSentEmails,
  removeAccountConnection,
  removeWorkspaceConnection,
  sendEmail,
  sendToRecipients,
  setAccountConnection,
  type RecipientResult,
  setAccountSendingMethod,
  setWorkspaceConnection,
  setWorkspaceSendingMethod,
  testAccountConnection,
  testWorkspaceConnection,
} from "@livery/contract";
import { captureException } from "@sentry/node";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Auth } from "../auth/better-auth.ts";
import { requirePermission, requireSignedIn } from "../auth/middleware.ts";
import { errorBody, gate, type App, type AppEnv } from "../context.ts";
import type { Database } from "../db/client.ts";
import { SendingError, type Sending } from "../sending.ts";
import { requireAccount } from "./accounts.ts";

/**
 * Sending (docs/adr/0051) and the Sent log (docs/adr/0052). `POST /v1/send` takes send keys only.
 * A Workspace's sending is its Managers' to set, signed in; an Account's, its Owners' and
 * Admins'. "Test connection" goes to the signed-in person's own address and nowhere else.
 */
export function registerSendingRoutes(app: App, db: Database, auth: Auth, sending: Sending): void {
  gate(app, sendEmail, requireSendKey());
  // Send from the editor: a person, signed in, never a key (an app sends with POST /v1/send).
  gate(app, sendToRecipients, requirePermission("send"));
  gate(app, sendToRecipients, requireSignedIn());
  for (const route of [
    getWorkspaceSending,
    setWorkspaceSendingMethod,
    setWorkspaceConnection,
    removeWorkspaceConnection,
    testWorkspaceConnection,
  ]) {
    gate(app, route, requirePermission("manageSending"));
  }
  for (const route of [
    setWorkspaceSendingMethod,
    setWorkspaceConnection,
    removeWorkspaceConnection,
    testWorkspaceConnection,
  ]) {
    gate(app, route, requireSignedIn());
  }
  for (const route of [
    setAccountSendingMethod,
    setAccountConnection,
    removeAccountConnection,
    testAccountConnection,
  ]) {
    gate(app, route, requireAccount(db, "manageSending"));
  }

  app.openapi(sendEmail, async (c) => {
    const principal = c.get("principal");
    if (principal.kind !== "send") throw new Error("requireSendKey() lets only send keys through");
    // Livery sends for an Account's live keys once one of its Owners or Admins has proven their
    // email (docs/adr/0071): an unproven sign-up's address could be anyone's.
    if (
      principal.mode === "live" &&
      (await sendsFromLivery(principal.workspaceId)) &&
      !(await auth.accountProven(await sending.accountOf(principal.workspaceId)))
    ) {
      return c.json(errorBody("email_not_verified", ACCOUNT_NOT_PROVEN), 403);
    }
    try {
      return c.json(await sending.send(principal, c.req.valid("json")), 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  /** Whether the Workspace sends through Livery's built-in sending. */
  async function sendsFromLivery(workspaceId: string): Promise<boolean> {
    return (await sending.workspaceSending(workspaceId)).method === "builtin";
  }

  /** Whether the signed-in person's sign-in email is proven by an emailed link. */
  async function provenPerson(c: Context<AppEnv>): Promise<boolean> {
    const principal = c.get("principal");
    if (principal.kind === "send") return false;
    return (await auth.signInEmail(principal.userId))?.verified === true;
  }

  app.openapi(sendToRecipients, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const { recipients, locale } = c.req.valid("json");
    if ((await sendsFromLivery(workspaceId)) && !(await provenPerson(c))) {
      return c.json(errorBody("email_not_verified", PERSON_NOT_PROVEN), 403);
    }
    const caller = { workspaceId, keyId: null, mode: "live" as const };
    const results: RecipientResult[] = [];
    // One at a time, each through POST /v1/send's own path: the Sending method, what counts
    // against the allowance, and a Sent log row of its own.
    for (const { to, data } of recipients) {
      try {
        const sent = await sending.send(caller, {
          email: key,
          to,
          data,
          ...(locale && { locale }),
        });
        results.push({ to, status: "sent", sentId: sent.sentId });
      } catch (error) {
        if (!(error instanceof SendingError)) {
          // Some went out already: answering 500 would invite a retry that sends them again.
          if (results.length === 0) throw error;
          console.error(error);
          captureException(error);
          results.push({
            to,
            status: "failed",
            code: "internal_error",
            reason: "Something went wrong on Livery's side, so this one may not have gone out",
          });
          continue;
        }
        // Nothing published, or sending switched off, holds for everyone: no one was sent to.
        if (!error.sentId && results.length === 0) return refused(c, error);
        const row = error.sentId ? await sending.getSent(workspaceId, error.sentId) : undefined;
        results.push({
          to,
          status: row?.status === "failed" ? "failed" : "refused",
          ...(error.sentId && { sentId: error.sentId }),
          code: error.code,
          reason: error.message,
        });
      }
    }
    return c.json({ results }, 200);
  });

  app.openapi(listSentEmails, async (c) => {
    const { test, before, limit } = c.req.valid("query");
    return c.json(
      await sending.listSent(c.get("workspaceId"), { test: test === "true", before, limit }),
      200,
    );
  });

  app.openapi(getSentEmail, async (c) => {
    const { sentId } = c.req.valid("param");
    const email = isUuid(sentId) ? await sending.getSent(c.get("workspaceId"), sentId) : undefined;
    if (!email) return c.json(errorBody("not_found", "No such email in the Sent log"), 404);
    return c.json(email, 200);
  });

  app.openapi(getWorkspaceSending, async (c) => {
    return c.json(await sending.workspaceSending(c.get("workspaceId")), 200);
  });

  // Every member previews emails, so every member sees who they come from.
  app.openapi(getSendsFrom, async (c) => {
    return c.json(await sending.sendsFrom(c.get("workspaceId")), 200);
  });

  app.openapi(setWorkspaceSendingMethod, async (c) => {
    const { method } = c.req.valid("json");
    return c.json(await sending.setWorkspaceMethod(c.get("workspaceId"), method), 200);
  });

  app.openapi(setWorkspaceConnection, async (c) => {
    try {
      const input = c.req.valid("json");
      return c.json(await sending.setWorkspaceConnection(c.get("workspaceId"), input), 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.openapi(removeWorkspaceConnection, async (c) => {
    return c.json(await sending.removeWorkspaceConnection(c.get("workspaceId")), 200);
  });

  app.openapi(testWorkspaceConnection, async (c) => {
    const person = await auth.signedInUser(c.req.raw.headers);
    if (!person) return c.json(errorBody("forbidden", "Sign in to test a connection"), 403);
    if (!(await provenPerson(c))) {
      return c.json(errorBody("email_not_verified", PERSON_NOT_PROVEN), 403);
    }
    const body: { from?: unknown } = await c.req.json().catch(() => ({}));
    try {
      const from = typeof body.from === "string" ? body.from : undefined;
      return c.json(
        await sending.testConnection({ workspaceId: c.get("workspaceId") }, person.email, from),
        200,
      );
    } catch (error) {
      return refused(c, error);
    }
  });

  app.openapi(getAccountSending, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json(await sending.accountSending(accountId), 200);
  });

  app.openapi(setAccountSendingMethod, async (c) => {
    const { accountId } = c.req.valid("param");
    const { method } = c.req.valid("json");
    return c.json(await sending.setAccountMethod(accountId, method), 200);
  });

  app.openapi(setAccountConnection, async (c) => {
    const { accountId } = c.req.valid("param");
    try {
      return c.json(await sending.setAccountConnection(accountId, c.req.valid("json")), 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.openapi(removeAccountConnection, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json(await sending.removeAccountConnection(accountId), 200);
  });

  app.openapi(testAccountConnection, async (c) => {
    const { accountId } = c.req.valid("param");
    const person = await auth.signedInUser(c.req.raw.headers);
    if (!person) return c.json(errorBody("forbidden", "Sign in to test a connection"), 403);
    if (!(await provenPerson(c))) {
      return c.json(errorBody("email_not_verified", PERSON_NOT_PROVEN), 403);
    }
    try {
      return c.json(
        await sending.testConnection({ accountId }, person.email, c.req.valid("json").from),
        200,
      );
    } catch (error) {
      return refused(c, error);
    }
  });
}

const PERSON_NOT_PROVEN =
  "Confirm your email first: open the “Confirm your email” link Livery emailed you when you signed up, in the browser where you’re signed in (Send test in Livery sends it again).";
const ACCOUNT_NOT_PROVEN =
  "Livery sends this account's emails once one of its owners or admins confirms their email. Ask one of them to open the “Confirm your email” link Livery emailed them when they signed up, in the browser where they’re signed in (Send test in Livery sends it again).";

/** Only send keys call `POST /v1/send`: 403 for anyone else. */
function requireSendKey() {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (c.get("principal").kind !== "send") {
      return c.json(
        errorBody("forbidden", "Send with a send key (lv_live_send_… or lv_test_send_…)"),
        403,
      );
    }
    return next();
  });
}

/**
 * A `SendingError` as its error body, with the Sent log row when there is one: these routes'
 * and the Sending domain's (sending-domain.ts).
 */
// The contract's responses list every status a SendingError carries.
export function refused(c: Context<AppEnv>, error: unknown): any {
  if (!(error instanceof SendingError)) throw error;
  return c.json(
    {
      error: {
        code: error.code,
        message: error.message,
        ...(error.sentId && { sentId: error.sentId }),
      },
    },
    error.status,
  );
}
