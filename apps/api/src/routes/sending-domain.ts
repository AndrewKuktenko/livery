import {
  checkAccountSendingDomain,
  checkSendingDomain,
  getAccountSendingDomain,
  getSendingDomain,
  removeAccountSendingDomain,
  removeSendingDomain,
  setAccountSendingDomain,
  setSendingDomain,
} from "@livery/contract";
import { requirePermission, requireSignedIn } from "../auth/middleware.ts";
import { errorBody, gate, type App } from "../context.ts";
import type { Database } from "../db/client.ts";
import type { Sending } from "../sending.ts";
import { requireAccount } from "./accounts.ts";
import { refused } from "./sending.ts";

/** Where SNS posts SES's notifications for built-in sending (docs/adr/0059). */
export const SES_WEBHOOK_PATH = "/webhooks/ses";

/**
 * Built-in sending's own domains (docs/adr/0059): a Workspace's, its Managers' to set up, and its
 * Account's (docs/adr/0078), which every Workspace of it sends from: its Owners and Admins see it,
 * and only its Owners set it up. Both signed in to change. And the webhook SES's bounces and complaints arrive at, outside
 * `/v1`: it takes no Livery credential, only SNS's signature for the configured topic.
 */
export function registerSendingDomainRoutes(app: App, db: Database, sending: Sending): void {
  for (const route of [
    getSendingDomain,
    setSendingDomain,
    checkSendingDomain,
    removeSendingDomain,
  ]) {
    gate(app, route, requirePermission("manageSending"));
  }
  gate(app, getAccountSendingDomain, requireAccount(db, "manageSending"));
  for (const route of [
    setAccountSendingDomain,
    checkAccountSendingDomain,
    removeAccountSendingDomain,
  ]) {
    gate(app, route, requireAccount(db, "manageSendingDomain"));
  }
  for (const route of [
    setSendingDomain,
    removeSendingDomain,
    setAccountSendingDomain,
    removeAccountSendingDomain,
  ]) {
    gate(app, route, requireSignedIn());
  }

  app.openapi(getSendingDomain, async (c) => {
    return c.json(await sending.builtin.status(c.get("workspaceId")), 200);
  });

  app.openapi(setSendingDomain, async (c) => {
    try {
      const { fromAddress } = c.req.valid("json");
      const owner = { workspaceId: c.get("workspaceId") };
      return c.json(await sending.builtin.setDomain(owner, fromAddress), 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.openapi(checkSendingDomain, async (c) => {
    try {
      const checked = await sending.builtin.checkDomain({ workspaceId: c.get("workspaceId") });
      if (!checked) return c.json(errorBody("not_found", "No domain to check: add one first"), 404);
      return c.json(checked, 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.openapi(removeSendingDomain, async (c) => {
    try {
      return c.json(await sending.builtin.removeDomain({ workspaceId: c.get("workspaceId") }), 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.openapi(getAccountSendingDomain, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json(await sending.builtin.accountStatus(accountId.toLowerCase()), 200);
  });

  app.openapi(setAccountSendingDomain, async (c) => {
    try {
      const { fromAddress } = c.req.valid("json");
      const owner = { accountId: c.req.valid("param").accountId.toLowerCase() };
      return c.json(await sending.builtin.setDomain(owner, fromAddress), 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.openapi(checkAccountSendingDomain, async (c) => {
    try {
      const owner = { accountId: c.req.valid("param").accountId.toLowerCase() };
      const checked = await sending.builtin.checkDomain(owner);
      if (!checked) return c.json(errorBody("not_found", "No domain to check: add one first"), 404);
      return c.json(checked, 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.openapi(removeAccountSendingDomain, async (c) => {
    try {
      const owner = { accountId: c.req.valid("param").accountId.toLowerCase() };
      return c.json(await sending.builtin.removeDomain(owner), 200);
    } catch (error) {
      return refused(c, error);
    }
  });

  // SNS posts as text/plain, so the body is read as text and checked before it's parsed.
  app.post(SES_WEBHOOK_PATH, async (c) => {
    const answer = await sending.builtin.notification(await c.req.text());
    if (answer.status === 200) return c.json({ ok: true }, 200);
    return c.json(
      errorBody(
        answer.code ?? "forbidden",
        answer.status === 404
          ? "No SES notifications are expected here"
          : "Not a signed SNS message for this Livery's topic",
      ),
      answer.status,
    );
  });
}
