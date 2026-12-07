/**
 * What agents may publish. An agent is anything calling with a CLI key: the MCP server, a script,
 * a coding agent with a shell. The API can't tell them apart, so every publish or rollback made
 * with a CLI key is an agent's, and a person publishes signed in.
 *
 * - The Workspace setting `agentsMayPublish` is off by default: agents then publish only through
 *   a publish request that a Manager approves, signed in.
 * - Even with it on, an agent never publishes a change to a critical Template's email: anything
 *   that would make a critical Template send something else (its Slots, but also the Theme, the
 *   Layout or the Workspace details) needs a person.
 */
import type { Bundle, WorkspaceSettings } from "@livery/contract";
import { and, desc, eq } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { templates, versions, workspaceSettings } from "./db/schema.ts";
import type { BundleStore } from "./storage/bundle-store.ts";

/** The settings a Manager changes. */
type AgentSettings = WorkspaceSettings;

export const DEFAULT_SETTINGS: AgentSettings = {
  agentsMayPublish: false,
};

/** Why an agent's publish or rollback was refused (403). */
export class AgentPublishError extends Error {
  readonly code: "agent_publish_off" | "critical_template";
  readonly templates: string[] | undefined;
  constructor(code: AgentPublishError["code"], message: string, changed?: string[]) {
    super(message);
    this.code = code;
    this.templates = changed;
  }
}

export async function readSettings(tx: WorkspaceTx, workspaceId: string): Promise<AgentSettings> {
  const [row] = await tx
    .select({ agentsMayPublish: workspaceSettings.agentsMayPublish })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  return row ?? DEFAULT_SETTINGS;
}

export async function writeSettings(
  tx: WorkspaceTx,
  workspaceId: string,
  change: Partial<AgentSettings>,
): Promise<AgentSettings> {
  const next = { ...(await readSettings(tx, workspaceId)), ...change };
  await tx
    .insert(workspaceSettings)
    .values({ workspaceId, ...next })
    .onConflictDoUpdate({ target: workspaceSettings.workspaceId, set: next });
  return next;
}

export async function criticalTemplateKeys(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ key: templates.key })
    .from(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.critical, true)))
    .orderBy(templates.key);
  return rows.map((row) => row.key);
}

/** The bundle recipients get now, or undefined before the first publish. */
export async function publishedBundle(
  tx: WorkspaceTx,
  bundles: BundleStore,
  workspaceId: string,
): Promise<Bundle | undefined> {
  const [latest] = await tx
    .select({ number: versions.number, bundleSha256: versions.bundleSha256 })
    .from(versions)
    .where(eq(versions.workspaceId, workspaceId))
    .orderBy(desc(versions.number))
    .limit(1);
  if (!latest) return undefined;
  const body = await bundles.get(workspaceId, latest.bundleSha256);
  if (body === undefined) throw new Error(`Bundle of Version ${latest.number} is missing`);
  return JSON.parse(body) as Bundle;
}

/**
 * Everything in a bundle that decides what one Template sends: the resolved Theme (sender
 * fields included), its compiled emails, and the Workspace details its Slots read.
 */
function whatTemplateSends(bundle: Bundle | undefined, key: string): string {
  if (!bundle) return "";
  const { theme, templates: emails } = bundle.default;
  return JSON.stringify({
    theme,
    email: Object.hasOwn(emails, key) ? emails[key] : null,
    workspace: bundle.workspace ?? {},
  });
}

/** The critical Templates whose email differs between two bundles. */
export function changedCriticalTemplates(
  before: Bundle | undefined,
  after: Bundle,
  critical: readonly string[],
): string[] {
  return critical.filter((key) => whatTemplateSends(before, key) !== whatTemplateSends(after, key));
}

/**
 * Throws unless an agent may publish `bundle` now: the Workspace lets agents publish, and no
 * critical Template's email changes from what is published.
 */
export async function assertAgentMayPublish(
  tx: WorkspaceTx,
  bundles: BundleStore,
  workspaceId: string,
  bundle: Bundle,
): Promise<void> {
  const settings = await readSettings(tx, workspaceId);
  if (!settings.agentsMayPublish) {
    throw new AgentPublishError(
      "agent_publish_off",
      "This Workspace doesn't let API keys publish. Request a publish (POST /v1/publish-requests) and a Manager approves it in the dashboard.",
    );
  }
  const changed = changedCriticalTemplates(
    await publishedBundle(tx, bundles, workspaceId),
    bundle,
    await criticalTemplateKeys(tx, workspaceId),
  );
  if (changed.length > 0) {
    throw new AgentPublishError(
      "critical_template",
      `This changes critical Templates (${changed.join(", ")}), which only a person can publish. Request a publish (POST /v1/publish-requests) and a Manager approves it in the dashboard.`,
      changed,
    );
  }
}
