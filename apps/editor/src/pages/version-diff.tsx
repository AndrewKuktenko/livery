import { useDeveloperDetails } from "../developer-mode.ts";
import {
  DEFAULT_LOCALE,
  elementOfSlot,
  elementSlotOf,
  elementSlotProp,
  walkElements,
  type BodyDesign,
  type BodyDesignDiff,
  type DiffValue,
  type DraftWriter,
  type Element,
  type ThemeField,
  type VersionDiff,
} from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { createContext, useContext, type ReactNode } from "react";
import { DisclosureSummary } from "@/components/ui/disclosure";
import { cn } from "@/lib/utils";
import { formatAgo, formatMoment } from "../dates.ts";
import { elementName, plainText, TYPE_LABELS } from "../designer/model.ts";
import { languageName } from "../languages.ts";
import { colourName } from "../theme-values.ts";
import { fontName } from "../fonts.ts";
import { ActorName } from "./actor-name.tsx";
import { emailTitle } from "./template-title.ts";
import { THEME_FORM_LABELS, THEME_LABELS, THEME_WORDS } from "./theme-labels.ts";
import { chipText, valueAt } from "@/components/variable-picker";
import { sectionsQuery, templatesQuery } from "../data.ts";
import { detailLabel, detailSample, WORKSPACE_DETAILS } from "../workspace-details.ts";
import { chipParts } from "../designer/liquid-html.ts";
import {
  designChanges,
  textEdit,
  wordsOf,
  type DesignChange,
  type Highlight,
} from "./design-edits.ts";
import {
  changedPaths,
  countChanges,
  foldedPaths,
  footerLinesPlaced,
  isLookAndFeel,
} from "./change-paths.ts";

const workspaceRoute = getRouteApi("/_signedIn/w/$workspaceId");

/**
 * What a Version (or a publish request, or the next publish) changes: the added, changed and
 * removed draft paths, each with its value before and after, and with `writers`, who saved it
 * last. `only` narrows it to some of the paths. Values are shown as text, never as markup: an
 * agent may have written them.
 */
export function DiffView({
  diff,
  empty,
  writers,
  only,
  flag,
}: {
  diff: VersionDiff;
  empty?: string;
  writers?: Record<string, DraftWriter>;
  only?: (path: string) => boolean;
  /** Beside a change: words or a button, such as "Fix this first". */
  flag?: (path: string) => ReactNode;
}) {
  const { workspaceId } = workspaceRoute.useParams();
  const templates = useQuery(templatesQuery(workspaceId));
  // A synced section's change is named by the section ("Added section "Footer"").
  useQuery(sectionsQuery(workspaceId));
  // Each change's chips show its Template's sample ("Ada"), as the editor's do.
  const samplesFor = (path: string) => {
    const key = /^templates\/([^/]+)/.exec(path)?.[1];
    const sample = templates.data?.templates.find((t) => t.key === key)?.sample;
    return (variable: string): unknown =>
      detailSample(variable) ?? (sample ? valueAt(sample, variable) : undefined);
  };
  // A footer line added with its place in the Layout reads as one change, the line's, and a
  // switch to the Visual designer as one, with the text it copied.
  const lines = footerLinesPlaced(diff);
  const folded = foldedPaths(diff);
  const pick = (paths: string[]) =>
    (only ? paths.filter(only) : paths).filter((path) => !folded.has(path));
  const designs = designChanges(diff);
  const switched = (path: string) => designs.get(path)?.switched === true;
  const shown = new Set(changedPaths(diff));
  const visible = (paths: string[]) => pick(paths).filter((path) => shown.has(path));
  // "Added" is for new things only: a new Template, a new footer line. A value added to
  // something that was already there (a colour set for the first time) is a change of it.
  const fresh = (path: string) => isNewThing(path, diff, lines) && !switched(path);
  const [added, changed, removed] = [
    visible(diff.added).filter(fresh),
    [...visible(diff.added).filter((path) => !fresh(path)), ...visible(diff.changed)],
    visible(diff.removed),
  ];
  if (added.length + changed.length + removed.length === 0) {
    return empty ? <p className="text-sm text-muted-foreground">{empty}</p> : null;
  }
  const lists: [string, string[]][] = [
    ["Added", added],
    ["Changed", changed],
    ["Removed", removed],
  ];
  return (
    <div className="flex flex-col gap-4 text-sm">
      {lists.map(([label, paths]) => (
        <DiffList
          key={label}
          label={label}
          paths={paths}
          diff={diff}
          designs={designs}
          footerLines={label === "Added" ? lines : undefined}
          samplesFor={samplesFor}
          flag={flag}
          writer={
            writers &&
            ((path) => {
              const writer = writers[path];
              return writer ? <WriterNote workspaceId={workspaceId} writer={writer} /> : null;
            })
          }
        />
      ))}
    </div>
  );
}

/**
 * Whether an added draft path is a new thing rather than a new value of an existing one: a
 * Template that wasn't there (with everything in it), the first Layout, or a new footer line
 * (`lines`, from `footerLinesPlaced`).
 */
function isNewThing(path: string, diff: VersionDiff, lines: ReadonlySet<string>): boolean {
  const route = path;
  const template = /^templates\/([^/]+)/.exec(route)?.[1];
  if (template !== undefined) return diff.added.includes(`templates/${template}`);
  if (route === "layout") return true;
  const slot = /^layout\/slots\/([^/]+)\//.exec(route)?.[1];
  if (slot !== undefined) return lines.has(slot) || diff.added.includes("layout");
  return false;
}

export { changedPaths, countChanges, foldedPaths, footerLinesPlaced, isLookAndFeel };

/** Who saved a change last, and when: "ada@example.com, signed in · 4 min ago". */
function WriterNote({ workspaceId, writer }: { workspaceId: string; writer: DraftWriter }) {
  return (
    <span className="text-xs text-muted-foreground">
      <ActorName
        workspaceId={workspaceId}
        memberId={writer.memberId}
        keyId={writer.keyId}
        draftAt={writer.at}
      />
      {" · "}
      <time dateTime={writer.at} title={formatMoment(writer.at)}>
        {formatAgo(writer.at)}
      </time>
    </span>
  );
}

function DiffList({
  label,
  paths,
  diff,
  designs,
  writer,
  flag,
  footerLines,
  samplesFor,
}: {
  label: string;
  paths: string[];
  diff: VersionDiff;
  /** The sample data a path's chips show. */
  samplesFor?: (path: string) => (variable: string) => unknown;
  /** Each design path's edits, in words. */
  designs: Map<string, DesignChange>;
  writer?: (path: string) => ReactNode;
  flag?: (path: string) => ReactNode;
  /** Shared Slots added with their place in the Layout: each reads as a new footer line. */
  footerLines?: ReadonlySet<string>;
}) {
  const developer = useDeveloperDetails();
  if (paths.length === 0) return null;
  const { values, designs: elementDiffs } = diff;
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</h3>
      <ul aria-label={label} className="flex flex-col gap-3">
        {paths.flatMap((path) => {
          const design = designs.get(path);
          if (design) {
            return (
              <ChipSamples.Provider key={path} value={samplesFor?.(path) ?? noSamples}>
                <DesignEdits
                  path={path}
                  diff={diff}
                  change={design}
                  developer={developer}
                  writer={writer}
                  flag={flag}
                  whole={label === "Added"}
                />
              </ChipSamples.Provider>
            );
          }
          const described = plainWords(describePath(path, diff), path, developer);
          const [, slotName, slotLocale] = /^layout\/slots\/([^/]+)\/([^/]+)$/.exec(path) ?? [];
          const change =
            slotName && footerLines?.has(slotName)
              ? { ...described, what: `New footer line in every email${inLanguage(slotLocale)}` }
              : described;
          const value = values[path];
          // A text edit in an Element reads as what was done to it: 'Added "…" to the text "Hi"'.
          // Any other text whose only change is its formatting ("Made … bold") says so too, its
          // words bold and highlighted where they are.
          const candidate =
            change.text && value?.before && value.after
              ? textEdit(value.before, value.after, textWhere(path, value.before))
              : undefined;
          const edit = elementText(path) ? candidate : candidate?.highlight ? candidate : undefined;
          const what = edit ? `${change.what.replace(/: .*$/, "")}: ${edit.what}` : change.what;
          return (
            <li key={path}>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {/* The exact path is its tooltip, for developers matching it to the API; the
                    item itself is named by its words, not the path. */}
                <span className="font-medium" title={developer ? path : undefined}>
                  {what}
                </span>
                {writer?.(path)}
                {flag?.(path)}
              </p>
              <ElementChanges
                changes={elementDiffs?.find((d) => d.path === path)}
                name={(id) => nameElement(id, diff, path)}
                whole={label === "Added"}
              />
              <ChipSamples.Provider value={samplesFor?.(path) ?? noSamples}>
                <BeforeAfter
                  value={value}
                  json={change.json}
                  text={change.text}
                  highlight={edit?.highlight}
                  colour={/^theme\/(primaryColor|backgroundColor|textColor)$/.test(path)}
                  code={path === "layout"}
                  image={/^theme\/(logoUrl|headerImageUrl)$/.test(path)}
                  font={path === "theme/fontFamily"}
                  plain={/^(theme|details)\//.test(path)}
                />
              </ChipSamples.Provider>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * With developer details off, no code words: the Layout is the email's frame, a Template's
 * definition what developers send it, an image field an image.
 */
function plainWords(described: DescribedPath, path: string, developer: boolean): DescribedPath {
  if (developer) return described;
  const route = path;
  if (route === "layout") {
    return {
      ...described,
      what: "Brand: the email's layout (header, body and footer) updated",
    };
  }
  if (/^templates\/[^/]+$/.test(route)) {
    return {
      ...described,
      what: `${emailTitle(route.split("/")[1] ?? "")}: Fields it uses`,
    };
  }
  // The Brand's fields by the names its form gives them.
  const field = /^theme\/([^/]+)$/.exec(route)?.[1] as ThemeField | undefined;
  const named = field === undefined ? undefined : THEME_FORM_LABELS[field];
  if (named !== undefined) return { ...described, what: `Brand: ${named}` };
  return described;
}

/** Which text an Element text path is, by its words before: 'the text "Hi First name"'. */
function textWhere(path: string, before: string): string {
  const words = wordsOf(before);
  const locale = /\/([^/]+)$/.exec(path)?.[1];
  const shown = words.length > 40 ? `${words.slice(0, 39)}…` : words;
  return `the text "${shown}"${inLanguage(locale)}`;
}

/** Whether a path is an Element's text (`templates/{key}/slots/el_….text/{locale}`). */
function elementText(path: string): boolean {
  return /^templates\/[^/]+\/slots\/el_[^/]+\.text\/[^/]+$/.test(path);
}

/**
 * A design's edits, one item each, as the person made them: 'Added a button "Explore the
 * hotel"', 'Added "…" to the main text'. A switch to the designer isn't one of them; with
 * developer details on, it's said beside the first.
 */
function DesignEdits({
  path,
  diff,
  change,
  developer,
  writer,
  flag,
  whole = false,
}: {
  path: string;
  diff: VersionDiff;
  change: DesignChange;
  developer: boolean;
  writer?: (path: string) => ReactNode;
  flag?: (path: string) => ReactNode;
  /** The design of a new email: its blocks as one line ("New email, 14 blocks"). */
  whole?: boolean;
}) {
  const described = describePath(path);
  const title = emailTitle(described.template ?? "");
  // An edit of an Element's text is flagged as its text's own path is.
  const textPath = (id: string) =>
    `${path.replace(/body-design$/, "")}slots/${id}.text/${DEFAULT_LOCALE}`;
  return (
    <>
      {change.edits.map((edit, index) => (
        <li key={`${path}#${String(index)}`}>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span
              className="font-medium"
              title={developer ? (edit.id ? `${path} · ${edit.id}` : path) : undefined}
            >
              {title}: {edit.what}
            </span>
            {/* Each edit says who made it and when (the design's last save). */}
            {writer?.(path)}
            {index === 0 && flag?.(path)}
            {edit.id && flag?.(textPath(edit.id))}
            {index === 0 && developer && change.switched && (
              <span className="text-xs text-muted-foreground">
                (with the switch to the designer)
              </span>
            )}
          </p>
          {edit.value && <BeforeAfter value={edit.value} text highlight={edit.highlight} />}
          {edit.elements && (
            <ElementChanges
              changes={{
                path,
                template: described.template ?? "",
                added: edit.elements,
                removed: [],
                moved: [],
                changed: [],
              }}
              name={(id) => nameElement(id, diff, path)}
              whole={whole}
            />
          )}
        </li>
      ))}
    </>
  );
}

/** A Body design's changes Element by Element: 'Moved Button "See your booking", Divider'. */
function ElementChanges({
  changes,
  name,
  whole = false,
}: {
  changes: BodyDesignDiff | undefined;
  name: (id: string) => string;
  /** A new email's whole design: its blocks as one line, "New email, 14 blocks", unfolded on asking. */
  whole?: boolean;
}) {
  const developer = useDeveloperDetails();
  if (!changes) return null;
  if (whole && changes.added.length > 0) {
    const count = changes.added.length;
    return (
      <details className="group/blocks mt-1 text-xs">
        <DisclosureSummary>
          <span>
            New email, {count} {count === 1 ? "block" : "blocks"}
            <span className="ml-1 text-primary group-open/blocks:hidden">Show them</span>
          </span>
        </DisclosureSummary>
        <div className="mt-1 flex min-w-0 flex-wrap gap-1">
          {changes.added.map((id) => (
            <span
              key={id}
              title={developer ? id : undefined}
              className="max-w-full rounded-sm bg-muted px-1.5 py-0.5 break-words"
            >
              {name(id)}
            </span>
          ))}
        </div>
      </details>
    );
  }
  const lists = [
    ["Added", changes.added],
    ["Removed", changes.removed],
    ["Moved", changes.moved],
    ["Changed", changes.changed],
  ] as const;
  const shown = lists.filter(([, ids]) => ids.length > 0);
  if (shown.length === 0) return null;
  return (
    <dl aria-label="Blocks" className="mt-1 flex flex-col gap-1 text-xs">
      {shown.map(([label, ids]) => (
        <div key={label} className="flex items-baseline gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
          {/* One chip each: a name can hold a comma ("Spacer, 24 px"). */}
          <dd className="flex min-w-0 flex-wrap gap-1">
            {ids.map((id) => (
              // The ID is its tooltip, for developers matching it to the API.
              <span
                key={id}
                title={developer ? id : undefined}
                className="max-w-full rounded-sm bg-muted px-1.5 py-0.5 break-words"
              >
                {name(id)}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * An Element's name as the designer gives it ('Button "See your booking"', "Conditional: if
 * nights is set"), from what the diff says of it: the Element itself from the design's value
 * (after the change, else before), and its en-US text from `diff.elements`. A Version published
 * before the diff named Elements shows the ID.
 */
function nameElement(
  id: string,
  diff: Pick<VersionDiff, "values" | "elements">,
  designPath?: string,
): string {
  const known = diff.elements?.[id];
  if (!known) return id;
  let element: Element | undefined;
  const value = designPath === undefined ? undefined : diff.values[designPath];
  for (const side of [value?.after, value?.before]) {
    if (element || !side) continue;
    try {
      walkElements((JSON.parse(side) as BodyDesign).elements, (candidate) => {
        if (candidate.id === id) element ??= candidate;
      });
    } catch {
      // Not a design: named by its type alone below.
    }
  }
  const slot = elementSlotOf({ id, type: known.type });
  // Only the types with an Element Slot are named by their text alone.
  if (!element && !slot) return TYPE_LABELS[known.type];
  const texts = slot && known.text ? { [slot]: { [DEFAULT_LOCALE]: known.text } } : {};
  return elementName(element ?? ({ id, type: known.type } as Element), DEFAULT_LOCALE, texts);
}

/**
 * A diff in one line: "3 changes: Password reset, Brand", "23 changes: 5 Templates,
 * Brand".
 */
export function summarizeDiff(diff: VersionDiff): string {
  const paths = changedPaths(diff);
  if (paths.length === 0) return "No changes";
  const templates = new Set<string>();
  const parts = new Set<string>();
  for (const path of paths) {
    const [kind, key] = path.split("/");
    if (kind === "templates" && key) templates.add(emailTitle(key));
    // The footer lines (and the Layout) are the Brand's.
    else if (kind === "theme" || kind === "layout") parts.add("Brand");
    else if (kind === "details") parts.add(WORKSPACE_DETAILS);
    else if (kind === "sections") parts.add("Sections");
  }
  const places = [
    ...(templates.size === 1
      ? [...templates]
      : templates.size > 1
        ? [`${String(templates.size)} emails`]
        : []),
    ...parts,
  ];
  const total = countChanges(diff, paths);
  const count = `${String(total)} ${total === 1 ? "change" : "changes"}`;
  if (places.length === 0) return count;
  return `${count}: ${places.join(", ")}`;
}

/**
 * What an email's publish changes, in one line of a manager's words: "Subject changed · 2 blocks
 * changed · Brand: font". `paths` are the changed paths it takes (from `changedPaths`): the
 * email's own, and the Brand's or details' that go along.
 */
export function changeSummary(diff: VersionDiff, paths: readonly string[]): string {
  const said = { subject: false, preview: false, text: false, info: false, section: false };
  let blocks = 0;
  const brand = new Set<string>();
  const details = new Set<string>();
  for (const path of paths) {
    const [kind = "", key = "", part = "", slot = ""] = path.split("/");
    if (kind === "templates") {
      if (part === "") said.info = true;
      else if (part === "slots" && slot === "subject") said.subject = true;
      else if (part === "slots" && slot === "preheader") said.preview = true;
      else if (part === "body-design" || slot.startsWith("el_")) {
        blocks += countChanges(diff, [path]);
      } else said.text = true;
    } else if (kind === "theme") {
      brand.add((THEME_WORDS[key as ThemeField] ?? "look").replace(/^your /, ""));
    } else if (kind === "layout") {
      brand.add(path === "layout" ? "layout" : "footer");
    } else if (kind === "details") {
      details.add((detailLabel(`workspace.${key}`) ?? key).toLowerCase());
    } else if (kind === "sections") said.section = true;
  }
  return [
    said.subject ? "Subject changed" : "",
    said.preview ? "Preview text changed" : "",
    blocks > 0 ? `${String(blocks)} ${blocks === 1 ? "block" : "blocks"} changed` : "",
    said.text ? "Text changed" : "",
    said.info ? "Fields changed" : "",
    said.section ? "Section changed" : "",
    brand.size > 0 ? `Brand: ${[...brand].join(", ")}` : "",
    details.size > 0 ? `Workspace fields: ${[...details].join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

interface DescribedPath {
  /** In words: "Theme: Primary colour", "booking.confirmed: body Slot (fr)". */
  what: string;
  /** The values are JSON: shown pretty-printed. */
  json?: boolean;
  /** The values are text with markup (a Slot's): shown as their words, tags left out. */
  text?: boolean;
  /** The Template the path belongs to, if it's one's. */
  template?: string;
}

/** What each standard Slot is called on the Template page. */
const SLOT_WORDS: Record<string, string> = {
  subject: "Subject",
  preheader: "Preview text",
  body: "Main text",
};

/**
 * Nothing for English, the base every email has; " in French" for a text written in another
 * language (docs/adr/0119), so the review says what publishes.
 */
function inLanguage(locale: string | undefined): string {
  return locale && locale !== DEFAULT_LOCALE ? ` in ${languageName(locale)}` : "";
}

/**
 * Names a draft path (`theme/{field}`, `templates/{key}/slots/{slot}/{locale}`, `layout`,
 * `layout/slots/{slot}/{locale}`) the way the editor names the thing it changes. A path it
 * doesn't know is shown as it is.
 */
export function describePath(
  path: string,
  /** The diff the path is from, to name an Element by its type and text. */
  diff?: Pick<VersionDiff, "values" | "elements">,
): DescribedPath {
  const parts = path.split("/");

  if (parts[0] === "layout" && parts.length === 1) {
    return { what: "The code around every email (your developers')" };
  }
  if (parts[0] === "layout" && parts[1] === "slots" && parts.length === 4) {
    return { what: `Footer line${inLanguage(parts[3])}`, text: true };
  }
  if (parts[0] === "sections" && parts.length === 2) {
    // A Saved section (docs/adr/0066): its blocks and their text, every email holding it synced.
    return { what: "Section: its blocks and their text", json: true };
  }
  if (parts[0] === "details" && parts.length === 2) {
    return {
      what: `${WORKSPACE_DETAILS}: ${detailLabel(`workspace.${parts[1] ?? ""}`) ?? parts[1]}`,
    };
  }
  if (parts[0] === "theme" && parts.length === 2) {
    const field = parts[1] as ThemeField;
    return { what: `Brand: ${THEME_LABELS[field] ?? field}` };
  }
  if (parts[0] === "templates" && parts.length === 2) {
    return {
      what: `${emailTitle(parts[1] ?? "")}: its fields`,
      json: true,
      template: parts[1],
    };
  }
  if (parts[0] === "templates" && parts[2] === "body-design" && parts.length === 3) {
    return {
      what: `${emailTitle(parts[1] ?? "")}: Design`,
      json: true,
      template: parts[1],
    };
  }
  if (parts[0] === "templates" && parts[2] === "slots" && parts.length >= 4) {
    const [, key = "", , slot = "", locale] = parts;
    const where = inLanguage(locale);
    const title = emailTitle(key);
    const element = elementOfSlot(slot);
    const prop = elementSlotProp(slot);
    if (element && prop) {
      // An Element Slot: named by its Element, as the designer names it.
      const owner = diff?.elements?.[element]
        ? nameElement(element, diff)
        : `a ${TYPE_LABELS[PROP_TYPES[prop]]} block`;
      const words = PROP_WORDS[prop];
      return {
        what: `${title}: ${words.charAt(0).toUpperCase()}${words.slice(1)} of ${owner}${where}`,
        text: true,
        template: key,
      };
    }
    const name = SLOT_WORDS[slot] ?? `Text "${slot}"`;
    return { what: `${title}: ${name}${where}`, text: true, template: key };
  }
  return { what: path };
}

/** What an Element Slot holds, in words. */
const PROP_WORDS = {
  text: "text",
  label: "label",
  alt: "image description",
  html: "HTML",
} as const;
/** The Element type each Element Slot prop belongs to. */
const PROP_TYPES = { text: "text", label: "button", alt: "image", html: "html" } as const;

/** A colour as people say it ("Charcoal"), with its code for developers or when it has no name. */
function colourWords(value: string, developer: boolean): string {
  const named = colourName(value);
  if (!named) return value;
  const word = named.charAt(0).toUpperCase() + named.slice(1);
  return developer ? `${word} (${value})` : word;
}

/** JSON values pretty-printed, so a schema reads as a structure rather than one long line. */
function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** A side that didn't exist (an added path's before, a removed one's after) isn't shown. */
export function BeforeAfter({
  value: given,
  json,
  image,
  text,
  code,
  colour,
  font,
  highlight,
  plain,
}: {
  value: DiffValue | undefined;
  json?: boolean;
  /** The values are image URLs: shown as the images, with the URL small under each. */
  image?: boolean;
  /** The values are text with markup: shown as their words, the markup in a tooltip. */
  text?: boolean;
  /** The values are code (the Layout's MJML): folded away, for developers. */
  code?: boolean;
  /** The values are colours: each shown with a swatch of it. */
  colour?: boolean;
  /** The values are font lists: each shown by its name, in that font. */
  font?: boolean;
  /** The words a change of formatting only changed, highlighted on their side. */
  highlight?: Highlight;
  /** The values are a person's own words (a Brand field, a detail): never in monospace. */
  plain?: boolean;
}) {
  const developer = useDeveloperDetails();
  if (!given) return null;
  if (image) return <ImageBeforeAfter value={given} developer={developer} />;
  // No raw JSON without developer details: the change is named by its words above.
  if (json && !developer) return null;
  if (code) {
    // Off, the code's changes are only named: "Layout code changed".
    if (!developer) return null;
    return (
      <details className="mt-1">
        <DisclosureSummary className="text-xs">
          Show code changes (for developers)
        </DisclosureSummary>
        <BeforeAfter value={given} />
      </details>
    );
  }
  const value: DiffValue = text
    ? {
        before: given.before === null ? null : plainText(given.before),
        after: given.after === null ? null : plainText(given.after),
      }
    : given;
  const lines = !json ? changedLines(value) : undefined;
  const sides = [
    ["Before", value.before],
    ["After", value.after],
  ] as const;
  const longest = Math.max(
    ...sides.map(([, side]) =>
      side === null ? 0 : (json ? pretty(side) : side).split("\n").length,
    ),
  );
  const list = (
    <dl className="mt-1.5 grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-3 gap-y-1">
      {sides.map(([side, shown]) =>
        shown === null ? null : (
          <div key={side} className="contents">
            <dt className="pt-1 text-xs text-muted-foreground">{side}</dt>
            <dd
              className={
                side === "Before"
                  ? cn(
                      "max-h-48 overflow-auto rounded-md border-l-2 border-destructive/50 bg-destructive/[0.04] px-2.5 py-1.5 text-xs leading-relaxed whitespace-pre-wrap",
                      !text && !colour && !font && !plain && "font-mono",
                    )
                  : cn(
                      "max-h-48 overflow-auto rounded-md border-l-2 border-success/60 bg-success/[0.05] px-2.5 py-1.5 text-xs leading-relaxed whitespace-pre-wrap",
                      !text && !colour && !font && !plain && "font-mono",
                    )
              }
            >
              {colour && (
                <span
                  aria-hidden
                  className="mr-2 inline-block size-3 rounded-sm border border-foreground/15 align-[-1px]"
                  style={{ background: CSS.supports("color", shown) ? shown : "transparent" }}
                />
              )}
              {json ? (
                pretty(shown)
              ) : text ? (
                <RichValue
                  html={(side === "Before" ? given.before : given.after) ?? ""}
                  marked={
                    highlight?.side === (side === "Before" ? "before" : "after")
                      ? highlight.chars
                      : undefined
                  }
                />
              ) : colour ? (
                // A colour by its name; its code too, for developers.
                colourWords(shown, developer)
              ) : font ? (
                // A font by its name, in it; its list too, for developers.
                <span style={{ fontFamily: shown }}>
                  {developer ? `${fontName(shown)} (${shown})` : fontName(shown)}
                </span>
              ) : (
                shown
              )}
              {text && highlight?.label && highlight.side === side.toLowerCase() && (
                <span className="ml-1.5 inline-block rounded-sm bg-primary/10 px-1 align-[1px] font-sans text-[0.6875rem] leading-4 font-medium whitespace-nowrap text-primary">
                  {highlight.label}
                </span>
              )}
            </dd>
          </div>
        ),
      )}
    </dl>
  );
  // A whole Layout or schema would bury the short changes around it: it starts folded, with
  // just the lines that changed shown.
  if (longest <= FOLD_AFTER_LINES) return list;
  return (
    <>
      {lines && <LineChanges lines={lines} />}
      <details className="group mt-1">
        <DisclosureSummary className="text-xs">
          <span className="group-open:hidden">
            Show {lines ? "all of it" : "the change"} ({longest} lines)
          </span>
          <span className="hidden group-open:inline">Hide it</span>
        </DisclosureSummary>
        {list}
      </details>
    </>
  );
}

/** The sample data the chips in a change show ("Ada"); none outside a Template. */
const ChipSamples = createContext<(variable: string) => unknown>(() => undefined);
const noSamples = (): unknown => undefined;

/** The tags a text value keeps when shown: its formatting, never its markup's behaviour. */
const SHOWN_TAGS: Record<string, string> = {
  STRONG: "strong",
  B: "strong",
  EM: "em",
  I: "em",
  U: "u",
  S: "s",
  DEL: "s",
};

/**
 * A text value as its words with their formatting (bold, italic, underline, struck through) and
 * its variables as chips, the way the editor shows them. Built from the parsed text, never put in
 * as HTML: an agent may have written it.
 */
function RichValue({ html, marked }: { html: string; marked?: ReadonlySet<number> }) {
  const sampleOf = useContext(ChipSamples);
  const body = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html").body;
  let key = 0;
  // Counted as `formattedChars` counts them: each character that isn't a space.
  let at = 0;
  const mark = (children: ReactNode) => (
    <mark key={key++} className="rounded-sm bg-primary/15 text-inherit">
      {children}
    </mark>
  );
  /** A run of text, its marked characters highlighted. */
  const highlighted = (text: string): ReactNode[] => {
    if (!marked) {
      at += text.replace(/\s/g, "").length;
      return [text];
    }
    const out: ReactNode[] = [];
    let run = "";
    let inMark = false;
    for (const char of text) {
      const space = /\s/.test(char);
      // A space between two marked words stays in the mark.
      const on: boolean = space ? inMark : marked.has(at);
      if (!space) at++;
      if (on !== inMark && run) {
        out.push(inMark ? mark(run) : run);
        run = "";
      }
      inMark = on;
      run += char;
    }
    if (run) out.push(inMark ? mark(run) : run);
    return out;
  };
  const words = (text: string): ReactNode[] =>
    text.split(/(\{\{[^{}]*\}\})/).flatMap((part): ReactNode[] => {
      if (!/^\{\{[^{}]*\}\}$/.test(part)) return highlighted(part);
      const from = at;
      at += part.replace(/\s/g, "").length;
      const named = chipText(part, sampleOf);
      const shown = named === undefined ? { label: part, title: part } : chipParts(named, part);
      // Before its example has loaded (or with none), a chip's tooltip is its name alone: never
      // the `{{ }}` behind it, which `chipParts` adds for the designer's HTML view.
      const title =
        named !== undefined && shown.title === `${named}: ${part}` ? named : shown.title;
      const chip = (
        <span key={key++} className="liquid-chip" title={title}>
          {shown.label}
        </span>
      );
      return marked && [...Array(at - from).keys()].some((i) => marked.has(from + i))
        ? [mark(chip)]
        : [chip];
    });
  const walk = (node: ChildNode, first: boolean): ReactNode => {
    if (node.nodeType === 3) return words(node.textContent ?? "");
    if (!(node instanceof HTMLElement)) return null;
    const children = [...node.childNodes].map((child, index) => walk(child, index === 0));
    if (node.tagName === "BR") return <br key={key++} />;
    const tag = SHOWN_TAGS[node.tagName];
    if (tag === "strong") return <strong key={key++}>{children}</strong>;
    if (tag === "em") return <em key={key++}>{children}</em>;
    if (tag === "u") return <u key={key++}>{children}</u>;
    if (tag === "s") return <s key={key++}>{children}</s>;
    if (node.tagName === "A") {
      return (
        <span key={key++} className="underline" title={node.getAttribute("href") ?? undefined}>
          {children}
        </span>
      );
    }
    // A block starts a line of its own.
    if (/^(P|DIV|H\d|LI)$/.test(node.tagName) && !first) {
      return <span key={key++}>{["\n", ...children]}</span>;
    }
    return <span key={key++}>{children}</span>;
  };
  return <>{[...body.childNodes].map((node, index) => walk(node, index === 0))}</>;
}

/** One line of a long value's change: kept for context, removed or added. */
interface ChangedLine {
  kind: "same" | "removed" | "added";
  text: string;
  number: number;
}

/**
 * The lines that changed in a long value, with two lines around them: what's the same at the
 * start and end is left out. One run of changes: enough to read a Layout edit at a glance.
 */
function changedLines(value: DiffValue): ChangedLine[] | undefined {
  if (value.before === null || value.after === null) return undefined;
  const before = value.before.split("\n");
  const after = value.after.split("\n");
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  const context = 2;
  const from = Math.max(0, start - context);
  const lines: ChangedLine[] = [];
  for (let i = from; i < start; i++)
    lines.push({ kind: "same", text: before[i] ?? "", number: i + 1 });
  for (let i = start; i < before.length - end; i++) {
    lines.push({ kind: "removed", text: before[i] ?? "", number: i + 1 });
  }
  for (let i = start; i < after.length - end; i++) {
    lines.push({ kind: "added", text: after[i] ?? "", number: i + 1 });
  }
  const tail = Math.min(after.length, after.length - end + context);
  for (let i = after.length - end; i < tail; i++) {
    lines.push({ kind: "same", text: after[i] ?? "", number: i + 1 });
  }
  return lines.length > 40 ? undefined : lines;
}

function LineChanges({ lines }: { lines: ChangedLine[] }) {
  return (
    <ol
      aria-label="Lines that changed"
      className="mt-1.5 overflow-x-auto rounded-md border font-mono text-xs leading-relaxed"
    >
      {lines.map((line, index) => (
        <li
          key={index}
          className={
            line.kind === "removed"
              ? "flex bg-destructive/[0.06]"
              : line.kind === "added"
                ? "flex bg-success/[0.07]"
                : "flex text-muted-foreground"
          }
        >
          <span
            aria-hidden
            className="w-10 shrink-0 pr-2 text-right text-muted-foreground select-none"
          >
            {line.number}
          </span>
          <span aria-hidden className="w-4 shrink-0 select-none">
            {line.kind === "removed" ? "−" : line.kind === "added" ? "+" : ""}
          </span>
          <span className="sr-only">
            {line.kind === "removed" ? "Removed: " : line.kind === "added" ? "Added: " : ""}
          </span>
          <span className="pr-3 whitespace-pre">{line.text}</span>
        </li>
      ))}
    </ol>
  );
}

/** An image field's change: the image before and after, each with its address small. */
function ImageBeforeAfter({ value, developer }: { value: DiffValue; developer: boolean }) {
  const sides = [
    ["Before", value.before],
    ["After", value.after],
  ] as const;
  return (
    <dl className="mt-1.5 flex flex-wrap gap-4">
      {sides.map(([side, url]) => (
        <div key={side} className="flex min-w-0 flex-col gap-1">
          <dt className="text-xs text-muted-foreground">{side}</dt>
          <dd className="flex flex-col gap-1">
            {url ? (
              <>
                <img
                  src={url}
                  alt={`${side}: the image`}
                  className="h-14 max-w-40 rounded-sm border bg-[repeating-conic-gradient(var(--muted)_0_25%,var(--background)_0_50%)] bg-[length:12px_12px] object-contain"
                />
                {developer && (
                  <span
                    className="max-w-56 truncate font-mono text-[0.6875rem] text-muted-foreground"
                    title={url}
                  >
                    {url}
                  </span>
                )}
              </>
            ) : (
              <span className="text-xs text-muted-foreground">None</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Values longer than this many lines start folded. */
const FOLD_AFTER_LINES = 8;
