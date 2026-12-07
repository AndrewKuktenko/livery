import {
  canonicalJson,
  deleteTemplate,
  discardTemplateDrafts,
  getTemplate,
  listTemplates,
  pushTemplate,
  renameTemplate,
  setTemplateCritical,
  type ErrorBody,
  type SlotUsingVariables,
  type Template,
} from "@livery/contract";
import { and, eq } from "drizzle-orm";
import { requirePermission, requireSignedIn } from "../auth/middleware.ts";
import { roleCan } from "../auth/roles.ts";
import { errorBody, gate, type App, type AppDeps } from "../context.ts";
import {
  accountFieldRefusal,
  readWorkspaceAccountFields,
  withoutAccountKeys,
} from "../account-fields.ts";
import { copyColumns, withCommonCopies } from "../common-templates.ts";
import { markOwnVersion } from "../own-version.ts";
import { withWorkspace, type Database, type WorkspaceTx } from "../db/client.ts";
import { templates, workspaces } from "../db/schema.ts";
import { checkTemplateRoom, TemplateLimitError } from "../plans.ts";
import { sampleMismatches } from "../sample-check.ts";
import { describeSlotsUsingVariables, slotsUsingRemovedVariables } from "../schema-changes.ts";
import { applyStarter, findStarter } from "../starters.ts";
import { deleteTemplateDrafts } from "../template-delete.ts";
import { discardTemplate } from "../template-discard.ts";
import { authorOf, readVersion } from "../versions.ts";

const templateColumns = {
  key: templates.key,
  schema: templates.schema,
  sample: templates.sample,
  name: templates.name,
  source: templates.source,
  critical: templates.critical,
  ...copyColumns,
};

/** The Workspace's Templates (`key`, or all of them by key), as the API answers them. */
async function readTemplates(
  tx: WorkspaceTx,
  workspaceId: string,
  key?: string,
): Promise<Template[]> {
  const rows = await tx
    .select(templateColumns)
    .from(templates)
    .where(
      and(
        eq(templates.workspaceId, workspaceId),
        key === undefined ? undefined : eq(templates.key, key),
      ),
    )
    .orderBy(templates.key);
  return withCommonCopies(tx, rows);
}

/** One Template as the API answers it, or undefined. */
export async function readTemplate(
  db: Database,
  workspaceId: string,
  key: string,
): Promise<Template | undefined> {
  return (await withWorkspace(db, workspaceId, (tx) => readTemplates(tx, workspaceId, key)))[0];
}

/** A refused write, for the route to answer with. */
type Refused = { refused: { status: 400 | 404 | 409; body: ErrorBody } };

/** What a push did: refused it, found Slots using variables it drops, or stored the Template. */
type PushOutcome = Refused | { inUse: SlotUsingVariables[] } | { template: Template };

function refusal(status: 400 | 404 | 409, code: string, message: string): Refused {
  return { refused: { status, body: errorBody(code, message) } };
}

/** `schema` with `added`'s top-level properties joined to its own (`added`'s winning). */
function withDetails(
  schema: Record<string, unknown>,
  added: Record<string, unknown>,
): Record<string, unknown> {
  return { ...schema, properties: { ...propertiesOf(schema), ...propertiesOf(added) } };
}

/** A schema's top-level `properties`, or none. */
function propertiesOf(schema: Record<string, unknown>): object {
  return typeof schema.properties === "object" && schema.properties !== null
    ? schema.properties
    : {};
}

export function registerTemplateRoutes(app: App, { db }: AppDeps): void {
  // Who may skip a person's review is for a person to decide: no API key changes it.
  gate(app, setTemplateCritical, requireSignedIn(), requirePermission("manageSettings"));
  // It sets an email back to what was live, as a rollback does, so it takes the same permission.
  gate(app, discardTemplateDrafts, requirePermission("rollback"));
  // The body is optional: an empty JSON body is a discard to what's live, not malformed JSON.
  app.use("/v1/templates/:key/discard", async (c, next) => {
    if (c.req.method === "POST" && (await c.req.raw.clone().text()).trim() === "") {
      const headers = new Headers(c.req.raw.headers);
      headers.delete("content-type");
      c.req.raw = new Request(c.req.raw.url, { method: "POST", headers });
    }
    return next();
  });

  app.openapi(discardTemplateDrafts, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const input = (c.req.header("content-type") ?? "").includes("json")
      ? c.req.valid("json")
      : undefined;
    const author = authorOf(c.get("principal"));
    const reset = await discardTemplate(db, workspaceId, key, author, input?.version);
    if (reset === "template") return c.json(errorBody("not_found", `No Template "${key}"`), 404);
    if (reset === "version") {
      return c.json(errorBody("not_found", `No Version ${String(input?.version)}`), 404);
    }
    return c.json({ template: key, reset }, 200);
  });

  app.openapi(pushTemplate, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const definition = c.req.valid("json");
    const { name, starter } = definition;
    const source = definition.source ?? "code";
    const pushed = await withWorkspace(db, workspaceId, async (tx): Promise<PushOutcome> => {
      const [existing] = await tx
        .select({ source: templates.source, schema: templates.schema, sample: templates.sample })
        .from(templates)
        .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
      // The developers own a pushed Template's details; the editor shows them read-only.
      if (source === "editor" && existing?.source === "code") {
        const message = `"${key}" is set up by your developers: its fields change in their code`;
        return refusal(409, "defined_in_code", message);
      }
      const found = starter === undefined ? undefined : await findStarter(tx, workspaceId, starter);
      if (starter !== undefined) {
        if (existing) return refusal(409, "template_exists", `"${key}" is taken; pick another key`);
        if (!found) return refusal(404, "not_found", `No Starter "${starter}"`);
      }
      const account = await readWorkspaceAccountFields(tx, workspaceId);
      // A Starter's own fields (a saved one's) come with it, but not an Account field's: that is
      // supplied by the Account. The request's are added to them.
      const starterOwn = found && withoutAccountKeys(found.content, account.fields);
      const schema = starterOwn
        ? withDetails(starterOwn.schema, definition.schema)
        : definition.schema;
      const sample = starterOwn
        ? { ...starterOwn.sample, ...definition.sample }
        : definition.sample;
      const mismatches = sampleMismatches(schema, sample);
      if (mismatches.length > 0) {
        const message = `The sample payload for "${key}" doesn't match its schema: ${mismatches.join("; ")}`;
        return refusal(400, "invalid_sample", message);
      }
      // Its Account's fields are every email's: an own field may not take one's key.
      const clash = accountFieldRefusal(account.account, account.fields, schema, {
        source,
        existing: existing?.schema,
      });
      if (clash) return refusal(409, "account_field", clash);
      const inUse = await slotsUsingRemovedVariables(tx, workspaceId, key, schema);
      if (inUse.length > 0) return { inUse };
      // A new email takes one of the plan's places; changing one there already never does.
      if (!existing) {
        const [place] = await tx
          .select({ accountId: workspaces.accountId })
          .from(workspaces)
          .where(eq(workspaces.id, workspaceId));
        try {
          await checkTemplateRoom(tx, place!.accountId, workspaceId);
        } catch (error) {
          if (!(error instanceof TemplateLimitError)) throw error;
          return refusal(409, error.code, error.message);
        }
      }
      // `critical` is the operators' call, so a push never changes it; nor the name, unless given.
      await tx
        .insert(templates)
        .values({ workspaceId, key, schema, sample, source, name: name ?? null })
        .onConflictDoUpdate({
          target: [templates.workspaceId, templates.key],
          set: {
            schema,
            sample,
            source,
            ...(name === undefined ? {} : { name }),
            updatedAt: new Date(),
          },
        });
      // New personal details make a common Template's copy the Workspace's own (docs/adr/0060).
      if (
        existing &&
        canonicalJson({ schema, sample }) !==
          canonicalJson({ schema: existing.schema, sample: existing.sample })
      ) {
        await markOwnVersion(tx, workspaceId, key);
      }
      if (found) await applyStarter(c, tx, workspaceId, key, found.content);
      return { template: (await readTemplates(tx, workspaceId, key))[0]! };
    });
    if ("refused" in pushed) return c.json(pushed.refused.body, pushed.refused.status);
    if ("inUse" in pushed) {
      const slots = pushed.inUse;
      const message = describeSlotsUsingVariables(key, slots);
      return c.json({ error: { code: "variables_in_use" as const, message, slots } }, 409);
    }
    return c.json(pushed.template, 200);
  });

  app.openapi(renameTemplate, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const { name } = c.req.valid("json");
    const renamed = await withWorkspace(db, workspaceId, async (tx) => {
      await tx
        .update(templates)
        .set({ name })
        .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
      return (await readTemplates(tx, workspaceId, key))[0];
    });
    if (!renamed) return c.json(errorBody("not_found", `No Template "${key}"`), 404);
    return c.json(renamed, 200);
  });

  app.openapi(deleteTemplate, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const principal = c.get("principal");
    const mayPublish = principal.kind === "member" && roleCan(principal.role, "publish");
    const outcome = await withWorkspace(db, workspaceId, async (tx) => {
      const [template] = await tx
        .select({ source: templates.source, commonTemplateId: templates.commonTemplateId })
        .from(templates)
        .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
      if (!template) return refusal(404, "not_found", `No Template "${key}"`);
      if (template.source === "code") {
        const message = `Your developers manage "${key}": it's removed in their code`;
        return refusal(409, "defined_in_code", message);
      }
      if (template.commonTemplateId !== null) {
        const message = `"${key}" is your account's common email: the account stops sending it here`;
        return refusal(409, "common_email", message);
      }
      const published = (await readVersion(tx, workspaceId))?.source ?? {};
      const live = Object.hasOwn(published, `templates/${key}`);
      if (live && !mayPublish) {
        const message = `"${key}" is live: only a Manager deletes a live email`;
        return { refused: { status: 403 as const, body: errorBody("forbidden", message) } };
      }
      await deleteTemplateDrafts(tx, workspaceId, key);
      return { live };
    });
    if ("refused" in outcome && outcome.refused) {
      const { status, body } = outcome.refused;
      if (status === 403) return c.json(body, 403);
      if (status === 404) return c.json(body, 404);
      return c.json(body, 409);
    }
    return c.json({ template: key, live: outcome.live }, 200);
  });

  app.openapi(listTemplates, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { rows, fields } = await withWorkspace(db, workspaceId, async (tx) => ({
      rows: await readTemplates(tx, workspaceId),
      fields: (await readWorkspaceAccountFields(tx, workspaceId)).fields,
    }));
    return c.json({ templates: rows, accountFields: fields }, 200);
  });

  app.openapi(getTemplate, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const found = await withWorkspace(db, workspaceId, async (tx) => ({
      template: (await readTemplates(tx, workspaceId, key))[0],
      fields: (await readWorkspaceAccountFields(tx, workspaceId)).fields,
    }));
    if (!found.template) return c.json(errorBody("not_found", `No Template "${key}"`), 404);
    return c.json({ ...found.template, accountFields: found.fields }, 200);
  });

  app.openapi(setTemplateCritical, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const { critical } = c.req.valid("json");
    const updated = await withWorkspace(db, workspaceId, async (tx) => {
      await tx
        .update(templates)
        .set({ critical })
        .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
      return (await readTemplates(tx, workspaceId, key))[0];
    });
    if (!updated) return c.json(errorBody("not_found", `No Template "${key}"`), 404);
    return c.json(updated, 200);
  });
}
