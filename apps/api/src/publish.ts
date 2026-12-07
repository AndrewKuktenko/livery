import { compileBundle, type CheckOptions, type CompiledDraft, type Draft } from "@livery/compile";
import { draftsDigest } from "@livery/contract";
import type {
  BodyDesign,
  Drafts,
  DraftStatus,
  PublishResult,
  PublishScope,
  PublishSelection,
  Version,
} from "@livery/contract";
import { desc, eq } from "drizzle-orm";
import { assertAgentMayPublish } from "./agent-publishing.ts";
import { parseDesign } from "./body-designs.ts";
import { resetDrafts } from "./draft-reset.ts";
import { lastWriters } from "./draft-writers.ts";
import { withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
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
import { withAccountFields } from "./account-fields.ts";
import { withLockedElements } from "./locked-elements.ts";
import { closeMootRequests } from "./moot-requests.ts";
import {
  draftFromSource,
  inSelection,
  record,
  selectedPaths,
  selectedSource,
} from "./publish-scope.ts";
import { sharedSlotsOf } from "./shared-slots.ts";
import type { BundleSigner } from "./signing.ts";
import type { BundleStore } from "./storage/bundle-store.ts";
import { imageCheckOptions } from "./image-checks.ts";
import { linkCheckOptions, type LinkChecker } from "./link-checks.ts";
import type { ImageHost } from "./storage/image-store.ts";
import { draftSections } from "./section-drafts.ts";
import { filledDetails } from "./workspace-details.ts";
import {
  diffSources,
  lockPublishing,
  readSource,
  readVersion,
  recordVersion,
  sameSources,
  themePublished,
  startingPoint,
  toVersion,
  type Author,
  type Source,
} from "./versions.ts";

/**
 * What publishing needs: the database, where bundles go, the signer, and what the checks read
 * (`CheckDeps`).
 */
export type PublishDeps = {
  db: Database;
  bundles: BundleStore;
  signer: BundleSigner;
} & CheckDeps;

/**
 * What the publish checks read outside the drafts: uploaded images, and the links designs show
 * (only where the API checks links, docs/adr/0058).
 */
export type CheckDeps = { images: ImageHost; links?: LinkChecker };

/** The publish checks' options for `deps`. */
export function publishCheckOptions({ images, links }: CheckDeps): CheckOptions {
  return { ...imageCheckOptions(images), ...linkCheckOptions(links) };
}

/**
 * Why nothing was published: the drafts it chose aren't the ones the review showed (`expected`),
 * because someone saved meanwhile (409, docs/adr/0074).
 */
export class DraftsChangedError extends Error {
  readonly code = "drafts_changed";
  constructor() {
    super("This changed while you were looking at it. Check the changes again, then publish.");
  }
}

/**
 * `selection` with the Theme's drafts taken along when it names an email and the Brand has never
 * been published (docs/adr/0074): a Workspace's first email goes out in its Brand, as the Brand
 * page and the previews showed it.
 */
export async function withFirstTheme(
  tx: WorkspaceTx,
  workspaceId: string,
  selection: PublishSelection,
): Promise<PublishSelection> {
  if (selection.theme || selection.templates.length === 0) return selection;
  const start = await startingPoint(tx, workspaceId);
  const live = (await readVersion(tx, workspaceId))?.source ?? start;
  if (themePublished(live, start)) return selection;
  // Nothing of the Brand waits: the selection stays as it was asked for.
  const drafts = await readSource(tx, workspaceId);
  return themePublished(drafts, live) ? { ...selection, theme: true } : selection;
}

/** Why nothing was published: the drafts are what the newest Version already publishes (409). */
export class NoChangesError extends Error {
  readonly code = "no_changes";
  constructor(version: number) {
    super(`These drafts are already published as Version ${String(version)}.`);
  }
}

/**
 * The publish pipeline: read the drafts in `scope`, compile them into a bundle and run the publish
 * checks, store it with its signed manifest, and record the Version with the check results. All
 * in one transaction, and nothing is stored unless every check passes, so a failure
 * (`CompileError`) leaves the published state untouched. Drafts that are already published are
 * refused (`NoChangesError`), so every Version changes something. A CLI key's publish is an
 * agent's, and is refused (`AgentPublishError`) unless agent-publishing.ts allows it.
 *
 * `scope` is `"all"` for every draft. A Selected publish (`{ only }`) promotes the chosen parts
 * of the drafts over the published Version (docs/adr/0047, publish-scope.ts). Either way the
 * Version and its bundle are Workspace-wide, and the checks run on all of it. Publishes in one
 * Workspace take turns (`lockPublishing`).
 */
export async function publishWorkspace(
  deps: PublishDeps,
  workspaceId: string,
  author: Author,
  scope: PublishScope,
): Promise<PublishResult> {
  return withWorkspace(deps.db, workspaceId, (tx) =>
    publishInTransaction(tx, deps, workspaceId, author, scope),
  );
}

/** `publishWorkspace` inside a transaction the caller holds. */
export async function publishInTransaction(
  tx: WorkspaceTx,
  deps: Omit<PublishDeps, "db">,
  workspaceId: string,
  author: Author,
  scope: PublishScope,
): Promise<PublishResult> {
  await lockPublishing(tx, workspaceId);
  if (scope !== "all") {
    const drafts = await readSource(tx, workspaceId);
    if (
      scope.expected !== undefined &&
      (await draftsDigest(selectedPaths(drafts, scope.only))) !== scope.expected
    ) {
      throw new DraftsChangedError();
    }
    const only = await withFirstTheme(tx, workspaceId, scope.only);
    const candidate = await selectedCandidate(tx, deps, workspaceId, only, drafts);
    return publishCompiled(tx, deps, workspaceId, author, candidate);
  }
  // The drafts are read once and compiled from that reading, so a draft saved meanwhile (the
  // link checks can take seconds) is in both the Version's source and its bundle, or neither.
  return publishCompiled(
    tx,
    deps,
    workspaceId,
    author,
    await snapshotCandidate(tx, deps, workspaceId, await readSource(tx, workspaceId)),
  );
}

/**
 * `draft` compiled as Version `version`, every copy of a common Template with the Account's
 * Locked Elements (docs/adr/0067): how every publish, publish request and preview compiles.
 */
export async function compileDraft(
  tx: WorkspaceTx,
  workspaceId: string,
  draft: Draft,
  version: number,
  options: CheckOptions,
): Promise<CompiledDraft> {
  const named = await withLiveEmails(
    tx,
    workspaceId,
    await withWorkspaceName(tx, workspaceId, draft),
  );
  const locked = await withLockedElements(tx, workspaceId, named);
  return compileBundle(await withAccountFields(tx, workspaceId, locked), version, options);
}

/**
 * `draft` with each Template saying whether the published Version has it (`DraftTemplate.live`):
 * an email that's live already isn't held back by a Starter's instruction text (docs/adr/0084).
 * Every publish, and every check run of what one would put live, compiles with it.
 */
export async function withLiveEmails(
  tx: WorkspaceTx,
  workspaceId: string,
  draft: Draft,
): Promise<Draft> {
  const published = (await readVersion(tx, workspaceId))?.source ?? {};
  return {
    ...draft,
    templates: draft.templates.map((template) => ({
      ...template,
      live: Object.hasOwn(published, `templates/${template.key}`),
    })),
  };
}

/**
 * `draft` with the Workspace's name among its details. The name is never a draft
 * (docs/adr/0070): every publish, and every check run of what one would put live, reads it as
 * it is.
 */
export async function withWorkspaceName(
  tx: WorkspaceTx,
  workspaceId: string,
  draft: Draft,
): Promise<Draft> {
  const [workspace] = await tx
    .select({ name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return { ...draft, details: { ...draft.details, name: workspace?.name ?? "" } };
}

/** Drafts compiled as the next Version, with the Source they came from. */
export type Candidate = CompiledDraft & { source: Source };

/**
 * A Selected publish candidate (docs/adr/0047): the published Version's drafts with the parts
 * `selection` chose taken from `drafts`, compiled as the next Version, so the checks run on what
 * would go live. Before the first Version it builds on the starting point (docs/adr/0070), so
 * the first publish of one email takes nothing else with it, not even the Brand. Throws `NoChangesError` when the chosen parts are what's published, and
 * `CompileError`. Call it holding `lockPublishing`. `published` is the Source it built over.
 */
export async function selectedCandidate(
  tx: WorkspaceTx,
  checks: CheckDeps,
  workspaceId: string,
  selection: PublishSelection,
  drafts: Source,
): Promise<Candidate & { published: Source }> {
  const latest = await readVersion(tx, workspaceId);
  const published = latest?.source ?? (await startingPoint(tx, workspaceId));
  const source = selectedSource(published, drafts, selection);
  if (sameSources(published, source)) throw new NoChangesError(latest?.number ?? 0);
  const compiled = await compileDraft(
    tx,
    workspaceId,
    draftFromSource(source),
    (latest?.number ?? 0) + 1,
    publishCheckOptions(checks),
  );
  return { ...compiled, source, published };
}

/**
 * Exactly `source` (a Publish request's snapshot) compiled as the next Version, so what
 * publishes is what was reviewed, whatever was saved since. Call it holding `lockPublishing`.
 */
export async function snapshotCandidate(
  tx: WorkspaceTx,
  checks: CheckDeps,
  workspaceId: string,
  source: Source,
): Promise<Candidate> {
  const version = (await latestVersion(tx, workspaceId))?.number ?? 0;
  const compiled = await compileDraft(
    tx,
    workspaceId,
    draftFromSource(source),
    version + 1,
    publishCheckOptions(checks),
  );
  return { ...compiled, source };
}

/**
 * The rest of the pipeline for drafts the caller already compiled (in this transaction, as the
 * next Version): refuse drafts that are already published, the agent rules for a CLI key's
 * publish, then the stored bundle and Version.
 * Every publish goes through here, so a rule added here reaches every path.
 */
export async function publishCompiled(
  tx: WorkspaceTx,
  deps: { bundles: BundleStore; signer: BundleSigner },
  workspaceId: string,
  author: Author,
  { bundle, checks, source }: Candidate,
  rollbackTo: number | null = null,
): Promise<PublishResult> {
  const published = await readVersion(tx, workspaceId);
  if (sameSources(published?.source ?? (await startingPoint(tx, workspaceId)), source))
    throw new NoChangesError(published?.number ?? 0);
  if (author.keyId !== null) {
    await assertAgentMayPublish(tx, deps.bundles, workspaceId, bundle);
  }
  await recordVersion(tx, deps, {
    workspaceId,
    bundle,
    author,
    source,
    checks,
    rollbackTo,
  });
  await closeMootRequests(tx, workspaceId, { version: bundle.version, source }, author.memberId);
  return { version: bundle.version, checks };
}

/** Why a Selected rollback can't run: the email isn't in the Version it goes back to (409). */
export class NotInVersionError extends Error {
  readonly code = "not_in_version";
  constructor(template: string, version: number) {
    super(`Version ${String(version)} has no ${template} email to go back to.`);
  }
}

/**
 * A Selected rollback (docs/adr/0053): the chosen parts of Version `targetNumber` over the newest
 * Version, compiled and checked as the next Version, which records `rollbackTo`. "Go back" on an
 * email takes that Template's paths alone, so the other emails stay as they are. With
 * `resetDrafts`, the chosen parts' drafts go back too. Returns undefined for no such Version;
 * throws `NotInVersionError` when a chosen Template isn't in it, `NoChangesError` when the chosen
 * parts are what's live, `AgentPublishError` and `CompileError`.
 */
export async function rollbackSelected(
  deps: PublishDeps,
  workspaceId: string,
  author: Author,
  targetNumber: number,
  selection: PublishSelection,
  options: { resetDrafts?: boolean } = {},
): Promise<Version | undefined> {
  return withWorkspace(deps.db, workspaceId, async (tx) => {
    await lockPublishing(tx, workspaceId);
    const target = await readVersion(tx, workspaceId, targetNumber);
    if (!target) return undefined;
    const missing = selection.templates.find(
      (key) => !Object.hasOwn(target.source, `templates/${key}`),
    );
    if (missing !== undefined) throw new NotInVersionError(missing, target.number);
    const candidate = await selectedCandidate(
      tx,
      // What was live goes back as it was: a page gone missing since doesn't hold it back.
      { images: deps.images },
      workspaceId,
      selection,
      target.source,
    );
    const { version } = await publishCompiled(
      tx,
      deps,
      workspaceId,
      author,
      candidate,
      target.number,
    );
    if (options.resetDrafts) {
      const drafts = await readSource(tx, workspaceId);
      const chosen = inSelection(selection);
      const paths = [...Object.keys(drafts), ...Object.keys(target.source)].filter(chosen);
      await resetDrafts(tx, workspaceId, target.source, paths);
    }
    return toVersion((await readVersion(tx, workspaceId, version))!);
  });
}

/**
 * Whether a publish now would change anything: the drafts differ from the newest Version's, or,
 * before the first, from the starting point (docs/adr/0070).
 */
export async function readDraftStatus(db: Database, workspaceId: string): Promise<DraftStatus> {
  return withWorkspace(db, workspaceId, async (tx) => {
    const published = await readVersion(tx, workspaceId);
    const source = await readSource(tx, workspaceId);
    return {
      publishedVersion: published?.number ?? null,
      unpublishedChanges: !sameSources(
        published?.source ?? (await startingPoint(tx, workspaceId)),
        source,
      ),
    };
  });
}

/** The drafts, their changes since the published Version, and who saved each change last. */
export async function readDrafts(db: Database, workspaceId: string): Promise<Drafts> {
  return withWorkspace(db, workspaceId, async (tx) => {
    const published = await readVersion(tx, workspaceId);
    const start = await startingPoint(tx, workspaceId);
    const live = published?.source ?? start;
    const values = await readSource(tx, workspaceId);
    const changes = diffSources(live, values);
    const writers = await lastWriters(tx, workspaceId, [
      ...changes.added,
      ...changes.changed,
      ...changes.removed,
    ]);
    return {
      publishedVersion: published?.number ?? null,
      values,
      changes,
      writers,
      themePublished: themePublished(live, start),
    };
  });
}

export async function latestVersion(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<{ number: number; bundleSha256: string } | undefined> {
  const [row] = await tx
    .select({ number: versions.number, bundleSha256: versions.bundleSha256 })
    .from(versions)
    .where(eq(versions.workspaceId, workspaceId))
    .orderBy(desc(versions.number))
    .limit(1);
  return row;
}

/** Everything a publish (or a preview, or a check run) compiles: the Workspace's current drafts. */
export async function readDraft(tx: WorkspaceTx, workspaceId: string): Promise<Draft> {
  const [layout] = await tx
    .select({ mjml: layouts.mjml })
    .from(layouts)
    .where(eq(layouts.workspaceId, workspaceId));
  if (!layout) throw new Error(`Workspace ${workspaceId} has no Layout`);

  const themeRows = await tx
    .select({ field: themeOverrides.field, value: themeOverrides.value })
    .from(themeOverrides)
    .where(eq(themeOverrides.workspaceId, workspaceId));

  const templateRows = await tx
    .select({ key: templates.key, sample: templates.sample, schema: templates.schema })
    .from(templates)
    .where(eq(templates.workspaceId, workspaceId))
    .orderBy(templates.key);

  const slotRows = await tx
    .select({
      templateKey: slotOverrides.templateKey,
      slot: slotOverrides.slot,
      locale: slotOverrides.locale,
      value: slotOverrides.value,
    })
    .from(slotOverrides)
    .where(eq(slotOverrides.workspaceId, workspaceId));

  const sharedRows = await tx
    .select({
      slot: sharedSlotOverrides.slot,
      locale: sharedSlotOverrides.locale,
      value: sharedSlotOverrides.value,
    })
    .from(sharedSlotOverrides)
    .where(eq(sharedSlotOverrides.workspaceId, workspaceId));

  const designRows = await tx
    .select({ templateKey: bodyDesigns.templateKey, design: bodyDesigns.design })
    .from(bodyDesigns)
    .where(eq(bodyDesigns.workspaceId, workspaceId));

  const slots = slotsByTemplate(slotRows);
  const designs = designsByTemplate(designRows);
  return {
    layout: layout.mjml,
    theme: Object.fromEntries(themeRows.map((row) => [row.field, row.value])),
    sharedSlots: sharedSlotsOf(sharedRows),
    templates: templateRows.map(({ key, sample, schema }) => ({
      key,
      sample,
      schema,
      slots: slots[key] ?? {},
      ...(designs[key] && { design: designs[key] }),
    })),
    details: await filledDetails(tx, workspaceId),
    sections: await draftSections(tx, workspaceId),
  };
}

/** Slot rows → Template key → Slot name → locale → Liquid source. */
export function slotsByTemplate(
  rows: readonly { templateKey: string; slot: string; locale: string; value: string }[],
): Record<string, Record<string, Record<string, string>>> {
  const slots = record<Record<string, Record<string, string>>>();
  for (const { templateKey, slot, locale, value } of rows) {
    ((slots[templateKey] ??= record())[slot] ??= record())[locale] = value;
  }
  return slots;
}

/** Design rows → Template key → its design (stored as validated JSON). */
export function designsByTemplate(
  rows: readonly { templateKey: string; design: string }[],
): Record<string, BodyDesign> {
  const designs = record<BodyDesign>();
  for (const { templateKey, design } of rows) designs[templateKey] = parseDesign(design);
  return designs;
}
