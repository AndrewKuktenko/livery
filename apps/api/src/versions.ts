import { createHash } from "node:crypto";
import {
  BUNDLE_FORMAT,
  currentLayout,
  diffBodyDesigns,
  elementOfSlot,
  elementSlotOf,
  walkElements,
  type BodyDesign,
  type BodyDesignDiff,
  type Bundle,
  type DiffElement,
  type Version,
  type VersionCheck,
  type VersionDiff,
} from "@livery/contract";
import { DEFAULT_LAYOUT } from "@livery/compile";
import { and, desc, eq, sql } from "drizzle-orm";
import { assertAgentMayPublish } from "./agent-publishing.ts";
import { parseDesign } from "./body-designs.ts";
import { resetDrafts } from "./draft-reset.ts";
import { withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import type { Principal } from "./context.ts";
import {
  bodyDesigns,
  layouts,
  sharedSlotOverrides,
  slotOverrides,
  templates,
  themeOverrides,
  versions,
  workspaces,
} from "./db/schema.ts";
import { sectionSources } from "./section-drafts.ts";
import type { BundleSigner } from "./signing.ts";
import type { BundleStore } from "./storage/bundle-store.ts";
import { filledDetails } from "./workspace-details.ts";

/** Draft path → value. Paths mirror the draft routes, so a diff reads like a list of edits. */
export type Source = Record<string, string>;

/**
 * What counts as live before the first Version (docs/adr/0070): the Workspace as Livery starts
 * it, with the shell Layout, the Brand it started with (its Account's, else Livery's default:
 * `fields` holds the Theme fields copied from the Account, docs/adr/0074) and no details. The
 * drafts are diffed against it, so a new Workspace has nothing waiting, and a Selected publish
 * builds on it.
 */
export function startingSource(fields: Readonly<Record<string, string>> = {}): Source {
  const source: Source = { layout: DEFAULT_LAYOUT };
  for (const [field, value] of Object.entries(fields)) source[`theme/${field}`] = value;
  return source;
}

/** The Workspace's starting point (`startingSource`), with the Brand it started with. */
export async function startingPoint(tx: WorkspaceTx, workspaceId: string): Promise<Source> {
  const [row] = await tx
    .select({ fields: workspaces.startingTheme })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return startingSource(row?.fields ?? {});
}

/** What recipients get now: the newest Version's drafts, or the starting point before one. */
export async function liveSource(tx: WorkspaceTx, workspaceId: string): Promise<Source> {
  return (await readVersion(tx, workspaceId))?.source ?? (await startingPoint(tx, workspaceId));
}

/**
 * Whether a publish has ever changed the Brand recipients get: false while the live Theme is the
 * one the Workspace started with (docs/adr/0074).
 */
export function themePublished(live: Source, start: Source): boolean {
  const theme = (source: Source) =>
    JSON.stringify(
      Object.entries(source)
        .filter(([path]) => path.startsWith("theme/"))
        .toSorted(([a], [b]) => (a < b ? -1 : 1)),
    );
  return theme(live) !== theme(start);
}

/** The member who publishes or rolls back, and the CLI key they used (if any). */
export interface Author {
  memberId: string;
  keyId: string | null;
  /** The connected assistant's name, when the key is an assistant's grant (ADR 0033). */
  assistantName?: string;
}

/** The author of a request. Publish and rollback require a member's permission, so it is one. */
export function authorOf(principal: Principal): Author {
  if (principal.kind !== "member") throw new Error("Only members publish or roll back");
  const { memberId, keyId, assistant } = principal;
  return { memberId, keyId: keyId ?? null, ...(assistant && { assistantName: assistant.name }) };
}

type VersionRow = typeof versions.$inferSelect;

/**
 * Makes the publishes and rollbacks of one Workspace take turns, until the transaction ends:
 * each reads the newest Version after the one before it committed, so a Selected publish racing
 * a full one gets the next number and builds on what that one published. Call it first, before
 * reading the Version a publish will follow.
 */
export async function lockPublishing(tx: WorkspaceTx, workspaceId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`publish:${workspaceId}`}, 0))`,
  );
}

/**
 * Every draft value a publish reads, flattened, so a Version can be diffed against the next.
 * Paths mirror the draft routes (`theme/{field}`, `templates/{key}/slots/{slot}/{locale}`).
 */
export async function readSource(tx: WorkspaceTx, workspaceId: string): Promise<Source> {
  const source: Source = {};
  const [layout] = await tx
    .select({ mjml: layouts.mjml })
    .from(layouts)
    .where(eq(layouts.workspaceId, workspaceId));
  // A default Layout of before is today's, here and in a Version's source (`readVersion`).
  if (layout) source.layout = currentLayout(layout.mjml);

  const themeRows = await tx
    .select({ field: themeOverrides.field, value: themeOverrides.value })
    .from(themeOverrides)
    .where(eq(themeOverrides.workspaceId, workspaceId));
  for (const row of themeRows) source[`theme/${row.field}`] = row.value;

  const templateRows = await tx
    .select({ key: templates.key, schema: templates.schema, sample: templates.sample })
    .from(templates)
    .where(eq(templates.workspaceId, workspaceId));
  for (const row of templateRows) {
    source[`templates/${row.key}`] = JSON.stringify({ schema: row.schema, sample: row.sample });
  }

  const slotRows = await tx
    .select({
      templateKey: slotOverrides.templateKey,
      slot: slotOverrides.slot,
      locale: slotOverrides.locale,
      value: slotOverrides.value,
    })
    .from(slotOverrides)
    .where(eq(slotOverrides.workspaceId, workspaceId));
  for (const row of slotRows) {
    source[`templates/${row.templateKey}/slots/${row.slot}/${row.locale}`] = row.value;
  }

  const sharedRows = await tx
    .select({
      slot: sharedSlotOverrides.slot,
      locale: sharedSlotOverrides.locale,
      value: sharedSlotOverrides.value,
    })
    .from(sharedSlotOverrides)
    .where(eq(sharedSlotOverrides.workspaceId, workspaceId));
  for (const row of sharedRows) source[`layout/slots/${row.slot}/${row.locale}`] = row.value;

  const designRows = await tx
    .select({ templateKey: bodyDesigns.templateKey, value: bodyDesigns.design })
    .from(bodyDesigns)
    .where(eq(bodyDesigns.workspaceId, workspaceId));
  for (const row of designRows) source[`templates/${row.templateKey}/body-design`] = row.value;

  // The name is the Workspace's own, never a draft: each publish reads it (compileDraft).
  for (const [key, value] of Object.entries(await filledDetails(tx, workspaceId))) {
    if (key !== "name") source[`details/${key}`] = value;
  }
  Object.assign(source, await sectionSources(tx, workspaceId));
  return source;
}

/** Whether two Sources hold the same draft values: publishing one over the other changes nothing. */
export function sameSources(before: Source, after: Source): boolean {
  const paths = Object.keys(after);
  return (
    paths.length === Object.keys(before).length &&
    paths.every((path) => Object.hasOwn(before, path) && before[path] === after[path])
  );
}

/** The paths added, changed and removed from `before` to `after`, each with both values. */
export function diffSources(before: Source, after: Source): VersionDiff {
  const added: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  const values: VersionDiff["values"] = {};
  for (const [path, value] of Object.entries(after)) {
    if (!Object.hasOwn(before, path)) added.push(path);
    else if (before[path] !== value) changed.push(path);
    else continue;
    values[path] = { before: before[path] ?? null, after: value };
  }
  for (const [path, value] of Object.entries(before)) {
    if (Object.hasOwn(after, path)) continue;
    removed.push(path);
    values[path] = { before: value, after: null };
  }
  const designs = designDiffs(values);
  const elements = diffElements([...added, ...changed, ...removed], designs, before, after);
  const classicBody = classicBodies(added, before);
  return {
    added: added.toSorted(),
    changed: changed.toSorted(),
    removed: removed.toSorted(),
    values,
    ...(designs.length > 0 && { designs }),
    ...(Object.keys(elements).length > 0 && { elements }),
    ...(Object.keys(classicBody).length > 0 && { classicBody }),
  };
}

/**
 * For each Body design added, the en-US body Slot the Template used before it: what the design
 * replaces, so the editor can say what a switch to the designer changed in what recipients see,
 * not that it happened.
 */
function classicBodies(added: string[], before: Source): Record<string, string> {
  const bodies: Record<string, string> = {};
  for (const path of added) {
    const match = DESIGN_PATH.exec(path);
    if (!match) continue;
    const body = before[`templates/${match[1]!}/slots/body/en-US`];
    if (body !== undefined) bodies[path] = body;
  }
  return bodies;
}

/** An Element Slot's draft path: `templates/{key}/slots/{slot}/{locale}`. */
const SLOT_PATH = /^templates\/([^/]+)\/slots\/([^/]+)\/[^/]+$/;

/**
 * Each Element the diff names (in a design's lists, or by an Element Slot path), with its type
 * and en-US text, so the editor can name it in words. An Element is looked up after the change,
 * or before it when it was removed.
 */
function diffElements(
  paths: string[],
  designs: BodyDesignDiff[],
  before: Source,
  after: Source,
): Record<string, DiffElement> {
  const wanted = new Map<string, { template: string; gone: boolean }>();
  for (const design of designs) {
    for (const id of [...design.added, ...design.moved, ...design.changed]) {
      wanted.set(id, { template: design.template, gone: false });
    }
    for (const id of design.removed) wanted.set(id, { template: design.template, gone: true });
  }
  for (const path of paths) {
    const match = SLOT_PATH.exec(path);
    const id = match && elementOfSlot(match[2]!);
    if (!match || !id || wanted.has(id)) continue;
    wanted.set(id, { template: match[1]!, gone: !Object.hasOwn(after, path) });
  }

  const designAt = (source: Source, path: string): BodyDesign | null => {
    const stored = source[path];
    try {
      return stored === undefined ? null : parseDesign(stored);
    } catch {
      return null;
    }
  };
  const parsed = new Map<string, BodyDesign | null>();
  const designOf = (source: Source, template: string): BodyDesign | null => {
    const key = `${source === after ? "a" : "b"}:${template}`;
    if (!parsed.has(key)) parsed.set(key, designAt(source, `templates/${template}/body-design`));
    return parsed.get(key) ?? null;
  };

  const elements: Record<string, DiffElement> = {};
  for (const [id, { template, gone }] of wanted) {
    for (const source of gone ? [before, after] : [after, before]) {
      let found: DiffElement | undefined;
      walkElements(designOf(source, template)?.elements ?? [], (element) => {
        if (element.id === id) found ??= { type: element.type };
      });
      if (!found) continue;
      const slot = elementSlotOf({ id, type: found.type });
      const text = slot && source[`templates/${template}/slots/${slot}/en-US`];
      elements[id] = text ? { ...found, text } : found;
      break;
    }
  }
  return elements;
}

/** A Body design's draft path: `templates/{key}/body-design`. */
const DESIGN_PATH = /^templates\/([^/]+)\/body-design$/;

/** The Body design section of a diff: each design path's Element-level changes. */
function designDiffs(values: VersionDiff["values"]): BodyDesignDiff[] {
  const diffs: BodyDesignDiff[] = [];
  for (const path of Object.keys(values).toSorted()) {
    const match = DESIGN_PATH.exec(path);
    if (!match) continue;
    const { before, after } = values[path]!;
    diffs.push({
      path,
      template: match[1]!,
      ...diffBodyDesigns(
        before === null ? null : parseDesign(before),
        after === null ? null : parseDesign(after),
      ),
    });
  }
  return diffs;
}

/**
 * The newest Version, or a given one. A default Layout of before in its `source` is read as
 * today's (`currentLayout`, docs/adr/0088): the two compile to the same email, so a Workspace on
 * the default Layout never has a Layout change waiting.
 */
export async function readVersion(
  tx: WorkspaceTx,
  workspaceId: string,
  number?: number,
): Promise<VersionRow | undefined> {
  const [row] = await tx
    .select()
    .from(versions)
    .where(
      number === undefined
        ? eq(versions.workspaceId, workspaceId)
        : and(eq(versions.workspaceId, workspaceId), eq(versions.number, number)),
    )
    .orderBy(desc(versions.number))
    .limit(1);
  const layout = row?.source.layout;
  if (!row || layout === undefined || currentLayout(layout) === layout) return row;
  return { ...row, source: { ...row.source, layout: currentLayout(layout) } };
}

export async function listVersionRows(tx: WorkspaceTx, workspaceId: string): Promise<VersionRow[]> {
  return tx
    .select()
    .from(versions)
    .where(eq(versions.workspaceId, workspaceId))
    .orderBy(desc(versions.number));
}

/**
 * Stores a numbered bundle with its signed manifest and records its Version, diffed against the
 * Version before it. Publish and rollback both end here, so every Version is written (and
 * signed) the same way.
 */
export async function recordVersion(
  tx: WorkspaceTx,
  { bundles, signer }: { bundles: BundleStore; signer: BundleSigner },
  input: {
    workspaceId: string;
    bundle: Bundle;
    author: Author;
    source: Source;
    checks: VersionCheck[];
    rollbackTo: number | null;
  },
): Promise<Version> {
  const { workspaceId, bundle } = input;
  const previous = await readVersion(tx, workspaceId);
  const body = JSON.stringify(bundle);
  const sha256 = createHash("sha256").update(body).digest("hex");
  await bundles.put(workspaceId, sha256, body);
  const manifest = signer.sign({
    format: BUNDLE_FORMAT,
    workspace: workspaceId,
    version: bundle.version,
    sha256,
  });
  await bundles.putManifest(
    workspaceId,
    { number: bundle.version, bundleSha256: sha256 },
    JSON.stringify(manifest),
  );
  const [row] = await tx
    .insert(versions)
    .values({
      workspaceId,
      number: bundle.version,
      bundleSha256: sha256,
      ...authorColumns(input.author),
      source: input.source,
      diff: diffSources(previous?.source ?? (await startingPoint(tx, workspaceId)), input.source),
      checks: input.checks,
      rollbackTo: input.rollbackTo,
      // The API's clock rather than the database's.
      createdAt: new Date(),
    })
    .returning();
  return toVersion(row!);
}

export type RollbackResult =
  { ok: true; version: Version } | { ok: false; reason: "not_found" | "already_published" };

/**
 * Publishes an earlier Version's content again as a new Version. The earlier bundle is reused
 * with only its Version number changed, so recipients get exactly what that Version sent. Drafts
 * are left alone unless `resetDrafts` asks for them to be set back to that Version's too
 * (docs/adr/0005-rollback-republishes-the-earlier-bundle.md).
 */
export async function rollbackWorkspace(
  deps: { db: Database; bundles: BundleStore; signer: BundleSigner },
  workspaceId: string,
  author: Author,
  targetNumber: number,
  options: { resetDrafts?: boolean } = {},
): Promise<RollbackResult> {
  return withWorkspace(deps.db, workspaceId, async (tx) => {
    await lockPublishing(tx, workspaceId);
    const target = await readVersion(tx, workspaceId, targetNumber);
    const latest = await readVersion(tx, workspaceId);
    if (!target || !latest) return { ok: false, reason: "not_found" };
    if (target.number === latest.number) return { ok: false, reason: "already_published" };

    const body = await deps.bundles.get(workspaceId, target.bundleSha256);
    if (body === undefined) throw new Error(`Bundle of Version ${target.number} is missing`);
    const bundle: Bundle = { ...(JSON.parse(body) as Bundle), version: latest.number + 1 };
    // A rollback publishes too: a CLI key's is an agent's (agent-publishing.ts).
    if (author.keyId !== null) await assertAgentMayPublish(tx, deps.bundles, workspaceId, bundle);
    const version = await recordVersion(tx, deps, {
      workspaceId,
      bundle,
      author,
      source: target.source,
      checks: target.checks,
      rollbackTo: target.number,
    });
    if (options.resetDrafts) {
      const current = await readSource(tx, workspaceId);
      const paths = new Set([...Object.keys(current), ...Object.keys(target.source)]);
      await resetDrafts(tx, workspaceId, target.source, paths);
    }
    return { ok: true, version };
  });
}

/** A Version row's author columns. */
function authorColumns(author: Author) {
  return {
    authorType: "member",
    authorId: author.memberId,
    authorKeyId: author.keyId,
    authorName: author.assistantName ?? null,
  } as const;
}

function toAuthor(row: VersionRow): Version["author"] {
  return {
    type: "member",
    id: row.authorId,
    keyId: row.authorKeyId,
    assistantName: row.authorName,
  };
}

export function toVersion(row: VersionRow): Version {
  return {
    number: row.number,
    author: toAuthor(row),
    createdAt: row.createdAt.toISOString(),
    diff: row.diff,
    checks: row.checks,
    rollbackTo: row.rollbackTo,
  };
}
