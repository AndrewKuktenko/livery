import { DEFAULT_THEME, resolveFields } from "@livery/compile";
import {
  clearThemeField,
  getTheme,
  setThemeField,
  THEME_FIELDS,
  themeValueProblem,
  type ResolvedTheme,
  type ResolvedValue,
  type ThemeField,
} from "@livery/contract";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { recordChange } from "../audit.ts";
import { errorBody, type App, type AppDeps, type AppEnv } from "../context.ts";
import { withWorkspace, type WorkspaceTx } from "../db/client.ts";
import { themeOverrides } from "../db/schema.ts";

export function registerThemeRoutes(app: App, { db }: AppDeps): void {
  app.openapi(setThemeField, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { field } = c.req.valid("param");
    const { value } = c.req.valid("json");
    const problem = themeValueProblem(field, value);
    if (problem) return c.json(errorBody("invalid_request", problem), 400);
    await withWorkspace(db, workspaceId, (tx) => storeThemeField(c, tx, workspaceId, field, value));
    return c.json({ field, value, state: "draft" as const }, 200);
  });

  app.openapi(clearThemeField, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { field } = c.req.valid("param");
    await withWorkspace(db, workspaceId, (tx) => removeThemeField(c, tx, workspaceId, field));
    return c.body(null, 204);
  });

  app.openapi(getTheme, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { fields } = await withWorkspace(db, workspaceId, (tx) => readTheme(tx, workspaceId));
    return c.json({ fields }, 200);
  });
}

/**
 * Every Theme field as resolved for the Workspace (drafts included): its own value, else
 * Livery's default. `own` is the Workspace's own values.
 */
export async function readTheme(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<{ fields: ResolvedTheme["fields"]; own: Partial<Record<ThemeField, string>> }> {
  const rows = await tx
    .select({ field: themeOverrides.field, value: themeOverrides.value })
    .from(themeOverrides)
    .where(eq(themeOverrides.workspaceId, workspaceId));
  const own = Object.fromEntries(rows.map((row) => [row.field, row.value]));
  const resolved = resolveFields([
    { source: "default", values: DEFAULT_THEME },
    { source: "workspace", values: own },
  ]);
  return { fields: everyField(resolved), own };
}

/** Stores `value` as the Workspace's own `field`, recording the change for the audit log. */
export async function storeThemeField(
  c: Context<AppEnv>,
  tx: WorkspaceTx,
  workspaceId: string,
  field: ThemeField,
  value: string,
): Promise<void> {
  const [previous] = await tx
    .select({ value: themeOverrides.value })
    .from(themeOverrides)
    .where(and(eq(themeOverrides.workspaceId, workspaceId), eq(themeOverrides.field, field)));
  recordChange(c, previous?.value, value);
  await tx
    .insert(themeOverrides)
    .values({ workspaceId, field, value })
    .onConflictDoUpdate({
      target: [themeOverrides.workspaceId, themeOverrides.field],
      set: { value },
    });
}

/** Removes the Workspace's own `field`, recording the change. */
export async function removeThemeField(
  c: Context<AppEnv>,
  tx: WorkspaceTx,
  workspaceId: string,
  field: ThemeField,
): Promise<void> {
  const [removed] = await tx
    .delete(themeOverrides)
    .where(and(eq(themeOverrides.workspaceId, workspaceId), eq(themeOverrides.field, field)))
    .returning({ value: themeOverrides.value });
  recordChange(c, removed?.value, null);
}

/** One entry per Theme field, in contract order. DEFAULT_THEME means none is ever missing. */
function everyField(resolved: Record<string, ResolvedValue>): ResolvedTheme["fields"] {
  const fields: Partial<ResolvedTheme["fields"]> = {};
  for (const field of THEME_FIELDS) {
    fields[field] = resolved[field] ?? { value: "", source: "default" };
  }
  return fields as ResolvedTheme["fields"];
}
