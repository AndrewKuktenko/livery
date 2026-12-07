import { randomBytes } from "node:crypto";
import { Parser } from "htmlparser2";
import mjml2html from "mjml";
import { compactHtml } from "./compact.ts";
import {
  BUNDLE_FORMAT,
  canSendTest,
  currentLayout,
  emailColour,
  elementOfSlot,
  elementSlotName,
  elementSlotOf,
  elementSlotProp,
  elementSlots,
  PLAIN_TEXT_SLOT,
  THEME_COLOUR_FIELDS,
  walkElements,
  type BodyDesign,
  type Bundle,
  type BundleTemplate,
  type VersionCheck,
} from "@livery/contract";
import {
  checkLayoutLiquid,
  checkSlotLiquid,
  DEFAULT_LOCALE,
  renderLayout,
  RENDER_GLOBALS,
  slotVariables,
  type LiquidProblem,
} from "@livery/render";
import { formatVariablePath, slotCanRead } from "./variables.ts";
import { checkBundle, type CheckOptions } from "./checks.ts";
import { DEFAULT_THEME } from "./defaults.ts";
import { transparentImageMessage, unbackedImages, type UnbackedImage } from "./dark-mode.ts";
import { bundleDetails } from "./details.ts";
import {
  DesignProblem,
  designProblems,
  elementScopes,
  isEmptyImage,
  mapDesignUrls,
  placeDesign,
  type DesignContext,
  clippedBoxes,
  tallBoxes,
  filledImages,
  fittedColumns,
  sizedButtons,
} from "./design.ts";
import { escapeText } from "./escape.ts";
import { htmlProblems, htmlUnsupported } from "./html.ts";
import {
  designLinks,
  linkFinding,
  placeholderLinkMessage,
  placeholderLinks,
  spamFindings,
  spamMessage,
  starterTextFinding,
  wordsOf,
  type DesignLink,
} from "./ready.ts";
import { sizedHeadings } from "./headings.ts";
import { layoutText, phoneMjml, phoneStyles, phoneWords } from "./phone.ts";
import { sizedWords } from "./text-sizes.ts";
import { styledLinks, type LinkStyle } from "./link-style.ts";
import { colouredLinks } from "./links.ts";
import { spacedParagraphs } from "./paragraphs.ts";
import { placeSections, type DraftSection } from "./sections.ts";
import { isStartingSlot, withStartingDesigns } from "./starting.ts";
import { withThemeImages } from "./theme-images.ts";
import { plainText } from "./text.ts";
import {
  resolveSlots,
  resolveSlotsWithLocale,
  slotLocales,
  slotsMissingDefaultLocale,
  withSharedSlots,
  type SlotOverrides,
} from "./locales.ts";
import { resolveValues } from "./resolve.ts";

export interface DraftTemplate {
  key: string;
  /** The Template's sample payload: publish checks render every email with it. */
  sample: Record<string, unknown>;
  /** The Template's JSON Schema. Slots reading variables it doesn't declare get a warning. */
  schema?: Record<string, unknown>;
  /** The Workspace's Slots: Slot name → locale → Liquid source. */
  slots: SlotOverrides;
  /** The Workspace's Body design, when it has one: it takes the place of `{{ slot.body }}`. */
  design?: BodyDesign;
  /**
   * The Elements another owner Locked (a common Template's, docs/adr/0067), by ID, those inside
   * them included: the Workspace can't change them, so their warnings are the owner's to see.
   */
  lockedByOthers?: ReadonlySet<string>;
  /**
   * The email is live already (in the published Version this compile builds on). A Starter's
   * instruction text still in it is then a Suggestion, not what holds a publish back
   * (docs/adr/0084): it has gone out like that, and its other changes, and the Brand's, publish.
   */
  live?: boolean;
}

/** Everything a publish compiles: the Workspace's Layout, Theme, Templates and Shared Slots. */
export interface Draft {
  layout: string;
  theme: Record<string, string>;
  templates: DraftTemplate[];
  /** The Workspace's Shared Slots: Slot name → locale → Liquid source. */
  sharedSlots?: SlotOverrides;
  /** The Workspace details Slots read as `workspace.<key>`, by key (docs/adr/0056). */
  details?: Readonly<Record<string, string>>;
  /** Saved sections by ID, which synced Elements show (docs/adr/0066). */
  sections?: Readonly<Record<string, DraftSection>>;
}

/** A bundle that passed every blocking check, and every check result (warnings included). */
export interface CompiledDraft {
  bundle: Bundle;
  checks: VersionCheck[];
}

/** A draft that can't become a bundle. Publishing stops and nothing changes. */
export class CompileError extends Error {
  override name = "CompileError";
  /**
   * The API error code: `checks_failed` when publish checks found errors, `compile_failed`, or
   * something more specific a client can act on.
   */
  readonly code: string;
  /** The check results behind the failure, errors and warnings. */
  readonly checks: VersionCheck[];

  constructor(problem: string, code = "compile_failed", checks: VersionCheck[] = []) {
    super(problem);
    this.code = code;
    this.checks = checks;
  }
}

/**
 * Compiles the Workspace's emails: the Theme over Livery's defaults (`resolveValues`), and each
 * Template's Slots per locale (`resolveSlots`) with the Shared Slots it reads, then runs the
 * publish checks on the candidate bundle.
 *
 * Throws `CompileError` if the draft can't compile or any check finds an error, so a caller
 * that only stores what this returns can never publish a broken email.
 */
export async function compileBundle(
  given: Draft,
  version: number,
  options: CheckOptions = {},
): Promise<CompiledDraft> {
  // Synced sections first: from here on, their Elements are the design's own (docs/adr/0066).
  // Then what is bound to the Brand's logo is the Theme's, before any check reads it.
  // A default Layout of an earlier Livery is today's (docs/adr/0081).
  const current = { ...given, layout: currentLayout(given.layout) };
  const sectioned = placeSections(withStartingDesigns(current));
  const designed = checkDesigns(withThemeImages(sectioned.draft));
  const liquid = checkLiquid(designed.draft);
  if (liquid.layout) throw liquid.failure([]);
  const draft = liquid.draft;
  const layoutSlots = slotsTheLayoutReads(draft.layout);
  /** Problems compiling Templates, and what each Template's compile found. */
  const compileChecks: VersionCheck[] = [];
  const failureCodes = new Set<string>();
  /** Template key → the Element Slots its design shows. */
  const designSlots = new Map<string, Set<string>>();
  /** Template key → the Shared Slots its email reads in place of its own. */
  const sharedUse = new Map<string, Set<string>>();
  /** Images designs show with nothing behind them. */
  const unbacked: { image: UnbackedImage; at: VersionCheck }[] = [];
  /** Links designs show, by Template, Element and URL: each reported once. */
  const links = new Map<string, { link: DesignLink; at: Omit<VersionCheck, "level"> }>();
  /** What spam filters look for in a block's text, by Template, Element, locale and finding. */
  const spam = new Map<string, VersionCheck>();
  /** Links still going to a placeholder address, by Template, Element and URL. */
  const placeholders = new Map<string, VersionCheck>();
  /** A Starter's instruction text nobody replaced, by Template, locale and where it is. */
  const untouched = new Map<string, VersionCheck>();

  const theme = resolveValues([
    { source: "default", values: DEFAULT_THEME },
    { source: "workspace", values: draft.theme },
  ]);
  // A colour MJML can't read (stored before they were checked on the way in) would fail every
  // email: the default instead.
  for (const field of THEME_COLOUR_FIELDS) {
    theme[field] = emailColour(theme[field] ?? "") ?? DEFAULT_THEME[field];
  }
  const sharedSlots = draft.sharedSlots ?? {};
  // A Shared Slot with no en-US value can't stand in for anyone's: reported, used by none.
  const sharedMissing = new Set(slotsMissingDefaultLocale(sharedSlots));
  const sharedChecks: VersionCheck[] = [...sharedMissing].map((slot) => {
    failureCodes.add("missing_default_locale");
    return {
      check: "slots",
      level: "error",
      message: `Shared Slot "${slot}" has no ${DEFAULT_LOCALE} value. Every Slot needs one: it is where every locale falls back to.`,
    };
  });
  const sharedNames = layoutSlots.filter((slot) => !sharedMissing.has(slot));
  const workspace = draft.details ?? {};
  const templates: Record<string, BundleTemplate> = {};
  for (const { key, slots: ownSlots, design, live } of draft.templates) {
    const starterLevel = live ? "warning" : "error";
    const merged = withSharedSlots(ownSlots, sharedSlots, sharedNames);
    const { slots } = merged;
    if (merged.shared.length > 0) sharedUse.set(key, new Set(merged.shared));
    if (design) {
      designSlots.set(key, new Set(safeElementSlots(design)));
      // The default Layout's card is the Brand's card colour behind the body (ADR 0090).
      const card = draft.layout.includes("{{ theme.cardColor }}") ? theme.cardColor : undefined;
      for (const image of unbackedImages(design, theme, card)) {
        unbacked.push({
          image,
          at: {
            check: "transparent_image",
            level: "warning",
            template: key,
            element: image.element,
            message: `${key}: ${transparentImageMessage(image)}`,
          },
        });
      }
      for (const locale of slotLocales(slots)) {
        const texts = resolveSlots(slots, locale);
        for (const link of designLinks(design, texts)) {
          const identity = JSON.stringify([key, link.element, link.url]);
          if (links.has(identity)) continue;
          const at = { check: "links", template: key, element: link.element } as const;
          links.set(identity, { link, at: { ...at, message: key } });
        }
        for (const link of placeholderLinks(design, texts)) {
          const identity = JSON.stringify([key, link.element, link.url, link.text]);
          if (placeholders.has(identity)) continue;
          placeholders.set(identity, {
            check: "links",
            level: "warning",
            template: key,
            element: link.element,
            message: `${key}: ${placeholderLinkMessage(link.url, link.text)}`,
          });
        }
        for (const line of ["subject", "preheader"] as const) {
          const said = starterTextFinding(line, texts[line] ?? "");
          if (said === undefined) continue;
          untouched.set(JSON.stringify([key, locale, line]), {
            check: "starter_text",
            level: starterLevel,
            template: key,
            locale,
            message: `${key} (${locale}): ${said}`,
          });
        }
        walkElements(design.elements, (element) => {
          const slot = elementSlotOf(element);
          if (slot && elementSlotProp(slot) === "text") {
            const said = starterTextFinding("text", texts[slot] ?? "");
            if (said !== undefined) {
              untouched.set(JSON.stringify([key, locale, element.id]), {
                check: "starter_text",
                level: starterLevel,
                template: key,
                locale,
                element: element.id,
                message: `${key} (${locale}): ${said}`,
              });
            }
          }
          if (!slot || elementSlotProp(slot) === "alt") return;
          const found = spamFindings(wordsOf(texts[slot] ?? ""));
          if (found.length === 0) return;
          const said = `${key} (${locale}): ${spamMessage("block", found)}`;
          const identity = JSON.stringify([key, element.id, locale, said]);
          if (spam.has(identity)) return;
          spam.set(identity, {
            check: "spam_words",
            level: "warning",
            template: key,
            locale,
            element: element.id,
            message: said,
          });
        });
      }
    }
    try {
      const layout = { source: draft.layout, slots: layoutSlots, workspace };
      const { email, imagesWithoutAlt, problems } = await compileTemplate(
        layout,
        theme,
        key,
        slots,
        design,
        { shared: merged.shared },
      );
      templates[key] = email;
      for (const problem of problems) compileChecks.push({ ...problem, template: key });
      for (const src of imagesWithoutAlt) {
        compileChecks.push({
          check: "alt_text",
          level: "warning",
          template: key,
          message: `${key}: a Layout image has no description (${src}): write what it shows, for people who can't see images`,
        });
      }
    } catch (error) {
      // Leave this Template out of the bundle and carry on, so one run reports every problem.
      if (!(error instanceof CompileError)) throw error;
      failureCodes.add(error.code);
      compileChecks.push(...error.checks);
    }
  }

  const bundle: Bundle = {
    format: BUNDLE_FORMAT,
    version,
    default: { theme, templates },
    workspace: bundleDetails(draft.details, templates),
  };
  const samples = new Map(draft.templates.map(({ key, sample }) => [key, sample]));
  // A warning about a block someone else Locked is theirs: this Workspace can't act on it.
  const lockedOf = new Map(given.templates.map(({ key, lockedByOthers }) => [key, lockedByOthers]));
  const actionable = (check: VersionCheck) =>
    check.level !== "warning" ||
    check.template === undefined ||
    check.element === undefined ||
    !lockedOf.get(check.template)?.has(check.element);
  const checks = [
    ...sectioned.checks,
    ...designed.checks,
    ...liquid.html,
    ...compileChecks,
    ...sharedChecks,
    ...checkSlotUse(draft, layoutSlots, designSlots),
    ...checkSharedSlotUse(draft, layoutSlots, sharedUse),
    ...(await checkBundle(bundle, samples, options)),
    ...(await checkTransparentImages(unbacked, options)),
    ...(await checkLinks(links.values(), options)),
    ...spam.values(),
    ...placeholders.values(),
    ...(options.unfinished ? [] : untouched.values()),
  ].filter(actionable);
  if (liquid.checks.length > 0) throw liquid.failure(checks);
  const errors = checks.filter((check) => check.level === "error");
  if (errors.length > 0) {
    const code = FAILURE_CODES.find((candidate) => failureCodes.has(candidate)) ?? "checks_failed";
    // A test send goes out with what only a publish minds, and says what that is.
    if (options.problemsReturned && canSendTest(code, checks)) return { bundle, checks };
    throw new CompileError(errors.map((check) => check.message).join("\n"), code, checks);
  }
  return { bundle, checks };
}

/**
 * The `transparent_image` warnings: of the images designs show with nothing behind them, those
 * `transparentImage` says have see-through parts. Each URL is read once.
 */
async function checkTransparentImages(
  unbacked: Iterable<{ image: UnbackedImage; at: VersionCheck }>,
  { transparentImage }: CheckOptions,
): Promise<VersionCheck[]> {
  if (!transparentImage) return [];
  const found = [...unbacked];
  const urls = [...new Set(found.map(({ image }) => image.url))];
  const transparent = new Map(
    await Promise.all(urls.map(async (url) => [url, await transparentImage(url)] as const)),
  );
  return found.filter(({ image }) => transparent.get(image.url)).map(({ at }) => at);
}

/**
 * The `links` checks: each link designs show, fetched once through `checkLink` (left out, none
 * is): an error for a page that isn't there, a warning for a site that fails or can't be reached.
 */
async function checkLinks(
  found: Iterable<{ link: DesignLink; at: Omit<VersionCheck, "level"> }>,
  { checkLink }: CheckOptions,
): Promise<VersionCheck[]> {
  if (!checkLink) return [];
  const all = [...found];
  const urls = [...new Set(all.map(({ link }) => link.url))];
  const outcomes = new Map(
    await Promise.all(urls.map(async (url) => [url, await checkLink(url)] as const)),
  );
  return all.flatMap(({ link, at }) => {
    const finding = linkFinding(link.url, outcomes.get(link.url) ?? { kind: "ok" }, link.text);
    return finding
      ? [{ ...at, level: finding.level, message: `${at.message}: ${finding.message}` }]
      : [];
  });
}

/**
 * The code a failed publish reports when several kinds of problem are found at once: the first
 * of these that any problem has, else `checks_failed`.
 */
const FAILURE_CODES = ["missing_default_locale", "compile_failed"] as const;

/**
 * Checks each Template's Body design (designProblems). A design with a problem is left out of
 * the returned draft, so nothing compiles it while the rest of the draft is checked; the errors
 * still block the publish.
 */
function checkDesigns(draft: Draft): { checks: VersionCheck[]; draft: Draft } {
  const checks: VersionCheck[] = [];
  return {
    checks,
    draft: {
      ...draft,
      templates: draft.templates.map(({ design, ...template }) => {
        if (!design) return template;
        const findings = designProblems(design, template.schema);
        for (const finding of findings) {
          checks.push({
            check: finding.check,
            level: "error",
            template: template.key,
            ...(finding.unsafe && { unsafe: true }),
            message: `${template.key}'s Body design: ${finding.message}`,
          });
        }
        return findings.some((finding) => finding.check === "design")
          ? template
          : { ...template, design };
      }),
    },
  };
}

/**
 * Warnings for Slots nobody sees or that read what the Template never sends: a Slot the Layout
 * doesn't place (other than `subject`), and each Slot value that reads a variable the
 * Template's schema doesn't declare. The latter is an error for an Element Slot the email shows
 * (ADR 0042): a designed Element can't publish reading what the Template never sends.
 */
function checkSlotUse(
  draft: Draft,
  layoutSlots: readonly string[],
  designSlots: ReadonlyMap<string, ReadonlySet<string>>,
): VersionCheck[] {
  const placed = new Set(["subject", PLAIN_TEXT_SLOT, ...layoutSlots]);
  const checks: VersionCheck[] = [];
  for (const { key, schema, slots, design } of draft.templates) {
    const scopesById = schema && design ? elementScopes(design, schema) : undefined;
    for (const [slot, locales] of Object.entries(slots)) {
      // A starting design's text is the body Slot's (or the Brand's), checked as that Slot.
      if (isStartingSlot(slot)) continue;
      const shown = placed.has(slot) || (designSlots.get(key)?.has(slot) ?? false);
      if (!shown) {
        checks.push({
          check: "slots",
          level: "warning",
          template: key,
          message: `Slot "${slot}" of ${key} isn't placed by the Layout, so no email shows it`,
        });
      }
      if (!schema) continue;
      // Inside a repeat, an Element Slot reads the item too (design.ts `elementScopes`).
      const element = elementOfSlot(slot);
      const scope = (element && scopesById?.get(element)) || schema;
      for (const [locale, source] of Object.entries(locales)) {
        const undeclared = slotVariables(source)
          .filter((path) => path.length > 0 && !RENDER_GLOBALS.has(String(path[0])))
          .filter((path) => !slotCanRead(scope, path))
          .map(formatVariablePath);
        if (undeclared.length === 0) continue;
        const variables = [...new Set(undeclared)].join(", ");
        checks.push({
          check: "variables",
          level: designSlots.get(key)?.has(slot) ? "error" : "warning",
          template: key,
          locale,
          message: `Slot "${slot}" (${locale}) of ${key} uses ${variables}, which its schema doesn't declare`,
        });
      }
    }
  }
  return checks;
}

/**
 * What a Shared Slot can't do as written: a warning for one the Layout doesn't place, and an
 * error for each variable it reads that a Template reading it doesn't declare (docs/adr/0044).
 * A Shared Slot is written once for every Template, so it may read only what each of them
 * sends; a Template whose own Slot of that name wins doesn't read it.
 */
function checkSharedSlotUse(
  draft: Draft,
  layoutSlots: readonly string[],
  sharedUse: ReadonlyMap<string, ReadonlySet<string>>,
): VersionCheck[] {
  const checks: VersionCheck[] = [];
  for (const [slot, locales] of Object.entries(draft.sharedSlots ?? {})) {
    if (!layoutSlots.includes(slot)) {
      checks.push({
        check: "slots",
        level: "warning",
        message: `Shared Slot "${slot}" isn't placed by the Layout, so no email shows it`,
      });
      continue;
    }
    for (const { key, schema } of draft.templates) {
      if (!schema || !sharedUse.get(key)?.has(slot)) continue;
      for (const [locale, source] of Object.entries(locales)) {
        const undeclared = slotVariables(source)
          .filter((path) => path.length > 0 && !RENDER_GLOBALS.has(String(path[0])))
          .filter((path) => !slotCanRead(schema, path))
          .map(formatVariablePath);
        if (undeclared.length === 0) continue;
        const variables = [...new Set(undeclared)].join(", ");
        checks.push({
          check: "variables",
          level: "error",
          template: key,
          locale,
          message: `Shared Slot "${slot}" (${locale}) uses ${variables}, which ${key}'s schema doesn't declare. A Shared Slot may only use variables every Template that reads it declares.`,
        });
      }
    }
  }
  return checks;
}

/** Stands in for a refused Slot value while the rest of a failing draft is checked. */
const REFUSED = "refused";

/** Stands in for a refused URL in a design: absolute https, so only the Liquid check reports it. */
const REFUSED_URL = "https://refused.invalid/";

/** What the allowlist found, and the draft to go on checking without the refused Liquid. */
interface LiquidCheck {
  /** One per problem, naming the Slot (or the Layout), the locale and the Template. */
  checks: VersionCheck[];
  /**
   * An `html` Element's HTML that could run something (htmlProblems, errors), and what in it
   * email clients drop (htmlUnsupported, `html_support` warnings): one per problem.
   */
  html: VersionCheck[];
  /** The Layout failed: nothing can compile. */
  layout: boolean;
  /** The draft with every refused Slot value replaced by `REFUSED`, so it is never rendered. */
  draft: Draft;
  /** The publish failure for these problems, plus `others` found after them. */
  failure(others: VersionCheck[]): CompileError;
}

/**
 * Checks the Layout and every Slot value, in every locale, against the allowlist. Refused Slot
 * values are replaced by plain text in the returned draft, so the rest of the draft can still be
 * compiled and checked in the same run without ever rendering Liquid the allowlist refused.
 */
function checkLiquid(draft: Draft): LiquidCheck {
  const checks: VersionCheck[] = [];
  const html: VersionCheck[] = [];
  let syntaxOnly = true;
  const record = (problem: LiquidProblem, check: Omit<VersionCheck, "check" | "level">) => {
    if (!problem.syntax) syntaxOnly = false;
    checks.push({ check: "liquid", level: "error", ...check });
  };
  for (const problem of checkLayoutLiquid(draft.layout)) {
    record(problem, { message: `Layout: ${problem.message}` });
  }
  const layout = checks.length > 0;

  /** A Template's Slots with the refused values emptied. */
  const allowedSlots = (key: string, slots: SlotOverrides): SlotOverrides =>
    Object.fromEntries(
      Object.entries(slots).map(([slot, locales]) => [
        slot,
        Object.fromEntries(
          Object.entries(locales).map(([locale, source]) => {
            const problems = checkSlotLiquid(source);
            for (const problem of problems) {
              record(problem, {
                template: key,
                locale,
                message: `Slot "${slot}" (${locale}) of ${key}: ${problem.message}`,
              });
            }
            // An html Element's HTML is sent as written, so it may run nothing (ADR 0049).
            const running = elementSlotProp(slot) === "html" ? htmlProblems(source) : [];
            for (const problem of running) {
              html.push({
                check: "design",
                level: "error",
                template: key,
                locale,
                element: elementOfSlot(slot),
                message: `${key}: Element "${elementOfSlot(slot)}"'s HTML (${locale}): ${problem}`,
              });
            }
            // What it holds that some inboxes drop: it still sends (spec #50).
            const dropped =
              elementSlotProp(slot) === "html" && running.length === 0
                ? htmlUnsupported(source)
                : [];
            for (const problem of dropped) {
              html.push({
                check: "html_support",
                level: "warning",
                template: key,
                locale,
                element: elementOfSlot(slot),
                message: `${key}: Element "${elementOfSlot(slot)}"'s HTML (${locale}): ${problem}`,
              });
            }
            return [locale, problems.length > 0 || running.length > 0 ? REFUSED : source];
          }),
        ),
      ]),
    );

  /** The Shared Slots with the refused values emptied. */
  const allowedShared = (slots: SlotOverrides | undefined): SlotOverrides =>
    Object.fromEntries(
      Object.entries(slots ?? {}).map(([slot, locales]) => [
        slot,
        Object.fromEntries(
          Object.entries(locales).map(([locale, source]) => {
            const problems = checkSlotLiquid(source);
            for (const problem of problems) {
              record(problem, {
                locale,
                message: `Shared Slot "${slot}" (${locale}): ${problem.message}`,
              });
            }
            return [locale, problems.length > 0 ? REFUSED : source];
          }),
        ),
      ]),
    );

  /** A design with each refused URL replaced, so it is never rendered. */
  const allowedDesign = (key: string, design: BodyDesign) =>
    mapDesignUrls(design, ({ element, kind, source }) => {
      const problems = checkSlotLiquid(source);
      for (const problem of problems) {
        record(problem, {
          template: key,
          message: `Element "${element}" ${kind} of ${key}: ${problem.message}`,
        });
      }
      return problems.length > 0 ? REFUSED_URL : source;
    });
  const checked: Draft = {
    ...draft,
    sharedSlots: allowedShared(draft.sharedSlots),
    templates: draft.templates.map(({ design, ...template }) => ({
      ...template,
      slots: allowedSlots(template.key, template.slots),
      ...(design && { design: allowedDesign(template.key, design) }),
    })),
  };
  return {
    checks,
    html,
    layout,
    draft: checked,
    failure(others) {
      const all = [...checks, ...others];
      return new CompileError(
        all
          .filter((check) => check.level === "error")
          .map((check) => check.message)
          .join("\n"),
        syntaxOnly ? "liquid_syntax" : "liquid_not_allowed",
        all,
      );
    },
  };
}

/** One Template's emails, and the Layout images MJML gave an empty alt because none was set. */
interface CompiledTemplate {
  email: BundleTemplate;
  imagesWithoutAlt: string[];
  /** What the email is missing, or carries that nothing shows. */
  problems: Omit<VersionCheck, "template">[];
}

/** Slots no Layout places as the email's body: the subject line and the inbox preview text. */
const NOT_BODY: ReadonlySet<string> = new Set(["subject", "preheader"]);

/** The Slot names the Layout reads (`{{ slot.body }}`), in the order it first reads them. */
function slotsTheLayoutReads(layout: string): string[] {
  const names = slotVariables(layout)
    .filter((path) => path[0] === "slot" && typeof path[1] === "string")
    .map((path) => path[1] as string);
  return [...new Set(names)];
}

/** The Layout as one Template's compile reads it. */
interface LayoutInput {
  source: string;
  /** The Slots it places (`slotsTheLayoutReads`). */
  slots: readonly string[];
  /** What it reads as `workspace.*`: the Workspace details. */
  workspace: Readonly<Record<string, string>>;
}

/**
 * One Template → an email per locale. Every locale resolves the same Slot names, because every
 * Slot must have an en-US value, so the Layout and MJML are compiled once and only the Slot
 * sources differ.
 */
async function compileTemplate(
  layout: LayoutInput,
  theme: Record<string, string>,
  key: string,
  slots: SlotOverrides,
  design: BodyDesign | undefined,
  /** The Slots among `slots` that are Shared Slots, not the Template's own. */
  { shared }: { shared: readonly string[] },
): Promise<CompiledTemplate> {
  const missing = slotsMissingDefaultLocale(slots);
  if (missing.length > 0) {
    // Each with the locales that have it: where to write the en-US, or what to remove. The
    // editor names them as languages (check-list.tsx).
    const listed = missing.map(
      (slot) => `"${slot}" (written in ${Object.keys(slots[slot]!).toSorted().join(", ")})`,
    );
    const problem = `Template "${key}" has no ${DEFAULT_LOCALE} value for Slot ${listed.join(", ")}. Every Slot needs one: it is where every locale falls back to.`;
    throw new CompileError(problem, "missing_default_locale", [
      { check: "slots", level: "error", template: key, message: problem },
    ]);
  }

  const defaults = resolveSlots(slots, DEFAULT_LOCALE);
  const shell = await compileShell(
    layout,
    theme,
    key,
    Object.keys(defaults).filter((name) => !design || name !== "body"),
    design,
  );
  /** The text Elements with a paragraph spacing of their own, by Element Slot (ADR 0089). */
  const spacings = new Map<string, number>();
  /** The text Elements with a size or line height of their own, whose headings scale from it. */
  const sized = new Set<string>();
  /** Each text Element's link style (docs/adr/0095), by Element Slot. */
  const linkStyles = new Map<string, LinkStyle>();
  /** Each text Element's size and its size on phones, if it chose one (docs/adr/0104). */
  const textSizes = new Map<string, { size: number; own?: number }>();
  if (design) {
    walkElements(design.elements, (element) => {
      if (element.type !== "text") return;
      const slot = elementSlotName(element.id, "text");
      textSizes.set(slot, {
        size: element.style?.fontSize ?? shell.textSize,
        ...(element.style?.phoneFontSize !== undefined && { own: element.style.phoneFontSize }),
      });
      linkStyles.set(slot, {
        colour: theme.linkColor || undefined,
        underline: element.style?.linkUnderline ?? theme.linkUnderline !== "off",
      });
      const spacing = element.style?.paragraphSpacing;
      if (spacing !== undefined) spacings.set(slot, spacing);
      if (element.style?.fontSize !== undefined || element.style?.lineHeight !== undefined) {
        sized.add(slot);
      }
    });
  }
  const locales: BundleTemplate["locales"] = {};
  for (const locale of slotLocales(slots)) {
    const resolved = resolveSlots(slots, locale);
    // MJML writes `lang="und"` (on `<html>` and the email's wrapper) unless the Layout names a
    // language: name the email's own.
    let html = shell.html.replaceAll(/\blang="und"/g, () => `lang="${locale}"`);
    for (const [name, token] of shell.tokens) {
      // The subject is plain text, so where the Layout prints it (the title) it is escaped, and
      // so is an image's alt text, which goes in an attribute.
      const plain = name === "subject" || isAltSlot(name);
      const written = plain ? escapeText(resolved[name] ?? "") : (resolved[name] ?? "");
      const spacing = spacings.get(name);
      // A link whose words were given a colour is that colour, its underline with it.
      const linkStyle = linkStyles.get(name);
      const coloured = plain ? written : colouredLinks(written);
      const linked = linkStyle ? styledLinks(coloured, linkStyle) : coloured;
      // A Text's words with a size of their own get the room their size needs (docs/adr/0101).
      const worded = linkStyle ? sizedWords(linked) : linked;
      const headed = sized.has(name) ? sizedHeadings(worded) : worded;
      // Its big words and headings shrink on phones (docs/adr/0104).
      const sizes = textSizes.get(name);
      const phoned = sizes ? phoneWords(headed, sizes, design?.phones === "keep") : headed;
      const source = spacing === undefined ? phoned : spacedParagraphs(phoned, spacing);
      html = html.replaceAll(token, () => source);
    }
    for (const [token, liquid] of shell.literals) html = html.replaceAll(token, () => liquid);
    html = phoneStyles(html);
    // A written plainText Slot is the text part; else it's generated from the HTML. Another
    // language takes one written in it (or in the language it falls back to, `fr` for `fr-CA`),
    // never the one written in English: its readers would get English beside their own HTML
    // (docs/adr/0119).
    const written = resolveSlotsWithLocale(slots, locale)[PLAIN_TEXT_SLOT];
    const own =
      written?.value.trim() && (locale === DEFAULT_LOCALE || written.locale !== DEFAULT_LOCALE)
        ? written.value
        : undefined;
    const text = own ?? plainText(html);
    locales[locale] = { subject: resolved["subject"] ?? "", html, text };
  }
  return {
    email: { locales },
    imagesWithoutAlt: shell.imagesWithoutAlt,
    problems: [
      ...missingSlots(key, design ? [] : layout.slots, defaults, shared),
      ...unwrittenSlots(key, layout.slots, defaults, design ? null : shared),
      ...(design ? designSlotProblems(key, design, slots) : []),
    ],
  };
}

/**
 * Whether HTML has an `<a>` with no `href` at all. One with an empty or relative `href` fails
 * the URL check on the rendered email instead.
 */
function hasLinkWithoutUrl(html: string): boolean {
  let found = false;
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === "a" && attributes.href === undefined) found = true;
    },
  });
  parser.end(html);
  return found;
}

/** Whether an Element Slot is an image's alt text. */
function isAltSlot(name: string): boolean {
  return elementSlotProp(name) === "alt";
}

/** A design's Element Slots, or none when the design is too broken to read (designProblems). */
function safeElementSlots(design: BodyDesign): string[] {
  try {
    return elementSlots(design);
  } catch {
    return [];
  }
}

/**
 * What a design is missing in its Element Slots: an image with no alt text in a locale (an
 * error: screen readers and blocked images show nothing), an Image block nobody has put a
 * picture in, and a design with no Elements.
 */
function designSlotProblems(
  key: string,
  design: BodyDesign,
  slots: SlotOverrides,
): Omit<VersionCheck, "template">[] {
  const problems: Omit<VersionCheck, "template">[] = [];
  if (design.elements.length === 0) {
    problems.push({
      check: "slots",
      level: "error",
      message: `${key} has no ${DEFAULT_LOCALE} body: its Body design has no Elements`,
    });
  }
  const images: string[] = [];
  const written: string[] = [];
  walkElements(design.elements, (element) => {
    const slot = elementSlotOf(element);
    if (element.type === "image" && isEmptyImage(element.src)) {
      // One problem, in the designer's words: its missing description would only be a second.
      problems.push({
        check: "urls",
        level: "error",
        element: element.id,
        message: `${key}: an Image block (Element "${element.id}") is empty: add an image or delete it`,
      });
    } else if (element.type === "image") images.push(element.id);
    else if (slot) written.push(slot);
  });
  for (const locale of slotLocales(slots)) {
    const resolved = resolveSlots(slots, locale);
    for (const slot of written) {
      if (!hasLinkWithoutUrl(resolved[slot] ?? "")) continue;
      problems.push({
        check: "urls",
        level: "error",
        locale,
        element: elementOfSlot(slot),
        message: `${key} (${locale}): a link in Element "${elementOfSlot(slot)}" goes nowhere: give it an address`,
      });
    }
    for (const id of images) {
      const slot = elementSlotName(id, "alt");
      if ((resolved[slot] ?? "").trim() !== "") continue;
      problems.push({
        check: "alt_text",
        level: "error",
        locale,
        element: id,
        // Named for both readers: the designer's field, and the Slot an API client writes.
        message: `${key} (${locale}): an image (Element "${id}") has no description: write what it shows in the designer, or its "${slot}" Slot`,
      });
    }
  }
  return problems;
}

/**
 * An email with no subject line or no body would still send, blank. Errors, so a Template
 * nobody has written yet can't publish (strict mode in the SDK can't catch it at send).
 */
function missingSlots(
  key: string,
  layoutSlots: readonly string[],
  defaults: Readonly<Record<string, string>>,
  shared: readonly string[],
): Omit<VersionCheck, "template">[] {
  const written = (name: string) => (defaults[name] ?? "").trim() !== "";
  const problems: Omit<VersionCheck, "template">[] = [];
  const missing = (text: string) =>
    problems.push({ check: "slots", level: "error", message: text });
  if (!written("subject"))
    missing(`${key} has no ${DEFAULT_LOCALE} subject: write its "subject" Slot`);
  // A Shared Slot is the frame's (a footer line), so it never counts as the Template's body.
  const body = bodySlots(layoutSlots, shared);
  if (body.length > 0 && !body.some(written)) {
    const names = body.map((name) => `"${name}"`);
    missing(
      `${key} has no ${DEFAULT_LOCALE} body: write ${names.length === 1 ? `its ${names[0]} Slot` : `one of its Slots ${names.join(", ")}`}`,
    );
  }
  return problems;
}

/** The Slots the Layout places as the body: all it reads but the subject, preheader and Shared Slots. */
function bodySlots(layoutSlots: readonly string[], shared: readonly string[]): string[] {
  return layoutSlots.filter((name) => !NOT_BODY.has(name) && !shared.includes(name));
}

/**
 * A warning for each Slot the Layout reads that neither the Template nor the Shared Slots have,
 * since it prints nothing: a new Template that never wrote the footer every other one has. Not
 * for `subject` (an error of its own), the optional `preheader`, a body the blank-body error
 * already names, or `body` under a Body design (`shared` is null then; else the Shared Slots the
 * email reads). Not an error: Layouts that read a Slot some Templates leave out on purpose
 * published before.
 */
function unwrittenSlots(
  key: string,
  layoutSlots: readonly string[],
  defaults: Readonly<Record<string, string>>,
  shared: readonly string[] | null,
): Omit<VersionCheck, "template">[] {
  const written = (name: string) => (defaults[name] ?? "").trim() !== "";
  const body = shared === null ? ["body"] : bodySlots(layoutSlots, shared);
  const blankBody = shared === null || !body.some(written) ? body : [];
  const optional = new Set([...NOT_BODY, ...blankBody]);
  return layoutSlots
    .filter((name) => !optional.has(name) && !Object.hasOwn(defaults, name))
    .map((name) => ({
      check: "slots",
      level: "warning",
      message: `${key}: the Layout reads Slot "${name}", but neither ${key} nor the Shared Slots have it, so it prints nothing`,
    }));
}

/**
 * Layout (MJML + publish-time Liquid) → HTML with an opaque token where each body Slot goes.
 *
 * MJML must never see Slot Liquid: its minifiers can mangle or reject template syntax. So each
 * Slot is swapped for an opaque alphanumeric token, the Layout is rendered and compiled, and
 * the caller swaps each token back for the Slot's source. A token that MJML dropped or
 * duplicated fails the publish. Every token ends in `end`, so none is the start of another
 * (`…slot1end` isn't in `…slot10end`), and swapping one back never touches the rest.
 */
async function compileShell(
  layout: LayoutInput,
  theme: Record<string, string>,
  key: string,
  slotNames: readonly string[],
  design: BodyDesign | undefined,
): Promise<{
  html: string;
  tokens: Map<string, string>;
  literals: Map<string, string>;
  imagesWithoutAlt: string[];
  /** The Layout's text size for `<mj-text>`, which a Text without one of its own has. */
  textSize: number;
}> {
  const nonce = randomBytes(6).toString("hex");
  const tokens = new Map<string, string>();
  /** Token → the design's Liquid it stands for, the same in every locale. */
  const literals = new Map<string, string>();
  /** Literals MJML prints more than once (a background image: in CSS, an attribute and VML). */
  const repeated = new Set<string>();
  const slotToken = (name: string) => {
    let token = tokens.get(name);
    if (token === undefined) {
      token = `livery${nonce}slot${tokens.size}end`;
      tokens.set(name, token);
    }
    return token;
  };
  // A Slot the Layout reads but this Template doesn't have prints nothing.
  const slot: Record<string, string> = Object.fromEntries(layout.slots.map((name) => [name, ""]));
  for (const name of slotNames) slot[name] = slotToken(name);
  // A design takes the place of the body: the Layout prints this marker where it goes.
  const marker = `livery${nonce}design`;
  if (design) slot["body"] = marker;

  let mjml: string;
  try {
    mjml = await renderLayout(layout.source, { theme, workspace: { ...layout.workspace }, slot });
  } catch (error) {
    const problem = `Layout Liquid failed for ${key}: ${message(error)}`;
    throw new CompileError(problem, "compile_failed", [
      { check: "liquid", level: "error", template: key, message: problem },
    ]);
  }

  if (design) {
    const context: DesignContext = {
      theme,
      slot: slotToken,
      literal(liquid, options) {
        const token = `livery${nonce}liquid${literals.size}end`;
        literals.set(token, liquid);
        if (options?.repeats) repeated.add(token);
        return token;
      },
    };
    try {
      // On phones, big text and wide side padding shrink (docs/adr/0104), unless the design
      // keeps them (docs/adr/0109).
      mjml = phoneMjml(placeDesign(mjml, marker, design, context), design.phones === "keep");
    } catch (error) {
      if (!(error instanceof DesignProblem)) throw error;
      const problem = `${key}'s Body design: ${error.message}`;
      throw new CompileError(problem, "checks_failed", [
        { check: "design", level: "error", template: key, message: problem },
      ]);
    }
  }

  let html: string;
  try {
    ({ html } = await mjml2html(mjml, { validationLevel: "strict" }));
    html = compactHtml(clippedBoxes(tallBoxes(sizedButtons(filledImages(fittedColumns(html))))));
  } catch (error) {
    const problem = `MJML failed for ${key}: ${mjmlMessage(error)}`;
    throw new CompileError(problem, "checks_failed", [
      { check: "mjml", level: "error", template: key, message: problem },
    ]);
  }

  // MJML prints the title twice: in `<title>` and as the email's `aria-label`.
  const titles = [...mjml.matchAll(/<mj-title>([\s\S]*?)<\/mj-title>/g)].map((match) => match[1]!);
  for (const token of [...tokens.values(), ...literals.keys()]) {
    const expected =
      count(mjml, token) + titles.reduce((sum, title) => sum + count(title, token), 0);
    const found = count(html, token);
    if (repeated.has(token) ? found < expected || found === 0 : found !== expected) {
      const problem = `MJML altered a Slot placeholder in ${key}`;
      throw new CompileError(problem, "compile_failed", [
        { check: "mjml", level: "error", template: key, message: problem },
      ]);
    }
  }
  return {
    html: inertLiquid(html),
    tokens,
    literals,
    imagesWithoutAlt: mjmlImagesWithoutAlt(mjml),
    textSize: layoutText(mjml).size,
  };
}

/**
 * `<mj-image>`s with no `alt` attribute. MJML writes `alt=""` for them, which the HTML check
 * reads as a deliberately decorative image, so the Layout's are found before MJML runs.
 */
function mjmlImagesWithoutAlt(mjml: string): string[] {
  const found: string[] = [];
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === "mj-image" && attributes.alt === undefined)
        found.push(attributes.src ?? "no src");
    },
  });
  parser.end(mjml);
  return found;
}

/**
 * The shell is text by now: the Layout's Liquid has run, and Theme values are data. The SDK
 * parses the whole email as Liquid at send time, though, so a `{{` or `{%` in a Theme value (or
 * printed by the Layout) would run there, past the allowlist. Each `{` that opens one is
 * replaced with Liquid that prints a `{`, so recipients see exactly the shell's text.
 */
function inertLiquid(shell: string): string {
  return shell.replaceAll(/\{(?=[{%])/g, "{{ '{' }}");
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * MJML's error, without the file path it names: its validation messages read "Line 16 of
 * /path/to/the/api's/cwd (mj-section) — ...", and that path is the server's, not the Layout's.
 * So each validation error is rebuilt from its line, tag and message.
 */
function mjmlMessage(error: unknown): string {
  const errors = error instanceof Error && "errors" in error ? error.errors : undefined;
  if (!Array.isArray(errors) || errors.length === 0) return message(error);
  return (errors as { line?: unknown; tagName?: unknown; message?: unknown }[])
    .map(({ line, tagName, message: text }) => {
      return `Line ${String(line)} (${String(tagName)}) — ${String(text)}`;
    })
    .join("; ");
}
