import {
  compileBundle,
  CompileError,
  inboxPreview,
  type CompiledDraft,
  type Draft,
  type DraftTemplate,
} from "@livery/compile";
import {
  DEFAULT_LOCALE,
  type CheckRun,
  type CommonContent,
  type Preview,
  type PreviewRequest,
  type PublishSelection,
  type StarterContent,
  type VersionCheck,
} from "@livery/contract";
import { loadBundle, renderEmail } from "@livery/render";
import { withWorkspace, type Database } from "./db/client.ts";
import { withAccountFields } from "./account-fields.ts";
import { withLockedElements } from "./locked-elements.ts";
import {
  latestVersion,
  publishCheckOptions,
  readDraft,
  withFirstTheme,
  withLiveEmails,
  withWorkspaceName,
  type CheckDeps,
} from "./publish.ts";
import { draftFromSource, selectedSource } from "./publish-scope.ts";
import { sampleMismatches } from "./sample-check.ts";
import { readSource, readVersion, startingPoint, type Source } from "./versions.ts";

/**
 * What a preview reads: the drafts, and what the checks read (`CheckDeps`). Only a check run
 * fetches links: a preview runs on every edit, and its checks leave them out.
 */
export type PreviewDeps = { db: Database } & CheckDeps;

/** Why a preview could not be rendered. The route turns it into the error body. */
export class PreviewError extends Error {
  readonly status: 400 | 404 | 422;
  readonly code: string;
  readonly checks: VersionCheck[];
  constructor(status: 400 | 404 | 422, code: string, message: string, checks: VersionCheck[] = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.checks = checks;
  }
}

/**
 * The current drafts (or `snapshot`, a Publish request's), and a compile of them into the bundle
 * a publish would store now (or of part of them, for a preview). Nothing is stored. Links are
 * checked only `withLinks`, a check run's or a publish's; without it it's a preview, which shows
 * an unfinished email too (`CheckOptions.unfinished`).
 */
async function compileDrafts(
  { db, images, links }: PreviewDeps,
  workspaceId: string,
  snapshot?: Source,
  withLinks = false,
  /** A test send's: what only holds a publish back is returned, not thrown (docs/adr/0092). */
  problemsReturned = false,
): Promise<{ draft: Draft; compile: (only?: Draft) => Promise<CompiledDraft> }> {
  const { draft, version } = await withWorkspace(db, workspaceId, async (tx) => ({
    // As a publish compiles them: a copy's Locked Elements are the Account's (docs/adr/0067).
    draft: await withAccountFields(
      tx,
      workspaceId,
      await withLockedElements(
        tx,
        workspaceId,
        await withLiveEmails(
          tx,
          workspaceId,
          // A Source never holds the Workspace's name: added here, as a publish adds it.
          snapshot
            ? await withWorkspaceName(tx, workspaceId, draftFromSource(snapshot))
            : await readDraft(tx, workspaceId),
        ),
      ),
    ),
    version: ((await latestVersion(tx, workspaceId))?.number ?? 0) + 1,
  }));
  return {
    draft,
    compile: (only = draft) =>
      compileBundle(
        only,
        version,
        withLinks
          ? publishCheckOptions({ images, links })
          : // A preview: an email still holding its Starter's instruction text shows all the same.
            { ...publishCheckOptions({ images }), unfinished: true, problemsReturned },
      ),
  };
}

/**
 * Just what one email needs: its Template, with the Workspace's Layout, Brand and details. Other
 * Templates aren't compiled, so their broken drafts don't block this preview.
 */
function narrowDraft(draft: Draft, template: DraftTemplate): Draft {
  return { ...draft, templates: [template] };
}

/**
 * Renders one Template from the current drafts through the publish path: `compileBundle` (with
 * its checks) on the part of the drafts this email reads, then `@livery/render` as the SDK runs
 * it. A draft a publish would refuse for this email can't be previewed: that fails with the same
 * code and checks the publish would return.
 */
export async function previewDraft(
  deps: PreviewDeps,
  workspaceId: string,
  request: PreviewRequest,
  snapshot?: Source,
  /** `problemsReturned`: a draft a test send would send is previewed too (`renderDraft`). */
  options: { problemsReturned?: boolean } = {},
): Promise<Preview> {
  const { senderName: _senderName, ...preview } = await renderDraft(
    deps,
    workspaceId,
    request,
    snapshot,
    options,
  );
  return preview;
}

/**
 * `previewDraft`, with the sender name the Theme sets (when it sets an address too). With
 * `problemsReturned` (a test send, docs/adr/0092) it renders a draft a publish would refuse too,
 * wherever the email can be made, and its `checks` hold those errors.
 */
export async function renderDraft(
  deps: PreviewDeps,
  workspaceId: string,
  request: PreviewRequest,
  snapshot?: Source,
  { problemsReturned = false }: { problemsReturned?: boolean } = {},
): Promise<Preview & { senderName?: string }> {
  const { draft, compile } = await compileDrafts(
    deps,
    workspaceId,
    snapshot,
    false,
    problemsReturned,
  );
  const template = draft.templates.find(({ key }) => key === request.template);
  if (!template) {
    throw new PreviewError(404, "not_found", `No Template "${request.template}"`);
  }

  let compiled: CompiledDraft;
  try {
    compiled = await compile(narrowDraft(draft, template));
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    throw new PreviewError(422, error.code, error.message, error.checks);
  }

  const loaded = loadBundle(compiled.bundle);
  try {
    const email = await renderEmail(
      loaded,
      { template: request.template, locale: request.locale, data: request.data ?? template.sample },
      { timeZone: request.timeZone },
    );
    return {
      subject: email.subject,
      html: email.html,
      text: email.text,
      inbox: inboxPreview(email.subject, email.html),
      locale: email.locale,
      ...(email.from?.name && { senderName: email.from.name }),
      checks: [
        ...compiled.checks.filter((check) => check.template === request.template),
        ...dataChecks(template, request.data),
      ],
    };
  } catch (error) {
    throw new PreviewError(422, "render_failed", `The email failed to render: ${String(error)}`);
  }
}

/**
 * A Starter as an email of this Workspace, for the gallery: compiled as a Template of its own
 * with the Workspace's Layout and Brand (every draft as it is now), then
 * rendered with its sample. Nothing is stored.
 *
 * A common email's other languages (`translations`) are compiled with it whichever `locale` is
 * rendered, so the checks see them all: a text another language has and English lacks refuses it
 * (`missing_default_locale`), as it would refuse a Workspace's publish of its copy.
 */
export async function previewStarterContent(
  deps: PreviewDeps,
  workspaceId: string,
  content: StarterContent & Pick<CommonContent, "translations">,
  {
    withLinks = false,
    locale,
  }: {
    /** Check its links too, as a publish does (a common email's Ready to send?, its publish). */
    withLinks?: boolean;
    /** The recipient's locale to render it for; absent, en-US. */
    locale?: string;
  } = {},
): Promise<{
  subject: string;
  html: string;
  text: string;
  /** The locale it was rendered in: the first of `locale`'s chain the email is written in. */
  locale: string;
  checks: VersionCheck[];
}> {
  const { draft, compile } = await compileDrafts(deps, workspaceId, undefined, withLinks);
  const slots: Record<string, Record<string, string>> = {};
  const languages = { [DEFAULT_LOCALE]: content, ...content.translations };
  for (const [language, { subject, preheader, texts }] of Object.entries(languages)) {
    for (const [slot, value] of Object.entries({ subject, preheader, ...texts })) {
      if (value) (slots[slot] ??= {})[language] = value;
    }
  }
  const template: DraftTemplate = {
    key: STARTER_PREVIEW_KEY,
    schema: content.schema,
    sample: content.sample,
    slots,
    design: content.design,
  };
  // The Starter reads the Account's fields as every email does, and shows their examples.
  const narrowed = await withWorkspace(deps.db, workspaceId, (tx) =>
    withAccountFields(tx, workspaceId, narrowDraft(draft, template)),
  );
  let compiled: CompiledDraft;
  try {
    compiled = await compile(narrowed);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    throw new PreviewError(422, error.code, error.message, error.checks);
  }
  const email = await renderEmail(loadBundle(compiled.bundle), {
    template: STARTER_PREVIEW_KEY,
    locale,
    data: narrowed.templates[0]!.sample,
  });
  return {
    subject: email.subject,
    html: email.html,
    text: email.text,
    locale: email.locale,
    checks: compiled.checks.filter((check) => check.template === STARTER_PREVIEW_KEY),
  };
}

/** The key a Starter's preview compiles under: never a real Template's, as nothing is stored. */
const STARTER_PREVIEW_KEY = "starter";

/**
 * Warnings for preview data that doesn't match the Template's stored schema, one per mismatch, as
 * push checks the sample. Data the SDK sends unchecked renders anyway, so these never block.
 */
function dataChecks(
  { key, schema }: DraftTemplate,
  data: Record<string, unknown> | undefined,
): VersionCheck[] {
  if (data === undefined || schema === undefined) return [];
  return sampleMismatches(schema, data).map((mismatch) => ({
    check: "data",
    level: "warning",
    template: key,
    message: `The data doesn't match ${key}'s schema: ${mismatch}`,
  }));
}

/**
 * Runs the publish checks on the current drafts, links included (the review's "Ready to send?").
 * With `only`, on what a publish of those parts would put live (`selectedCandidate`'s Source): a
 * draft that publish leaves behind is no part of it, so its problems aren't found, and a live
 * email the Brand going along would break is. A failing run is a result, not an error.
 */
export async function checkDrafts(
  deps: PreviewDeps,
  workspaceId: string,
  only?: PublishSelection,
): Promise<CheckRun> {
  const candidate =
    only &&
    (await withWorkspace(deps.db, workspaceId, async (tx) => {
      const published =
        (await readVersion(tx, workspaceId))?.source ?? (await startingPoint(tx, workspaceId));
      const selection = await withFirstTheme(tx, workspaceId, only);
      return selectedSource(published, await readSource(tx, workspaceId), selection);
    }));
  const { compile } = await compileDrafts(deps, workspaceId, candidate, true);
  try {
    return { passed: true, checks: (await compile()).checks };
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    const { code, message, checks } = error;
    return { passed: false, checks, error: { code, message } };
  }
}
