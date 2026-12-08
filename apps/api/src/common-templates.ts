/**
 * Common Templates (docs/adr/0060). An Account's Owners and Admins design an email once
 * (`common_templates`, a draft and its newest published revision) and publish it to all of the
 * Account's Workspaces or the ones ticked. Each target Workspace gets a copy: a Template under
 * the same key whose drafts are the revision's, published there with the
 * Workspace's own Theme and details. A copy in `common` mode takes each new revision at once
 * (common-publish.ts runs that in the worker); the first change made in the Workspace makes it
 * `own`, which new revisions never overwrite: it says "Updated by <Account>" until someone
 * chooses "Use theirs" (back to `common`) or "Keep mine".
 *
 * Admins Lock single Elements (docs/adr/0067, locked-elements.ts): no Workspace changes them,
 * and every copy sends them as the newest revision has them.
 */
import { builtInStarter, CompileError, inboxPreview } from "@livery/compile";
import {
  DEFAULT_LOCALE,
  elementIds,
  elementSlots,
  isUuid,
  syncedSections,
  type BodyDesign,
  type CommonContent,
  type CommonDetails,
  type CommonPreview,
  type CommonCopy,
  type CommonTargets,
  type CommonTemplate,
  type CommonTemplateWithDraft,
  type CommonTemplateWorkspace,
  type CommonTranslation,
  type SectionContent,
  type SlotUsingVariables,
  type StarterContent,
  type VersionCheck,
  templateKeyFromName,
} from "@livery/contract";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { canonicalJson } from "@livery/contract";
import { withAccount, withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import {
  accounts,
  accountStarters,
  commonTemplateDeliveries,
  commonTemplateRemovals,
  commonTemplates,
  templates,
  workspaces,
} from "./db/schema.ts";
import { accountFieldRefusal, readAccountFields, withoutAccountKeys } from "./account-fields.ts";
import { accountSectionContents, expandAccountSections } from "./account-sections.ts";
import { commonChanges } from "./common-changes.ts";
import { textsUsingRemovedDetails, withLockedDetails } from "./common-details.ts";
import { resetDrafts } from "./draft-reset.ts";
import {
  keepLockedElements,
  lockedElementsOf,
  lockedIds,
  type LockedElements,
} from "./locked-elements.ts";
import { NoChangesError, publishInTransaction, type PublishDeps } from "./publish.ts";
import { checkTemplateRoom } from "./plans.ts";
import { previewStarterContent, PreviewError } from "./preview.ts";
import { sampleMismatches } from "./sample-check.ts";
import { deleteTemplateDrafts } from "./template-delete.ts";
import { readSource, type Author, type Source } from "./versions.ts";

type CommonRow = typeof commonTemplates.$inferSelect;

/** Why a common Template write was refused, for its route to answer with. */
export class CommonTemplateError extends Error {
  readonly status: 400 | 404 | 409 | 422;
  readonly code: string;
  /** A 422's publish checks: what to fix. */
  readonly checks: VersionCheck[];
  constructor(
    status: 400 | 404 | 409 | 422,
    code: string,
    message: string,
    checks: VersionCheck[] = [],
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.checks = checks;
  }
}

/**
 * How a common email is rendered: with its links checked too, as its publish checks them, and
 * for which recipient's locale (absent: the English). Every language it has is compiled, and so
 * checked, whichever is rendered.
 */
interface CommonRender {
  withLinks?: boolean;
  locale?: string;
}

/** A common email's preview, as its routes answer it (`CommonPreview`). */
async function commonPreview(
  deps: Pick<PublishDeps, "db" | "images" | "links">,
  workspaceId: string,
  content: CommonContent,
  options: CommonRender = {},
): Promise<CommonPreview> {
  const { subject, html, checks } = await renderCommon(deps, workspaceId, content, options);
  const inbox = inboxPreview(subject, html);
  return { subject, html, checks, previewText: inbox.previewText, inbox };
}

/** A common email rendered as one Workspace would send it, its plain text too. */
async function renderCommon(
  deps: Pick<PublishDeps, "db" | "images" | "links">,
  workspaceId: string,
  content: CommonContent,
  options: CommonRender,
) {
  try {
    return await previewStarterContent(deps, workspaceId, content, options);
  } catch (error) {
    if (!(error instanceof PreviewError)) throw error;
    throw new CommonTemplateError(422, error.code, error.message, error.checks);
  }
}

const notFound = () => new CommonTemplateError(404, "not_found", "No such common email");

/** Subject and preview text: the texts every email has besides its Elements'. */
const FIXED_TEXTS = ["subject", "preheader"] as const;

// ---------------------------------------------------------------------------------------------
// The Account's side
// ---------------------------------------------------------------------------------------------

function targetsOf(row: Pick<CommonRow, "allWorkspaces" | "workspaceIds">): CommonTargets {
  return { all: row.allWorkspaces, workspaces: row.allWorkspaces ? [] : row.workspaceIds };
}

/**
 * A row's summary. Its draft is compared with its newest revision as the draft would publish:
 * with its synced Account sections in their place (`sections`, docs/adr/0079).
 */
function summaryOf(row: CommonRow, sections: ReadonlyMap<string, SectionContent>): CommonTemplate {
  const publishing = expandAccountSections(row.draft, sections);
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    revision: row.revision,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    unpublishedChanges:
      row.published === null || canonicalJson(row.published) !== canonicalJson(publishing),
    targets: targetsOf(row),
  };
}

function withDraft(
  row: CommonRow,
  sections: ReadonlyMap<string, SectionContent>,
): CommonTemplateWithDraft {
  const changes = commonChanges(row.published, expandAccountSections(row.draft, sections));
  return { ...summaryOf(row, sections), draft: row.draft, changes };
}

/** The draft as its publish, preview and Send test take it: its Account sections in place. */
async function publishingDraft(tx: WorkspaceTx, row: CommonRow): Promise<CommonContent> {
  return expandAccountSections(row.draft, await accountSectionContents(tx, row.accountId));
}

async function findRow(tx: WorkspaceTx, id: string): Promise<CommonRow | undefined> {
  if (!isUuid(id)) return undefined;
  const [row] = await tx.select().from(commonTemplates).where(eq(commonTemplates.id, id));
  return row;
}

async function rowOrThrow(tx: WorkspaceTx, id: string): Promise<CommonRow> {
  const row = await findRow(tx, id);
  if (!row) throw notFound();
  return row;
}

/**
 * The row for a write that reads it first, locked until the transaction ends. Every writer of
 * the draft reads the whole draft and writes it back, so two at once (a design save and a Lock,
 * a text) must go one after the other, or the later one writes the earlier one's change away.
 */
async function rowToChange(tx: WorkspaceTx, id: string): Promise<CommonRow> {
  if (!isUuid(id)) throw notFound();
  const [row] = await tx
    .select()
    .from(commonTemplates)
    .where(eq(commonTemplates.id, id))
    .for("update");
  if (!row) throw notFound();
  return row;
}

export async function listCommonTemplates(
  db: Database,
  accountId: string,
): Promise<CommonTemplate[]> {
  const { rows, sections } = await withAccount(db, accountId, async (tx) => ({
    rows: await tx
      .select()
      .from(commonTemplates)
      .where(eq(commonTemplates.accountId, accountId))
      .orderBy(asc(commonTemplates.name), asc(commonTemplates.key)),
    sections: await accountSectionContents(tx, accountId),
  }));
  return rows.map((row) => summaryOf(row, sections));
}

export async function readCommonTemplate(
  db: Database,
  accountId: string,
  id: string,
): Promise<CommonTemplateWithDraft> {
  return withAccount(db, accountId, async (tx) =>
    withDraft(await rowOrThrow(tx, id), await accountSectionContents(tx, accountId)),
  );
}

/** A Starter's content for a common Template: a built-in one, or one of the Account's. */
async function starterContent(
  tx: WorkspaceTx,
  accountId: string,
  id: string,
): Promise<StarterContent | undefined> {
  const builtIn = builtInStarter(id);
  if (builtIn) {
    const { subject, preheader, design, texts, schema, sample } = builtIn;
    return { subject, preheader, design, texts, schema, sample };
  }
  if (!isUuid(id)) return undefined;
  const [row] = await tx
    .select({ content: accountStarters.content })
    .from(accountStarters)
    .where(and(eq(accountStarters.accountId, accountId), eq(accountStarters.id, id)));
  return row?.content;
}

/** A new common Template from a Starter, going to every Workspace, published to none yet. */
export async function createCommonTemplate(
  db: Database,
  accountId: string,
  input: { name: string; starter: string },
): Promise<CommonTemplateWithDraft> {
  const row = await withAccount(db, accountId, async (tx) => {
    const found = await starterContent(tx, accountId, input.starter);
    if (!found) throw new CommonTemplateError(404, "not_found", `No Starter "${input.starter}"`);
    // The Account's fields come to every email by themselves: the draft doesn't declare them.
    const content = withoutAccountKeys(found, await readAccountFields(tx, accountId));
    // It takes one of the plan's emails; its copies in the Workspaces take none (docs/adr/0116).
    await checkTemplateRoom(tx, accountId, null);
    const taken = await tx
      .select({ key: commonTemplates.key })
      .from(commonTemplates)
      .where(eq(commonTemplates.accountId, accountId));
    const key = templateKeyFromName(input.name, new Set(taken.map((t) => t.key)));
    const [created] = await tx
      .insert(commonTemplates)
      .values({ accountId, key, name: input.name, draft: content })
      .returning();
    return created!;
  });
  return withDraft(row, new Map());
}

export async function renameCommonTemplate(
  db: Database,
  accountId: string,
  id: string,
  name: string,
): Promise<CommonTemplate> {
  return withAccount(db, accountId, async (tx) => {
    await rowToChange(tx, id);
    const [row] = await tx
      .update(commonTemplates)
      .set({ name })
      .where(eq(commonTemplates.id, id))
      .returning();
    return summaryOf(row!, await accountSectionContents(tx, accountId));
  });
}

/**
 * Stores the draft design, and drops the text of Elements it no longer has. Returns the removed
 * texts as draft paths, as a Template's design write does (`templates/{key}/slots/...`).
 */
export async function setCommonDesign(
  db: Database,
  accountId: string,
  id: string,
  design: BodyDesign,
): Promise<string[]> {
  return withAccount(db, accountId, async (tx) => {
    const row = await rowToChange(tx, id);
    // Synced, only the Account's own sections (docs/adr/0079): a Workspace's are its own, and a
    // common email holds their copies (docs/adr/0066).
    const sections = await accountSectionContents(tx, accountId);
    if (syncedSections(design).some((section) => !sections.has(section))) {
      throw new CommonTemplateError(
        400,
        "invalid_request",
        "A common email holds a synced section only of the account's own: add a workspace's section as a copy.",
      );
    }
    const kept = new Set(elementSlots(design));
    const keptOf = (texts: Readonly<Record<string, string>>) =>
      Object.fromEntries(Object.entries(texts).filter(([slot]) => kept.has(slot)));
    const removedOf = (texts: Readonly<Record<string, string>>, locale: string) =>
      Object.keys(texts)
        .filter((slot) => !kept.has(slot))
        .map((slot) => `templates/${row.key}/slots/${slot}/${locale}`);
    const removed = removedOf(row.draft.texts, DEFAULT_LOCALE);
    // Its text in the other languages goes where the English does, each said as its own path.
    const translations: Record<string, CommonTranslation> = {};
    for (const locale of Object.keys(row.draft.translations ?? {}).toSorted()) {
      const entry = row.draft.translations![locale]!;
      translations[locale] = { ...entry, texts: keptOf(entry.texts) };
      removed.push(...removedOf(entry.texts, locale));
    }
    const draft = withTranslations(
      { ...row.draft, design, texts: keptOf(row.draft.texts) },
      translations,
    );
    await tx
      .update(commonTemplates)
      .set({ draft: withLocks(draft, row.draft.locked ?? []) })
      .where(eq(commonTemplates.id, id));
    return removed;
  });
}

/**
 * `content` with `translations` for its other languages, but for a locale left with no text.
 * With none, no `translations` at all: an email in English alone is stored as it always was.
 */
function withTranslations(
  content: CommonContent,
  translations: Readonly<Record<string, CommonTranslation>>,
): CommonContent {
  const { translations: _translations, ...rest } = content;
  const written = Object.entries(translations).filter(
    ([, { subject, preheader, texts }]) =>
      subject !== undefined || preheader !== undefined || Object.keys(texts).length > 0,
  );
  return written.length === 0 ? rest : { ...rest, translations: Object.fromEntries(written) };
}

/**
 * `content` Locking `locked` of its Elements, in design order: those its design has. With none,
 * no `locked` at all, as content without Locks always was.
 */
function withLocks(content: CommonContent, locked: readonly string[]): CommonContent {
  const { locked: _locked, ...rest } = content;
  const wanted = new Set(locked);
  const ids = [...elementIds(content.design)].filter((id) => wanted.has(id));
  return ids.length === 0 ? rest : { ...rest, locked: ids };
}

/**
 * Locks one of the draft's Elements, or unlocks it, and answers the draft's Locked Elements.
 * Refuses (400) to Lock an Element the draft's design doesn't have.
 */
export async function setCommonLock(
  db: Database,
  accountId: string,
  id: string,
  elementId: string,
  lock: boolean,
): Promise<string[]> {
  return withAccount(db, accountId, async (tx) => {
    const row = await rowToChange(tx, id);
    if (lock && !elementIds(row.draft.design).has(elementId)) {
      throw new CommonTemplateError(
        400,
        "invalid_request",
        `The email has no block "${elementId}" to lock`,
      );
    }
    const before = row.draft.locked ?? [];
    const after = lock ? [...before, elementId] : before.filter((e) => e !== elementId);
    const draft = withLocks(row.draft, after);
    await tx.update(commonTemplates).set({ draft }).where(eq(commonTemplates.id, id));
    return draft.locked ?? [];
  });
}

/**
 * Stores one draft text (`subject`, `preheader` or an Element's), or empties it (`""`): the
 * English, or with `locale` its text in that other language.
 */
export async function setCommonText(
  db: Database,
  accountId: string,
  id: string,
  slot: string,
  value: string,
  locale: string = DEFAULT_LOCALE,
): Promise<void> {
  await withAccount(db, accountId, async (tx) => {
    const row = await rowToChange(tx, id);
    const fixed = slot === "subject" || slot === "preheader";
    if (!fixed && !elementSlots(row.draft.design).includes(slot)) {
      throw new CommonTemplateError(
        400,
        "invalid_request",
        `The email has no text "${slot}": use ${FIXED_TEXTS.join(", ")} or one of its design's Elements`,
      );
    }
    let draft: CommonContent;
    if (locale !== DEFAULT_LOCALE) {
      const translation = translationWith(row.draft.translations?.[locale], slot, value);
      draft = withTranslations(row.draft, { ...row.draft.translations, [locale]: translation });
    } else if (fixed) draft = { ...row.draft, [slot]: value };
    else draft = { ...row.draft, texts: textsWith(row.draft.texts, slot, value) };
    await tx.update(commonTemplates).set({ draft }).where(eq(commonTemplates.id, id));
  });
}

/** `texts` with `value` as `slot`'s, or without it for an empty one. */
function textsWith(
  texts: Readonly<Record<string, string>>,
  slot: string,
  value: string,
): Record<string, string> {
  const { [slot]: _before, ...others } = texts;
  return value === "" ? others : { ...others, [slot]: value };
}

/**
 * Another language's text with `value` as `slot`'s. An empty value removes it, its subject and
 * preview text too (which the English keeps as `""`): what a language lacks reads the English.
 */
function translationWith(
  translation: CommonTranslation = { texts: {} },
  slot: string,
  value: string,
): CommonTranslation {
  if (slot !== "subject" && slot !== "preheader") {
    return { ...translation, texts: textsWith(translation.texts, slot, value) };
  }
  const { [slot]: _before, ...others } = translation;
  return value === "" ? others : { ...others, [slot]: value };
}

/** Takes a language out of the draft: all of its text in `locale`. Fine when it had none. */
export async function removeCommonLanguage(
  db: Database,
  accountId: string,
  id: string,
  locale: string,
): Promise<void> {
  await withAccount(db, accountId, async (tx) => {
    const row = await rowToChange(tx, id);
    const { [locale]: removed, ...others } = row.draft.translations ?? {};
    if (removed === undefined) return;
    await tx
      .update(commonTemplates)
      .set({ draft: withTranslations(row.draft, others) })
      .where(eq(commonTemplates.id, id));
  });
}

/**
 * Stores the draft's details (its JSON Schema) and their examples (docs/adr/0105), as a
 * Template's details write does. Refuses (400 `invalid_sample`) examples that don't match, and
 * answers `inUse` instead of storing when the draft's text, its synced sections' included, still
 * uses a detail this removes or renames. Workspaces get them with the next revision.
 */
export async function setCommonDetails(
  db: Database,
  accountId: string,
  id: string,
  details: CommonDetails,
): Promise<
  { details: CommonDetails } | { inUse: SlotUsingVariables[] } | { accountField: string }
> {
  const mismatches = sampleMismatches(details.schema, details.sample);
  if (mismatches.length > 0) {
    throw new CommonTemplateError(
      400,
      "invalid_sample",
      `The examples don't match the email's fields: ${mismatches.join("; ")}`,
    );
  }
  return withAccount(db, accountId, async (tx) => {
    const row = await rowToChange(tx, id);
    // A field of its own may not take the key of an Account field: every email has those already.
    const [account] = await tx
      .select({ name: accounts.name })
      .from(accounts)
      .where(eq(accounts.id, accountId));
    const clash = accountFieldRefusal(
      account?.name ?? "The account",
      await readAccountFields(tx, accountId),
      details.schema,
      { source: "editor", existing: row.draft.schema },
    );
    if (clash) return { accountField: clash };
    const inUse = textsUsingRemovedDetails(row.key, await publishingDraft(tx, row), details.schema);
    if (inUse.length > 0) return { inUse };
    const draft = { ...row.draft, schema: details.schema, sample: details.sample };
    await tx.update(commonTemplates).set({ draft }).where(eq(commonTemplates.id, id));
    return { details };
  });
}

/** The Account's Workspaces, by name. */
async function accountWorkspaces(
  tx: WorkspaceTx,
  accountId: string,
): Promise<{ id: string; name: string }[]> {
  return tx
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.accountId, accountId))
    .orderBy(asc(workspaces.name), asc(workspaces.id));
}

/** The Workspaces a common Template goes to, of those the Account has. */
function targetsAmong<T extends { id: string }>(
  row: Pick<CommonRow, "allWorkspaces" | "workspaceIds">,
  all: readonly T[],
): T[] {
  if (row.allWorkspaces) return [...all];
  const wanted = new Set(row.workspaceIds);
  return all.filter((workspace) => wanted.has(workspace.id));
}

/** What the fan-out needs to send one Workspace a common Template's newest revision. */
export interface Delivery {
  commonTemplateId: string;
  workspaceId: string;
}

/**
 * Marks each delivery `queued` for `revision`, ready for the worker. The caller sends the jobs
 * once its transaction has ended (common-publish.ts).
 */
async function queueDeliveries(
  tx: WorkspaceTx,
  row: CommonRow,
  workspaceIds: readonly string[],
): Promise<Delivery[]> {
  if (workspaceIds.length === 0) return [];
  await tx
    .insert(commonTemplateDeliveries)
    .values(
      workspaceIds.map((workspaceId) => ({
        commonTemplateId: row.id,
        workspaceId,
        accountId: row.accountId,
        revision: row.revision,
        status: "queued" as const,
        attempts: 0,
      })),
    )
    .onConflictDoUpdate({
      target: [commonTemplateDeliveries.commonTemplateId, commonTemplateDeliveries.workspaceId],
      set: { revision: row.revision, status: "queued", error: null, attempts: 0 },
    });
  return workspaceIds.map((workspaceId) => ({ commonTemplateId: row.id, workspaceId }));
}

/**
 * What a Workspace's copy becomes once the Account stops sending it there (docs/adr/0085):
 * `keep` leaves every copy as the Workspace's own email, live as it is; `remove` takes away the
 * copies that still use the Account's email, published by `memberId` (the Admin's Account
 * membership). A Workspace's own version always stays.
 */
export type Retraction = { remove: false } | { remove: true; memberId: string };

/**
 * A copy taken out of a Workspace's drafts: the worker publishes its removal there. It's kept in
 * `common_template_removals` until that publish lands, under its common Template (absent only in
 * jobs queued before removals were kept).
 */
export interface Removal {
  commonTemplateId?: string;
  workspaceId: string;
  key: string;
  memberId: string;
}

/**
 * Chooses which Workspaces get a common Template. Once it's published, a Workspace added gets
 * the newest revision (the deliveries returned); one taken off keeps its copy as its own email,
 * or loses it (`retraction`, the removals returned).
 */
export async function setCommonTargets(
  db: Database,
  accountId: string,
  id: string,
  targets: CommonTargets,
  retraction: Retraction = { remove: false },
): Promise<{
  template: CommonTemplate;
  deliveries: Delivery[];
  removed: string[];
  removals: Removal[];
}> {
  const result = await withAccount(db, accountId, async (tx) => {
    const row = await rowToChange(tx, id);
    const all = await accountWorkspaces(tx, accountId);
    const known = new Set(all.map((w) => w.id));
    const wanted = [...new Set(targets.workspaces.map((w) => w.toLowerCase()))];
    const stranger = wanted.find((w) => !known.has(w));
    if (!targets.all && stranger !== undefined) {
      throw new CommonTemplateError(400, "invalid_request", `No Workspace ${stranger} here`);
    }
    const before = new Set(targetsAmong(row, all).map((w) => w.id));
    const [updated] = await tx
      .update(commonTemplates)
      .set({ allWorkspaces: targets.all, workspaceIds: targets.all ? [] : wanted })
      .where(eq(commonTemplates.id, id))
      .returning();
    const after = new Set(targetsAmong(updated!, all).map((w) => w.id));
    const removed = [...before].filter((w) => !after.has(w));
    if (removed.length > 0) {
      await tx
        .delete(commonTemplateDeliveries)
        .where(
          and(
            eq(commonTemplateDeliveries.commonTemplateId, id),
            inArray(commonTemplateDeliveries.workspaceId, removed),
          ),
        );
    }
    const added = [...after].filter((w) => !before.has(w));
    const deliveries = updated!.published ? await queueDeliveries(tx, updated!, added) : [];
    return {
      template: summaryOf(updated!, await accountSectionContents(tx, accountId)),
      deliveries,
      removed,
    };
  });
  return {
    ...result,
    removals: await releaseCopies(db, result.removed, { id, accountId }, retraction),
  };
}

/**
 * The copies of the Workspaces a common Template no longer goes to. Each stays as the Workspace's
 * own email (nothing links it to the Account's now), unless it's to be removed and still uses the
 * Account's email: then its Template and drafts go, as a deleted email's do (docs/adr/0064), and
 * the removal returned is published by the worker, so it stops being sent. The removal is
 * written down in the transaction that takes the drafts, so it's never lost between the two.
 */
async function releaseCopies(
  db: Database,
  workspaceIds: readonly string[],
  { id: commonTemplateId, accountId }: { id: string; accountId: string },
  retraction: Retraction,
): Promise<Removal[]> {
  const removals: Removal[] = [];
  for (const workspaceId of workspaceIds) {
    const removedKey = await withWorkspace(db, workspaceId, async (tx) => {
      const mine = and(
        eq(templates.workspaceId, workspaceId),
        eq(templates.commonTemplateId, commonTemplateId),
      );
      // Locked: a first edit there (markOwnVersion) lands before this reads it, or after it's gone.
      const [copy] = await tx
        .select({ key: templates.key, mode: templates.commonMode })
        .from(templates)
        .where(mine)
        .for("update");
      if (!copy) return undefined;
      if (retraction.remove && copy.mode === "common") {
        await deleteTemplateDrafts(tx, workspaceId, copy.key);
        const waiting = {
          key: copy.key,
          memberId: retraction.memberId,
          status: "queued" as const,
          error: null,
          attempts: 0,
        };
        await tx
          .insert(commonTemplateRemovals)
          .values({ commonTemplateId, workspaceId, accountId, ...waiting })
          .onConflictDoUpdate({
            target: [commonTemplateRemovals.commonTemplateId, commonTemplateRemovals.workspaceId],
            set: waiting,
          });
        return copy.key;
      }
      await tx
        .update(templates)
        .set({ commonTemplateId: null, commonMode: null, commonBasedOn: null })
        .where(mine);
      return undefined;
    });
    if (removedKey !== undefined && retraction.remove) {
      removals.push({
        commonTemplateId,
        workspaceId,
        key: removedKey,
        memberId: retraction.memberId,
      });
    }
  }
  return removals;
}

/**
 * Publishes a removed copy's removal in its Workspace (the worker's job): the email stops being
 * sent there. Nothing to publish when it was never live, or the Workspace has made an email under
 * the key since, whose own publish decides. Either way the removal is done, and forgotten in the
 * same transaction.
 */
export async function publishRemoval(
  deps: PublishDeps,
  { commonTemplateId, workspaceId, key, memberId }: Removal,
): Promise<void> {
  await withWorkspace(deps.db, workspaceId, async (tx) => {
    const [again] = await tx
      .select({ key: templates.key })
      .from(templates)
      .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
    if (!again) await publishCopy(tx, deps, workspaceId, key, { memberId, keyId: null });
    if (commonTemplateId !== undefined) {
      await tx.delete(commonTemplateRemovals).where(removalOf(commonTemplateId, workspaceId));
    }
  });
}

/** One Workspace's waiting removal of a common Template. */
function removalOf(commonTemplateId: string, workspaceId: string) {
  return and(
    eq(commonTemplateRemovals.commonTemplateId, commonTemplateId),
    eq(commonTemplateRemovals.workspaceId, workspaceId),
  );
}

/**
 * Records a failed removal for the Admin, as `recordDeliveryFailure` does a delivery's: one more
 * attempt, `retrying` while the worker has tries left (`retryLimit` after the first), `failed`
 * once it has none. The email is still live in that Workspace meanwhile.
 */
export async function recordRemovalFailure(
  db: Database,
  { commonTemplateId, workspaceId }: Removal,
  error: unknown,
  retryLimit: number,
): Promise<void> {
  if (commonTemplateId === undefined) return;
  const attempts = sql`${commonTemplateRemovals.attempts} + 1`;
  await withWorkspace(db, workspaceId, (tx) =>
    tx
      .update(commonTemplateRemovals)
      .set({
        status: sql`case when ${attempts} > ${retryLimit} then 'failed' else 'retrying' end`,
        error: error instanceof CompileError ? error.message : "Livery couldn't remove it there.",
        attempts,
      })
      .where(removalOf(commonTemplateId, workspaceId)),
  );
}

/**
 * How long a removal may wait for its job before the Admin is offered Try again: longer than the
 * job's every retry takes (common-publish.ts), so one still waiting then lost its job (the API
 * stopped between writing it down and queueing it).
 */
const REMOVAL_OVERDUE_MS = 10 * 60_000;

/**
 * Publishes the draft as the next revision, published by `publisher` (their Account membership's
 * ID), once it compiles in the first target Workspace (or the Account's first, with none), and
 * queues it to every target Workspace. Refuses a draft that is the newest revision already.
 */
export async function publishCommonTemplate(
  deps: PublishDeps,
  accountId: string,
  id: string,
  publisher: string,
): Promise<{ revision: number; deliveries: Delivery[]; taken: TakenKey[] }> {
  const { row, draft, checkIn, targeted } = await withAccount(deps.db, accountId, async (tx) => {
    const found = await rowToChange(tx, id);
    const all = await accountWorkspaces(tx, accountId);
    return {
      row: found,
      draft: await publishingDraft(tx, found),
      checkIn: targetsAmong(found, all)[0] ?? all[0],
      targeted: targetsAmong(found, all),
    };
  });
  if (row.published && canonicalJson(row.published) === canonicalJson(draft)) {
    throw new CommonTemplateError(
      409,
      "no_changes",
      `This is revision ${String(row.revision)} already`,
    );
  }
  // Checked as a Workspace's publish is, links included: a page that isn't there refuses it. In
  // every language: a text one has and English lacks never reaches a copy, whose own publish
  // would fail on it.
  if (checkIn) await commonPreview(deps, checkIn.id, draft, { withLinks: true });
  // A Workspace with its own email under the key keeps it: a delivery there would only fail, so
  // none is queued and the publish says which ones they are.
  const taken: TakenKey[] = [];
  for (const workspace of targeted) {
    const email = await ownEmailWithKey(deps.db, workspace.id, row.key, id);
    if (email !== undefined) taken.push({ workspaceId: workspace.id, name: workspace.name, email });
  }
  const skipped = new Set(taken.map((t) => t.workspaceId));
  return withAccount(deps.db, accountId, async (tx) => {
    const [published] = await tx
      .update(commonTemplates)
      .set({
        published: draft,
        revision: sql`${commonTemplates.revision} + 1`,
        publishedAt: new Date(),
        publishedBy: publisher,
      })
      .where(eq(commonTemplates.id, id))
      .returning();
    const targets = targetsAmong(published!, await accountWorkspaces(tx, accountId));
    const deliveries = await queueDeliveries(
      tx,
      published!,
      targets.filter((w) => !skipped.has(w.id)).map((w) => w.id),
    );
    return { revision: published!.revision, deliveries, taken };
  });
}

/** A target Workspace that has an email of its own under the common Template's key. */
export interface TakenKey {
  workspaceId: string;
  name: string;
  /** Its own email's name. */
  email: string;
}

/**
 * The name of the Workspace's own email under `key`, when it isn't a copy of the common Template
 * `id`: that Workspace keeps it, and gets no copy (`DeliveryRefused` in deliverCommonRevision).
 */
async function ownEmailWithKey(
  db: Database,
  workspaceId: string,
  key: string,
  id: string,
): Promise<string | undefined> {
  const [email] = await withWorkspace(db, workspaceId, (tx) =>
    tx
      .select({ name: templates.name, commonTemplateId: templates.commonTemplateId })
      .from(templates)
      .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key))),
  );
  return email && email.commonTemplateId !== id ? (email.name ?? key) : undefined;
}

/**
 * The target Workspaces whose copy is their own version (`own`), which a new revision leaves as
 * it is ("Updated by <Account>"): their Managers are told of it (docs/adr/0065).
 */
export async function ownCopiesOf(
  db: Database,
  accountId: string,
  id: string,
): Promise<{ workspaceId: string; key: string }[]> {
  const targets = await withAccount(db, accountId, async (tx) =>
    targetsAmong(await rowOrThrow(tx, id), await accountWorkspaces(tx, accountId)),
  );
  const own: { workspaceId: string; key: string }[] = [];
  for (const workspace of targets) {
    const [copy] = await withWorkspace(db, workspace.id, (tx) =>
      tx
        .select({ key: templates.key })
        .from(templates)
        .where(
          and(
            eq(templates.workspaceId, workspace.id),
            eq(templates.commonTemplateId, id),
            eq(templates.commonMode, "own"),
          ),
        ),
    );
    if (copy) own.push({ workspaceId: workspace.id, key: copy.key });
  }
  return own;
}

/**
 * Every target Workspace and how it stands: whether its copy uses the Account's email, has its
 * own version, or the newest revision is still on its way or failed to arrive.
 */
export async function commonTemplateWorkspaces(
  db: Database,
  accountId: string,
  id: string,
): Promise<CommonTemplateWorkspace[]> {
  const { row, all, targets, deliveries, removals } = await withAccount(
    db,
    accountId,
    async (tx) => {
      const found = await rowOrThrow(tx, id);
      const everyWorkspace = await accountWorkspaces(tx, accountId);
      return {
        row: found,
        all: everyWorkspace,
        targets: targetsAmong(found, everyWorkspace),
        deliveries: await tx
          .select()
          .from(commonTemplateDeliveries)
          .where(eq(commonTemplateDeliveries.commonTemplateId, id)),
        removals: await tx
          .select()
          .from(commonTemplateRemovals)
          .where(eq(commonTemplateRemovals.commonTemplateId, id)),
      };
    },
  );
  const byWorkspace = new Map(deliveries.map((d) => [d.workspaceId, d]));
  const states: CommonTemplateWorkspace[] = [];
  for (const workspace of targets) {
    const delivery = byWorkspace.get(workspace.id);
    const [copy] = await withWorkspace(db, workspace.id, (tx) =>
      tx
        .select({ mode: templates.commonMode, basedOn: templates.commonBasedOn })
        .from(templates)
        .where(and(eq(templates.workspaceId, workspace.id), eq(templates.commonTemplateId, id))),
    );
    const base = {
      workspaceId: workspace.id,
      name: workspace.name,
      revision: copy?.basedOn ?? null,
      error: null,
      attempts: delivery?.attempts ?? 0,
    };
    const own = copy ? undefined : await ownEmailWithKey(db, workspace.id, row.key, id);
    if (own !== undefined) {
      states.push({
        ...base,
        state: "taken",
        error: `It has its own email called "${own}", which it keeps. Rename or delete that one there to get this one.`,
      });
    } else if (delivery?.status === "failed" || delivery?.status === "retrying") {
      states.push({ ...base, state: delivery.status, error: delivery.error });
    } else if (delivery?.status === "queued") {
      states.push({ ...base, state: "updating" });
    } else if (copy) {
      states.push({ ...base, state: copy.mode === "own" ? "own" : "using" });
    } else {
      states.push({ ...base, state: row.revision === 0 ? "waiting" : "updating" });
    }
  }
  // The Workspaces it was taken back from, until the removal is published there. One that gets
  // it again meanwhile is listed above, as a target.
  const targeted = new Set(targets.map((workspace) => workspace.id));
  const overdue = Date.now() - REMOVAL_OVERDUE_MS;
  for (const workspace of all) {
    const removal = removals.find((r) => r.workspaceId === workspace.id);
    if (!removal || targeted.has(workspace.id)) continue;
    const lost = removal.status !== "failed" && removal.updatedAt.getTime() < overdue;
    states.push({
      workspaceId: workspace.id,
      name: workspace.name,
      revision: null,
      attempts: removal.attempts,
      state: removal.status === "failed" || lost ? "remove_failed" : "removing",
      error: removal.error ?? (lost ? "Livery didn't finish removing it there." : null),
    });
  }
  return states;
}

/**
 * "Try again" for one Workspace: queues the newest revision to a target again, or, for a
 * Workspace the email was taken back from, its removal.
 */
export async function retryCommonDelivery(
  db: Database,
  accountId: string,
  id: string,
  workspaceId: string,
): Promise<{ delivery: Delivery } | { removal: Removal }> {
  return withAccount(db, accountId, async (tx) => {
    const row = await rowOrThrow(tx, id);
    const [waiting] = isUuid(workspaceId)
      ? await tx
          .update(commonTemplateRemovals)
          .set({ status: "queued", error: null, attempts: 0 })
          .where(removalOf(id, workspaceId.toLowerCase()))
          .returning()
      : [];
    if (waiting) {
      const { commonTemplateId, key, memberId } = waiting;
      return { removal: { commonTemplateId, workspaceId: waiting.workspaceId, key, memberId } };
    }
    if (!row.published) {
      throw new CommonTemplateError(409, "not_published", "Nothing is published yet");
    }
    const all = await accountWorkspaces(tx, accountId);
    if (!targetsAmong(row, all).some((w) => w.id === workspaceId.toLowerCase())) {
      throw new CommonTemplateError(404, "not_found", "That Workspace doesn't get this email");
    }
    const [delivery] = await queueDeliveries(tx, row, [workspaceId.toLowerCase()]);
    return { delivery: delivery! };
  });
}

/**
 * The draft (or the newest revision) as one of the Account's Workspaces would send it, to a
 * recipient of `locale` (absent: in English).
 */
export async function previewCommonTemplate(
  deps: Pick<PublishDeps, "db" | "images" | "links">,
  accountId: string,
  id: string,
  input: { workspace: string; published: boolean; checkLinks?: boolean; locale?: string },
): Promise<CommonPreview> {
  const { row, draft, inAccount } = await withAccount(deps.db, accountId, async (tx) => {
    const found = await rowOrThrow(tx, id);
    return {
      row: found,
      draft: await publishingDraft(tx, found),
      inAccount: (await accountWorkspaces(tx, accountId)).some(
        (w) => w.id === input.workspace.toLowerCase(),
      ),
    };
  });
  if (!inAccount) throw new CommonTemplateError(404, "not_found", "No such Workspace here");
  const content = input.published ? row.published : draft;
  if (!content) throw new CommonTemplateError(404, "not_found", "Nothing is published yet");
  return commonPreview(deps, input.workspace.toLowerCase(), content, {
    withLinks: input.checkLinks === true,
    locale: input.locale,
  });
}

/**
 * The draft as `workspace` of the Account would send it to a recipient of `locale` (absent: in
 * English), for its Send test: its subject, HTML and plain text, the locale it came out in, and
 * its key. 404 for a Workspace that isn't the Account's.
 */
export async function renderCommonTest(
  deps: Pick<PublishDeps, "db" | "images" | "links">,
  accountId: string,
  id: string,
  workspace: string,
  locale?: string,
): Promise<{
  key: string;
  render: () => Promise<{ subject: string; html: string; text: string; locale: string }>;
}> {
  const workspaceId = workspace.toLowerCase();
  const { row, draft, inAccount } = await withAccount(deps.db, accountId, async (tx) => {
    const found = await rowOrThrow(tx, id);
    return {
      row: found,
      draft: await publishingDraft(tx, found),
      inAccount: (await accountWorkspaces(tx, accountId)).some((w) => w.id === workspaceId),
    };
  });
  if (!inAccount) throw new CommonTemplateError(404, "not_found", "No such Workspace here");
  return {
    key: row.key,
    render: async () => {
      const { checks: _checks, ...email } = await renderCommon(deps, workspaceId, draft, {
        locale,
      });
      return email;
    },
  };
}

/**
 * Deletes a common Template; each Workspace keeps its copy as its own email, live as it is, or
 * loses it (`retraction`) unless it made its own version.
 *
 * Once it's deleted there is no page left to say a removal failed, so the removals are published
 * here, before it goes, and it goes only when every one landed (those still waiting from an
 * earlier change of its Workspaces too). Otherwise it stays, going to no Workspace, with the
 * removals that failed listed among its Workspaces, and this throws `remove_failed` (409) naming
 * them: deleting it again tries them once more.
 */
export async function deleteCommonTemplate(
  deps: PublishDeps,
  accountId: string,
  id: string,
  retraction: Retraction = { remove: false },
): Promise<void> {
  const { db } = deps;
  const { copies, names } = await withAccount(db, accountId, async (tx) => {
    const row = await rowToChange(tx, id);
    const all = await accountWorkspaces(tx, accountId);
    const targets = targetsAmong(row, all);
    // It goes nowhere from here on, whether or not the delete finishes.
    await tx
      .update(commonTemplates)
      .set({ allWorkspaces: false, workspaceIds: [] })
      .where(eq(commonTemplates.id, id));
    await tx
      .delete(commonTemplateDeliveries)
      .where(eq(commonTemplateDeliveries.commonTemplateId, id));
    return {
      copies: targets.map((w) => w.id),
      names: new Map(all.map((w) => [w.id, w.name])),
    };
  });
  await releaseCopies(db, copies, { id, accountId }, retraction);
  const waiting = await withAccount(db, accountId, (tx) =>
    tx.select().from(commonTemplateRemovals).where(eq(commonTemplateRemovals.commonTemplateId, id)),
  );
  const failed: string[] = [];
  for (const { commonTemplateId, workspaceId, key, memberId } of waiting) {
    const removal = { commonTemplateId, workspaceId, key, memberId };
    try {
      await publishRemoval(deps, removal);
    } catch (error) {
      // No retries here: the Admin deletes again.
      await recordRemovalFailure(db, removal, error, 0);
      console.error(JSON.stringify({ commonTemplateRemoval: removal, error: String(error) }));
      failed.push(names.get(workspaceId) ?? "a workspace");
    }
  }
  if (failed.length > 0) {
    throw new CommonTemplateError(
      409,
      "remove_failed",
      `Livery couldn't remove it from ${listOf(failed)}, so this common email is still here. Delete it again to try once more.`,
    );
  }
  await withAccount(db, accountId, (tx) =>
    tx.delete(commonTemplates).where(eq(commonTemplates.id, id)),
  );
}

/** "A", "A and B", "A, B and C". */
function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
}

/**
 * The common Templates a new Workspace gets: every published one going to all Workspaces.
 * Queued for it like any other target (common-publish.ts sends the jobs).
 */
export async function deliveriesForNewWorkspace(
  db: Database,
  accountId: string,
  workspaceId: string,
): Promise<Delivery[]> {
  return withAccount(db, accountId, async (tx) => {
    const rows = await tx
      .select()
      .from(commonTemplates)
      .where(
        and(
          eq(commonTemplates.accountId, accountId),
          eq(commonTemplates.allWorkspaces, true),
          isNotNull(commonTemplates.published),
        ),
      );
    const deliveries: Delivery[] = [];
    for (const row of rows) deliveries.push(...(await queueDeliveries(tx, row, [workspaceId])));
    return deliveries;
  });
}

// ---------------------------------------------------------------------------------------------
// Account Starters ("Common templates" in the editor)
// ---------------------------------------------------------------------------------------------

/** The Account's name, as one row (none for no such Account), in its own transaction. */
export function accountNameRows(tx: WorkspaceTx, accountId: string) {
  return tx.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, accountId));
}

export async function listAccountStarters(
  db: Database,
  accountId: string,
): Promise<{ id: string; name: string }[]> {
  return withAccount(db, accountId, (tx) =>
    tx
      .select({ id: accountStarters.id, name: accountStarters.name })
      .from(accountStarters)
      .where(eq(accountStarters.accountId, accountId))
      .orderBy(desc(accountStarters.createdAt), accountStarters.id),
  );
}

/** Saves content as one of the Account's Starters, in every Workspace's gallery. */
export async function saveAccountStarter(
  tx: WorkspaceTx,
  accountId: string,
  name: string,
  content: StarterContent,
): Promise<string> {
  const [row] = await tx
    .insert(accountStarters)
    .values({ accountId, name, content })
    .returning({ id: accountStarters.id });
  return row!.id;
}

/** A common Template's draft as a Starter's content, or undefined for none in the Account. */
export async function commonDraftOf(
  db: Database,
  accountId: string,
  id: string,
): Promise<StarterContent | undefined> {
  const draft = await withAccount(db, accountId, async (tx) => {
    const row = await findRow(tx, id);
    // The Account's sections as copies: a Starter makes emails of the Workspace's own.
    return (
      row && {
        draft: await publishingDraft(tx, row),
        fields: await readAccountFields(tx, accountId),
      }
    );
  });
  if (!draft) return undefined;
  // A Starter makes emails of the Workspace's own: nothing in them is the Account's to Lock. It
  // takes the English only: a Starter's content holds one text per Element Slot.
  const { locked: _locked, translations: _translations, ...content } = draft.draft;
  // Nor does a Starter declare an Account field's key (a draft can't, but a Starter must not).
  return withoutAccountKeys(content, draft.fields);
}

export async function deleteAccountStarter(
  db: Database,
  accountId: string,
  id: string,
): Promise<boolean> {
  if (!isUuid(id)) return false;
  const removed = await withAccount(db, accountId, (tx) =>
    tx
      .delete(accountStarters)
      .where(and(eq(accountStarters.accountId, accountId), eq(accountStarters.id, id)))
      .returning({ id: accountStarters.id }),
  );
  return removed.length > 0;
}

// ---------------------------------------------------------------------------------------------
// A Workspace's copy
// ---------------------------------------------------------------------------------------------

/** The Template columns a copy's state is read from. */
export const copyColumns = {
  commonTemplateId: templates.commonTemplateId,
  commonMode: templates.commonMode,
  commonBasedOn: templates.commonBasedOn,
};

type CopyColumns = {
  commonTemplateId: string | null;
  commonMode: CommonCopy["mode"] | null;
  commonBasedOn: number | null;
};

/**
 * Each Template's `common`, as the API answers it: read inside the Workspace's transaction, which
 * sees its Account's common Templates and name (docs/adr/0048).
 */
export async function withCommonCopies<T extends CopyColumns>(
  tx: WorkspaceTx,
  rows: readonly T[],
): Promise<(Omit<T, keyof CopyColumns> & { common: CommonCopy | null })[]> {
  const ids = [...new Set(rows.flatMap((r) => (r.commonTemplateId ? [r.commonTemplateId] : [])))];
  const commons =
    ids.length === 0
      ? []
      : await tx
          .select({
            id: commonTemplates.id,
            revision: commonTemplates.revision,
            account: accounts.name,
            published: commonTemplates.published,
          })
          .from(commonTemplates)
          .innerJoin(accounts, eq(accounts.id, commonTemplates.accountId))
          .where(inArray(commonTemplates.id, ids));
  const byId = new Map(commons.map((c) => [c.id, c]));
  return rows.map(({ commonTemplateId, commonMode, commonBasedOn, ...rest }) => {
    const found = commonTemplateId ? byId.get(commonTemplateId) : undefined;
    const mode = commonMode ?? "common";
    const basedOn = commonBasedOn ?? 0;
    const common: CommonCopy | null = found
      ? {
          id: found.id,
          account: found.account,
          mode,
          basedOnRevision: basedOn,
          revision: found.revision,
          updated: mode === "own" && found.revision > basedOn,
          locked: lockedIds(found.published ? lockedElementsOf(found.published, "") : undefined),
          languages: Object.keys(found.published?.translations ?? {}).toSorted(),
        }
      : null;
    return { ...rest, common };
  });
}

/**
 * A copy's drafts as draft paths: what a copy of `content` under `key` holds. Its design, and
 * its text (subject, preview text, each Element's) at en-US and, for each other language the
 * Account wrote, at that locale: only en-US paths for an email in English alone.
 */
function copySource(key: string, content: CommonContent): Source {
  const source: Source = {
    [`templates/${key}/body-design`]: JSON.stringify(content.design),
  };
  const slots = elementSlots(content.design);
  const languages = { [DEFAULT_LOCALE]: content, ...content.translations };
  for (const [locale, { subject = "", preheader = "", texts }] of Object.entries(languages)) {
    const values: [string, string][] = [
      ["subject", subject],
      ["preheader", preheader],
      ...slots.map((slot): [string, string] => [slot, texts[slot] ?? ""]),
    ];
    for (const [slot, value] of values) {
      if (value !== "") source[`templates/${key}/slots/${slot}/${locale}`] = value;
    }
  }
  return source;
}

/**
 * Makes the Workspace's `key` a `common` copy of `common`'s newest revision: its definition, and
 * its design and text (subject, preview text, each Element's) exactly the revision's, in every
 * language it has and in no other. The caller publishes.
 */
async function writeCopy(
  tx: WorkspaceTx,
  workspaceId: string,
  common: CommonRow & { published: CommonContent },
): Promise<void> {
  const { key, published: content } = common;
  await tx
    .insert(templates)
    .values({
      workspaceId,
      key,
      schema: content.schema,
      sample: content.sample,
      source: "editor",
      name: common.name,
      commonTemplateId: common.id,
      commonMode: "common",
      commonBasedOn: common.revision,
    })
    .onConflictDoUpdate({
      target: [templates.workspaceId, templates.key],
      set: {
        schema: content.schema,
        sample: content.sample,
        commonTemplateId: common.id,
        commonMode: "common",
        commonBasedOn: common.revision,
        updatedAt: new Date(),
      },
    });
  const target = copySource(key, content);
  const drafts = await readSource(tx, workspaceId);
  const prefix = `templates/${key}/`;
  const paths = [...Object.keys(drafts), ...Object.keys(target)].filter((path) =>
    path.startsWith(prefix),
  );
  await resetDrafts(tx, workspaceId, target, paths);
}

/**
 * Puts the revision's Locked Elements, with their text in every language the Account wrote it
 * in, into an `own` copy's drafts, so its own version shows and publishes the Account's
 * (docs/adr/0067). It stays `own`.
 */
async function writeLockedElements(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
  locked: LockedElements,
): Promise<void> {
  const drafts = await readSource(tx, workspaceId);
  const target: Source = {};
  const paths: string[] = [];
  const designPath = `templates/${key}/body-design`;
  const stored = drafts[designPath];
  if (stored !== undefined) {
    const own = JSON.parse(stored) as BodyDesign;
    target[designPath] = JSON.stringify(keepLockedElements(own, locked));
    paths.push(designPath);
  }
  for (const [slot, text] of locked.texts) {
    const prefix = `templates/${key}/slots/${slot}/`;
    // Its text in every locale here goes: a Locked Slot holds the Account's languages alone,
    // and any other locale falls back to the revision's en-US.
    paths.push(...Object.keys(drafts).filter((path) => path.startsWith(prefix)));
    for (const [locale, value] of Object.entries(text)) target[`${prefix}${locale}`] = value;
  }
  await resetDrafts(tx, workspaceId, target, [...new Set([...paths, ...Object.keys(target)])]);
}

/**
 * Gives an `own` copy the revision's details its Locked Elements read and it lacks, with their
 * examples (`withLockedDetails`). It stays `own`: the Account's Locked Elements aren't its change.
 */
async function addLockedDetails(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
  revision: CommonContent,
  locked: LockedElements,
): Promise<void> {
  const mine = and(eq(templates.workspaceId, workspaceId), eq(templates.key, key));
  const [copy] = await tx
    .select({ schema: templates.schema, sample: templates.sample })
    .from(templates)
    .where(mine);
  const added = copy && withLockedDetails(revision, locked, copy);
  if (added)
    await tx
      .update(templates)
      .set({ ...added, updatedAt: new Date() })
      .where(mine);
}

/** Publishes the Workspace's `key` alone (docs/adr/0053); already live is fine. */
async function publishCopy(
  tx: WorkspaceTx,
  deps: Omit<PublishDeps, "db">,
  workspaceId: string,
  key: string,
  author: Author,
): Promise<void> {
  try {
    await publishInTransaction(tx, deps, workspaceId, author, {
      only: { templates: [key], theme: false, layout: false, details: false },
    });
  } catch (error) {
    if (!(error instanceof NoChangesError)) throw error;
  }
}

/** Why a delivery can't happen, whatever retries do: said to the Admin as it is. */
export class DeliveryRefused extends Error {}

/**
 * Sends one Workspace the common Template's newest revision (the fan-out's job): a `common` copy,
 * or no copy yet, takes it and publishes it at once, by whoever published the revision; an `own`
 * copy is left as it is (it shows "Updated by <Account>"). Returns false when there's nothing to
 * send: the common Template is gone, unpublished, or no longer goes to this Workspace. Throws
 * `DeliveryRefused` when the Workspace has an email of its own under the same key.
 */
export async function deliverCommonRevision(
  deps: PublishDeps,
  { commonTemplateId, workspaceId }: Delivery,
): Promise<boolean> {
  return withWorkspace(deps.db, workspaceId, async (tx) => {
    const common = await findRow(tx, commonTemplateId);
    const [workspace] = await tx
      .select({ accountId: workspaces.accountId })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    const published = common?.published;
    const targeted =
      common &&
      workspace?.accountId === common.accountId &&
      (common.allWorkspaces || common.workspaceIds.includes(workspaceId));
    if (!common || !published || !targeted) return false;
    // Locked, so a first edit in the Workspace (which marks it its own, markOwnVersion) either
    // commits first and is seen here, or waits and lands on top of this delivery.
    const [copy] = await tx
      .select({ name: templates.name, ...copyColumns })
      .from(templates)
      .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, common.key)))
      .for("update");
    if (copy && copy.commonTemplateId !== common.id) {
      throw new DeliveryRefused(
        `This workspace already has its own email called "${copy.name ?? common.key}"`,
      );
    }
    const author: Author = { memberId: common.publishedBy ?? common.accountId, keyId: null };
    if (copy?.commonMode !== "own") {
      await writeCopy(tx, workspaceId, { ...common, published });
      await publishCopy(tx, deps, workspaceId, common.key, author);
    } else {
      // An own version isn't published for it, but its drafts take the Locked Elements, and
      // its details the revision's they read (docs/adr/0105).
      const locked = lockedElementsOf(published, "");
      if (locked) {
        await writeLockedElements(tx, workspaceId, common.key, locked);
        await addLockedDetails(tx, workspaceId, common.key, published, locked);
      }
    }
    await tx
      .update(commonTemplateDeliveries)
      .set({ status: "done", error: null, revision: common.revision })
      .where(
        and(
          eq(commonTemplateDeliveries.commonTemplateId, commonTemplateId),
          eq(commonTemplateDeliveries.workspaceId, workspaceId),
        ),
      );
    return true;
  });
}

/**
 * Records a failed delivery for the Admin: its reason, and one more attempt. It's `retrying`
 * while the worker has tries left (`retryLimit` after the first), `failed` once it has none or
 * retrying can't help (`DeliveryRefused`).
 */
export async function recordDeliveryFailure(
  db: Database,
  { commonTemplateId, workspaceId }: Delivery,
  error: unknown,
  retryLimit: number,
): Promise<void> {
  const refused = error instanceof DeliveryRefused;
  const message =
    refused || error instanceof CompileError ? error.message : "Livery couldn't publish it there.";
  const attempts = sql`${commonTemplateDeliveries.attempts} + 1`;
  await withWorkspace(db, workspaceId, (tx) =>
    tx
      .update(commonTemplateDeliveries)
      .set({
        status: refused
          ? "failed"
          : sql`case when ${attempts} > ${retryLimit} then 'failed' else 'retrying' end`,
        error: message,
        attempts,
      })
      .where(
        and(
          eq(commonTemplateDeliveries.commonTemplateId, commonTemplateId),
          eq(commonTemplateDeliveries.workspaceId, workspaceId),
        ),
      ),
  );
}

/** A copy in this Workspace and its common Template, or a refusal. */
async function copyOf(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<{ copy: CopyColumns; common: CommonRow }> {
  const [copy] = await tx
    .select(copyColumns)
    .from(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
  const common = copy?.commonTemplateId ? await findRow(tx, copy.commonTemplateId) : undefined;
  if (!copy || !common) {
    throw new CommonTemplateError(404, "not_found", `"${key}" isn't an email from the Account`);
  }
  return { copy, common };
}

/**
 * "Use theirs" (and "Go back to <Account>'s email"): the copy becomes `common` again, its drafts
 * the newest revision's, published at once.
 */
export async function useCommonVersion(
  deps: PublishDeps,
  workspaceId: string,
  key: string,
  author: Author,
): Promise<void> {
  await withWorkspace(deps.db, workspaceId, async (tx) => {
    const { common } = await copyOf(tx, workspaceId, key);
    const published = common.published;
    if (!published) throw new CommonTemplateError(404, "not_found", "Nothing is published yet");
    await writeCopy(tx, workspaceId, { ...common, published });
    try {
      await publishCopy(tx, deps, workspaceId, key, author);
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      throw new CommonTemplateError(422, error.code, error.message);
    }
    await tx
      .update(commonTemplateDeliveries)
      .set({ status: "done", error: null, revision: common.revision })
      .where(
        and(
          eq(commonTemplateDeliveries.commonTemplateId, common.id),
          eq(commonTemplateDeliveries.workspaceId, workspaceId),
        ),
      );
  });
}

/** "Keep mine": the `own` copy is based on the newest revision now, so it isn't "updated". */
export async function keepOwnVersion(
  db: Database,
  workspaceId: string,
  key: string,
): Promise<void> {
  await withWorkspace(db, workspaceId, async (tx) => {
    const { copy, common } = await copyOf(tx, workspaceId, key);
    if (copy.commonMode !== "own") {
      throw new CommonTemplateError(
        409,
        "not_own",
        "This email uses the Account's version: there's nothing of yours to keep",
      );
    }
    await tx
      .update(templates)
      .set({ commonBasedOn: common.revision })
      .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
  });
}

/**
 * The Account's newest revision of a copy, as this Workspace would send it to a recipient of
 * `locale` (absent: in English), for Compare.
 */
export async function previewCommonVersion(
  deps: Pick<PublishDeps, "db" | "images">,
  workspaceId: string,
  key: string,
  locale?: string,
): Promise<CommonPreview> {
  const published = await withWorkspace(
    deps.db,
    workspaceId,
    async (tx) => (await copyOf(tx, workspaceId, key)).common.published,
  );
  if (!published) throw new CommonTemplateError(404, "not_found", "Nothing is published yet");
  return commonPreview(deps, workspaceId, published, { locale });
}
