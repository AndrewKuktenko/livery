import {
  clearCommonTemplateText,
  clearCommonTemplateTranslation,
  createCommonTemplate,
  deleteAccountStarter,
  deleteCommonTemplate,
  getCommonTemplate,
  keepOwnVersion,
  listAccountStarters,
  listCommonTemplates,
  listCommonTemplateWorkspaces,
  lockCommonElement,
  previewCommonTemplate,
  previewCommonVersion,
  publishCommonTemplate,
  removeCommonTemplateLanguage,
  renameCommonTemplate,
  retryCommonTemplateWorkspace,
  saveAccountStarter,
  setCommonTemplateDesign,
  setCommonTemplateDetails,
  setCommonTemplateTargets,
  setCommonTemplateText,
  setCommonTemplateTranslation,
  testCommonTemplate,
  unlockCommonElement,
  useCommonVersion,
} from "@livery/contract";
import type { Context } from "hono";
import type { Auth } from "../auth/better-auth.ts";
import { requirePermission, requireSignedIn, signedInUserId } from "../auth/middleware.ts";
import { inLanguage } from "../audit-summary.ts";
import { sendDeliveries, sendRemovals } from "../common-publish.ts";
import type { NotificationEvents } from "../notification-events.ts";
import * as common from "../common-templates.ts";
import { errorBody, gate, type App, type AppDeps, type AppEnv } from "../context.ts";
import { withAccount } from "../db/client.ts";
import { authorOf } from "../versions.ts";
import { accountRoleOf } from "../workspaces.ts";
import { closeMootRequestsNow } from "../moot-requests.ts";
import { TestSendError, type TestSends } from "../test-sends.ts";
import { requireAccount } from "./accounts.ts";
import { testSendRefused } from "./refusals.ts";
import { htmlSlotRefusal } from "./slots.ts";
import { readTemplate } from "./templates.ts";
import { TemplateLimitError } from "../plans.ts";

/** A refusal from common-templates.ts, on a route that answers only 404. */
function missing(c: Context<AppEnv>, error: unknown) {
  if (!(error instanceof common.CommonTemplateError)) throw error;
  return c.json(errorBody(error.code, error.message), 404);
}

/** A refusal on a route that answers 400 (invalid input) or 404. */
function invalidOrMissing(c: Context<AppEnv>, error: unknown) {
  if (!(error instanceof common.CommonTemplateError)) throw error;
  const body = errorBody(error.code, error.message);
  return error.status === 400 ? c.json(body, 400) : c.json(body, 404);
}

/** A refusal of a publish: 409 (nothing new), 422 (doesn't compile) or 404. */
function publishRefused(c: Context<AppEnv>, error: unknown) {
  if (!(error instanceof common.CommonTemplateError)) throw error;
  const body = errorBody(error.code, error.message);
  if (error.status === 409) return c.json(body, 409);
  if (error.status === 422) {
    return c.json({ error: { ...body.error, checks: error.checks } }, 422);
  }
  return c.json(body, 404);
}

/**
 * Common Templates and common templates (docs/adr/0060). In the Account, its signed-in Owners and
 * Admins make, design and publish them; anyone else is told there's no such Account. In a
 * Workspace, "Use theirs" publishes, so it takes a Manager; "Keep mine" is a draft write.
 */
export function registerCommonTemplateRoutes(
  app: App,
  deps: AppDeps,
  events: NotificationEvents,
): void {
  const { db, jobs } = deps;
  for (const path of [
    "/v1/accounts/:accountId/common-templates",
    "/v1/accounts/:accountId/common-templates/*",
    "/v1/accounts/:accountId/starters",
    "/v1/accounts/:accountId/starters/*",
  ]) {
    app.use(path, requireAccount(db, "manageCommonTemplates"));
  }
  gate(app, useCommonVersion, requirePermission("publish"));

  /** What happens to the copies of Workspaces a common Template stops going to (ADR 0085). */
  async function retractionOf(
    c: Context<AppEnv>,
    accountId: string,
    remove: boolean,
  ): Promise<common.Retraction | undefined> {
    if (!remove) return { remove: false };
    const admin = await accountRoleOf(db, accountId, signedInUserId(c));
    return admin && { remove: true, memberId: admin.accountMemberId };
  }

  app.openapi(listCommonTemplates, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json({ commonTemplates: await common.listCommonTemplates(db, accountId) }, 200);
  });

  app.openapi(createCommonTemplate, async (c) => {
    const { accountId } = c.req.valid("param");
    try {
      return c.json(await common.createCommonTemplate(db, accountId, c.req.valid("json")), 201);
    } catch (error) {
      if (error instanceof TemplateLimitError) {
        return c.json(errorBody(error.code, error.message), 409);
      }
      return missing(c, error);
    }
  });

  app.openapi(getCommonTemplate, async (c) => {
    const { accountId, id } = c.req.valid("param");
    try {
      return c.json(await common.readCommonTemplate(db, accountId, id), 200);
    } catch (error) {
      return missing(c, error);
    }
  });

  app.openapi(renameCommonTemplate, async (c) => {
    const { accountId, id } = c.req.valid("param");
    const { name } = c.req.valid("json");
    try {
      return c.json(await common.renameCommonTemplate(db, accountId, id, name), 200);
    } catch (error) {
      return missing(c, error);
    }
  });

  app.openapi(setCommonTemplateDesign, async (c) => {
    const { accountId, id } = c.req.valid("param");
    const { design } = c.req.valid("json");
    try {
      const removedSlots = await common.setCommonDesign(db, accountId, id, design);
      return c.json({ design, removedSlots }, 200);
    } catch (error) {
      return invalidOrMissing(c, error);
    }
  });

  app.openapi(setCommonTemplateDetails, async (c) => {
    const { accountId, id } = c.req.valid("param");
    try {
      const set = await common.setCommonDetails(db, accountId, id, c.req.valid("json"));
      if ("details" in set) return c.json(set.details, 200);
      if ("accountField" in set) {
        return c.json(errorBody("account_field", set.accountField), 409);
      }
      // A text in another language than English says which, by name.
      const uses = set.inUse.map(
        ({ slot, locale, variables }) =>
          `"${slot}"${inLanguage(locale)} uses ${variables.join(", ")}`,
      );
      const message = `The email's text still uses a field this removes or renames (${uses.join("; ")}): take it out of the text first.`;
      return c.json(
        { error: { code: "variables_in_use" as const, message, slots: set.inUse } },
        409,
      );
    } catch (error) {
      return invalidOrMissing(c, error);
    }
  });

  app.openapi(setCommonTemplateText, async (c) => {
    const { accountId, id, slot } = c.req.valid("param");
    const { value } = c.req.valid("json");
    const notHtml = htmlSlotRefusal(slot, value);
    if (notHtml) return c.json(notHtml, 400);
    try {
      await common.setCommonText(db, accountId, id, slot, value);
      return c.json({ slot, value }, 200);
    } catch (error) {
      return invalidOrMissing(c, error);
    }
  });

  app.openapi(clearCommonTemplateText, async (c) => {
    const { accountId, id, slot } = c.req.valid("param");
    try {
      await common.setCommonText(db, accountId, id, slot, "");
      return c.body(null, 204);
    } catch (error) {
      return missing(c, error);
    }
  });

  app.openapi(setCommonTemplateTranslation, async (c) => {
    const { accountId, id, slot, locale } = c.req.valid("param");
    const { value } = c.req.valid("json");
    const notHtml = htmlSlotRefusal(slot, value);
    if (notHtml) return c.json(notHtml, 400);
    try {
      await common.setCommonText(db, accountId, id, slot, value, locale);
      return c.json({ slot, value }, 200);
    } catch (error) {
      return invalidOrMissing(c, error);
    }
  });

  app.openapi(clearCommonTemplateTranslation, async (c) => {
    const { accountId, id, slot, locale } = c.req.valid("param");
    try {
      await common.setCommonText(db, accountId, id, slot, "", locale);
      return c.body(null, 204);
    } catch (error) {
      return missing(c, error);
    }
  });

  app.openapi(removeCommonTemplateLanguage, async (c) => {
    const { accountId, id, locale } = c.req.valid("param");
    try {
      await common.removeCommonLanguage(db, accountId, id, locale);
      return c.body(null, 204);
    } catch (error) {
      return missing(c, error);
    }
  });

  app.openapi(lockCommonElement, async (c) => {
    const { accountId, id, elementId } = c.req.valid("param");
    try {
      return c.json(
        { locked: await common.setCommonLock(db, accountId, id, elementId, true) },
        200,
      );
    } catch (error) {
      return invalidOrMissing(c, error);
    }
  });

  app.openapi(unlockCommonElement, async (c) => {
    const { accountId, id, elementId } = c.req.valid("param");
    try {
      return c.json(
        { locked: await common.setCommonLock(db, accountId, id, elementId, false) },
        200,
      );
    } catch (error) {
      return missing(c, error);
    }
  });

  app.openapi(setCommonTemplateTargets, async (c) => {
    const { accountId, id } = c.req.valid("param");
    const { remove, ...targets } = c.req.valid("json");
    const retraction = await retractionOf(c, accountId, remove);
    if (!retraction) return c.json(errorBody("not_found", "No such Account"), 404);
    try {
      const set = await common.setCommonTargets(db, accountId, id, targets, retraction);
      await sendDeliveries(jobs, set.deliveries);
      await sendRemovals(jobs, set.removals);
      return c.json(set.template, 200);
    } catch (error) {
      return invalidOrMissing(c, error);
    }
  });

  app.openapi(publishCommonTemplate, async (c) => {
    const { accountId, id } = c.req.valid("param");
    const publisher = await accountRoleOf(db, accountId, signedInUserId(c));
    if (!publisher) return c.json(errorBody("not_found", "No such Account"), 404);
    try {
      const { revision, deliveries, taken } = await common.publishCommonTemplate(
        deps,
        accountId,
        id,
        publisher.accountMemberId,
      );
      await sendDeliveries(jobs, deliveries);
      // A Workspace with its own version keeps it: its Managers hear of the update instead.
      await events.commonUpdated(await common.ownCopiesOf(db, accountId, id));
      return c.json({ revision, queued: deliveries.length, taken }, 201);
    } catch (error) {
      return publishRefused(c, error);
    }
  });

  app.openapi(listCommonTemplateWorkspaces, async (c) => {
    const { accountId, id } = c.req.valid("param");
    try {
      return c.json({ workspaces: await common.commonTemplateWorkspaces(db, accountId, id) }, 200);
    } catch (error) {
      return missing(c, error);
    }
  });

  app.openapi(retryCommonTemplateWorkspace, async (c) => {
    const { accountId, id, workspaceId } = c.req.valid("param");
    try {
      const again = await common.retryCommonDelivery(db, accountId, id, workspaceId);
      if ("removal" in again) await sendRemovals(jobs, [again.removal]);
      else await sendDeliveries(jobs, [again.delivery]);
      const place = "removal" in again ? again.removal.workspaceId : again.delivery.workspaceId;
      const states = await common.commonTemplateWorkspaces(db, accountId, id);
      const state = states.find((s) => s.workspaceId === place)!;
      return c.json(state, 202);
    } catch (error) {
      if (error instanceof common.CommonTemplateError && error.status === 409) {
        return c.json(errorBody(error.code, error.message), 409);
      }
      if (error instanceof common.CommonTemplateError) {
        return c.json(errorBody(error.code, error.message), 404);
      }
      throw error;
    }
  });

  app.openapi(previewCommonTemplate, async (c) => {
    const { accountId, id } = c.req.valid("param");
    try {
      return c.json(
        await common.previewCommonTemplate(deps, accountId, id, c.req.valid("json")),
        200,
      );
    } catch (error) {
      if (error instanceof common.CommonTemplateError && error.status === 422) {
        const { code, message, checks } = error;
        return c.json({ error: { code, message, checks } }, 422);
      }
      if (error instanceof common.CommonTemplateError) {
        return c.json(errorBody(error.code, error.message), 404);
      }
      throw error;
    }
  });

  app.openapi(deleteCommonTemplate, async (c) => {
    const { accountId, id } = c.req.valid("param");
    const retraction = await retractionOf(c, accountId, c.req.valid("query").remove === "true");
    if (!retraction) return c.json(errorBody("not_found", "No such Account"), 404);
    try {
      await common.deleteCommonTemplate(deps, accountId, id, retraction);
      return c.body(null, 204);
    } catch (error) {
      if (!(error instanceof common.CommonTemplateError)) throw error;
      const body = errorBody(error.code, error.message);
      return error.status === 409 ? c.json(body, 409) : c.json(body, 404);
    }
  });

  app.openapi(listAccountStarters, async (c) => {
    const { accountId } = c.req.valid("param");
    const [account] = await withAccount(db, accountId, async (tx) =>
      common.accountNameRows(tx, accountId),
    );
    const rows = await common.listAccountStarters(db, accountId);
    const starters = rows.map(({ id, name }) => ({
      id,
      name,
      description: "",
      saved: true,
      account: account?.name ?? "",
    }));
    return c.json({ starters }, 200);
  });

  app.openapi(saveAccountStarter, async (c) => {
    const { accountId } = c.req.valid("param");
    const { name, commonTemplate } = c.req.valid("json");
    const content = await common.commonDraftOf(db, accountId, commonTemplate);
    if (!content) return c.json(errorBody("not_found", "No such common email"), 404);
    const { id, account } = await withAccount(db, accountId, async (tx) => ({
      id: await common.saveAccountStarter(tx, accountId, name, content),
      account: (await common.accountNameRows(tx, accountId))[0]?.name ?? "",
    }));
    return c.json({ id, name, description: "", saved: true, account }, 201);
  });

  app.openapi(deleteAccountStarter, async (c) => {
    const { accountId, id } = c.req.valid("param");
    if (!(await common.deleteAccountStarter(db, accountId, id))) {
      return c.json(errorBody("not_found", "No such common email"), 404);
    }
    return c.body(null, 204);
  });

  app.openapi(useCommonVersion, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    try {
      const author = authorOf(c.get("principal"));
      await common.useCommonVersion(deps, workspaceId, key, author);
      // Its drafts are the Account's again, live or not: requests for them have nothing left.
      await closeMootRequestsNow(db, workspaceId, author.memberId);
    } catch (error) {
      if (error instanceof common.CommonTemplateError && error.status === 422) {
        return c.json(errorBody(error.code, error.message), 422);
      }
      if (error instanceof common.CommonTemplateError) {
        return c.json(errorBody(error.code, error.message), 404);
      }
      throw error;
    }
    return c.json((await readTemplate(db, workspaceId, key))!, 200);
  });

  app.openapi(keepOwnVersion, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    try {
      await common.keepOwnVersion(db, workspaceId, key);
    } catch (error) {
      if (error instanceof common.CommonTemplateError && error.status === 409) {
        return c.json(errorBody(error.code, error.message), 409);
      }
      if (error instanceof common.CommonTemplateError) {
        return c.json(errorBody(error.code, error.message), 404);
      }
      throw error;
    }
    return c.json((await readTemplate(db, workspaceId, key))!, 200);
  });

  app.openapi(previewCommonVersion, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const { locale } = c.req.valid("query");
    try {
      return c.json(await common.previewCommonVersion(deps, workspaceId, key, locale), 200);
    } catch (error) {
      if (error instanceof common.CommonTemplateError && error.status === 422) {
        return c.json(errorBody(error.code, error.message), 422);
      }
      if (error instanceof common.CommonTemplateError) {
        return c.json(errorBody(error.code, error.message), 404);
      }
      throw error;
    }
  });
}

/**
 * A common email's Send test (docs/adr/0071's rules): the signed-in Owner or Admin gets the draft,
 * as the Workspace they chose would send it, at their own proven sign-in email, counted in that
 * Workspace's hourly limits under their Account membership.
 */
export function registerCommonTestSendRoute(
  app: App,
  deps: AppDeps,
  testSends: TestSends,
  auth: Auth,
): void {
  gate(app, testCommonTemplate, requireSignedIn());
  app.openapi(testCommonTemplate, async (c) => {
    const { accountId, id } = c.req.valid("param");
    const { workspace, locale } = c.req.valid("json");
    const userId = signedInUserId(c);
    try {
      const membership = await accountRoleOf(deps.db, accountId, userId);
      if (!membership) return c.json(errorBody("not_found", "No such Account"), 404);
      const { key, render } = await common.renderCommonTest(deps, accountId, id, workspace, locale);
      const sent = await testSends.sendCommon(
        {
          workspaceId: workspace.toLowerCase(),
          memberId: membership.accountMemberId,
          keyId: undefined,
        },
        key,
        await auth.signInEmail(userId),
        render,
      );
      return c.json(sent, 201);
    } catch (error) {
      if (error instanceof common.CommonTemplateError && error.status === 422) {
        const { code, message, checks } = error;
        return c.json({ error: { code, message, checks } }, 422);
      }
      if (error instanceof common.CommonTemplateError) {
        return c.json(errorBody(error.code, error.message), 404);
      }
      if (error instanceof TestSendError) return testSendRefused(c, error);
      throw error;
    }
  });
}
