import type { Drafts, PublishSelection, SavedSection, ThemeField } from "@livery/contract";
import { detailLabel, WORKSPACE_DETAILS } from "../workspace-details.ts";
import { changedPaths, countChanges, isLookAndFeel } from "./change-paths.ts";
import { THEME_WORDS } from "./theme-labels.ts";

// The parts that publish on their own and how many changes each has waiting. Apart from
// `email-publish.tsx`, which holds the Publish button and its dialogs, so the header's change
// count loads without them.

/**
 * One thing that publishes on its own (docs/adr/0053): an email (its Template), or the Brand.
 * `selection` is the Selected publish it is, `owns` says which draft paths are its, and `name`
 * is what the buttons and dialogs call it.
 */
export interface PublishPart {
  name: string;
  selection: PublishSelection;
  owns: (path: string) => boolean;
  /** Whether a publish request asks for this part. */
  asks: (only: PublishSelection | null) => boolean;
}

/** An email, as a part that publishes on its own. */
export function emailPart(key: string, name: string): PublishPart {
  return {
    name,
    selection: { templates: [key], theme: false, layout: false, details: false },
    owns: (path) => path === `templates/${key}` || path.startsWith(`templates/${key}/`),
    // A synced section's request is decided on the section's page, not on each email's.
    asks: (only) => only !== null && only.templates.includes(key) && !only.sections?.length,
  };
}

/**
 * A synced Saved section (docs/adr/0066), with the emails holding it: publishing it publishes
 * them together, so each shows the section's change at once.
 */
export function sectionPart(section: SavedSection): PublishPart {
  return {
    name: section.name,
    selection: {
      templates: section.usedIn.map((user) => user.template),
      theme: false,
      layout: false,
      details: false,
      sections: [section.id],
    },
    owns: (path) => path === `sections/${section.id}`,
    asks: (only) => only?.sections?.includes(section.id) === true,
  };
}

/** The Brand: the Theme, with the Layout when its footer lines or code changed too. */
export function themePart(drafts: Drafts | undefined): PublishPart {
  const layout = drafts
    ? changedPaths(drafts.changes).some((path) => path === "layout" || path.startsWith("layout"))
    : false;
  return {
    name: "Brand",
    selection: { templates: [], theme: true, layout, details: false },
    owns: isLookAndFeel,
    asks: (only) => only !== null && only.theme && only.templates.length === 0,
  };
}

/** The Workspace details (Settings › Details), which publish from their own page. */
export function detailsPart(): PublishPart {
  return {
    name: WORKSPACE_DETAILS,
    selection: { templates: [], theme: false, layout: false, details: true },
    owns: (path) => path.startsWith("details/"),
    asks: (only) => only !== null && only.details && only.templates.length === 0 && !only.theme,
  };
}

/**
 * How many of the part's changes wait to publish: the one count the header, the email's ⋯ menu
 * and the Publish dialog all show.
 */
export function partChanges(drafts: Drafts, part: PublishPart): number {
  return countChanges(drafts.changes, changedPaths(drafts.changes).filter(part.owns));
}

/**
 * The changes `part`'s Publish takes as it opens: its own, and what goes along with an email
 * (`alongOf`, the box ticked). None while the part itself has none, as its Publish is off then.
 * The header counts this, so its count and Publish's agree.
 */
export function publishChanges(drafts: Drafts, part: PublishPart): number {
  if (partChanges(drafts, part) === 0) return 0;
  const goes = goesWith(part, alongOf(drafts, part), true);
  return countChanges(drafts.changes, changedPaths(drafts.changes).filter(goes));
}

/** Asks the open page's Publish to open, as the header's change count does. */
export function openPagePublish(): void {
  window.dispatchEvent(new Event(OPEN_PUBLISH));
}
/** The event `openPagePublish` sends, which the page's Publish button listens for. */
export const OPEN_PUBLISH = "livery:open-publish";

/**
 * What an email's publish takes along (docs/adr/0074): the Brand's changes, and the changes to
 * the Workspace details the email shows. Nothing for the Brand, the details or a section.
 */
export interface Along {
  /** The Brand has never been published: its changes go live with this email whatever happens. */
  first: { paths: string[]; words: string[] };
  /** What the "Also going live" box takes, ticked by default. */
  optional: { paths: string[]; words: string[] };
}

/** `Along` for `part` over `drafts`, or undefined when nothing goes along. */
export function alongOf(drafts: Drafts, part: PublishPart): Along | undefined {
  const { templates, sections } = part.selection;
  if (templates.length === 0 || (sections?.length ?? 0) > 0) return undefined;
  const changed = changedPaths(drafts.changes);
  // The details the email shows: `workspace.<key>` anywhere in its drafts.
  const shown = new Set<string>();
  for (const [path, value] of Object.entries(drafts.values)) {
    if (!part.owns(path)) continue;
    for (const [, key] of value.matchAll(/\bworkspace\.([A-Za-z_][\w-]*)/g)) shown.add(key!);
  }
  const lookAndFeel = changed.filter(isLookAndFeel);
  const details = changed.filter(
    (path) => path.startsWith("details/") && shown.has(path.slice("details/".length)),
  );
  const firstTheme = drafts.themePublished
    ? []
    : lookAndFeel.filter((path) => path.startsWith("theme/"));
  const optional = [...lookAndFeel.filter((path) => !firstTheme.includes(path)), ...details];
  if (firstTheme.length + optional.length === 0) return undefined;
  return {
    first: { paths: firstTheme, words: alongWords(firstTheme) },
    optional: { paths: optional, words: alongWords(optional) },
  };
}

/** Changed draft paths in a manager's words, each once: "your logo", "your colours", "your phone". */
export function alongWords(paths: readonly string[]): string[] {
  const words = paths.map((path) => {
    const [kind = "", key = ""] = path.split("/");
    if (kind === "theme") return THEME_WORDS[key as ThemeField] ?? "your Brand";
    if (kind === "layout") return path === "layout" ? "the code around every email" : "your footer";
    const label = detailLabel(`workspace.${key}`) ?? key;
    return `your ${label.toLowerCase()}`;
  });
  return [...new Set(words)];
}

/** The changed paths a review lists: the part's own, and what goes along with it. */
export function goesWith(
  part: PublishPart,
  along: Along | undefined,
  take: boolean,
): (path: string) => boolean {
  const taken = new Set([
    ...(along?.first.paths ?? []),
    ...(take ? (along?.optional.paths ?? []) : []),
  ]);
  return (path) => part.owns(path) || taken.has(path);
}
