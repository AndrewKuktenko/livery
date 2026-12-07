import {
  DEFAULT_LOCALE,
  canonicalJson,
  elementSlots,
  layoutBody,
  localeChain,
  syncedSections,
  walkElements,
  type BodyDesign,
  type ListVariable,
  type ResolvedBodyDesign,
  type ResolvedSlots,
  type ResolvedValue,
  type SavedSection,
  type StartingDesignFrom,
  startingDesign as startingDesignOf,
} from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { ThemeFrameSettings } from "./theme-frame.tsx";
import { api, call } from "../api.ts";
import {
  draftsQuery,
  layoutQuery,
  queryKeys,
  sectionsQuery,
  sharedSlotsQuery,
  templatesQuery,
  themeQuery,
} from "../data.ts";
import { useOfferedUndo } from "../discard-undo.ts";
import type { DesignerSections } from "../designer/context.ts";
import {
  BodyDesigner,
  type ThemeAsk,
  type DesignerAccess,
  type DesignerState,
} from "../designer/designer.tsx";
import { emailName } from "./email-details.tsx";
import { emailFrame } from "../designer/frame.ts";
import { HTML_RUNS_CODE, textsRunCode, withText, type ElementTexts } from "../designer/model.ts";
import { saveDesign, type StoredDesign } from "../designer/save.ts";
import { queries } from "../queries.tsx";
import { useAutosave, useSaving } from "../saving.tsx";
import { track } from "../telemetry.ts";
import { PreviewPane } from "./preview-pane.tsx";

/**
 * A Slot as a recipient in `locale` gets it. The API resolves every locale the Workspace has; a
 * locale it has no value in yet (just added) walks the locale chain the same way.
 */
export function resolvedIn(
  resolved: ResolvedSlots,
  locale: string,
  slot: string,
): (ResolvedValue & { locale: string }) | undefined {
  for (const candidate of localeChain(locale)) {
    const value = resolved.locales[candidate]?.[slot];
    if (value) return value;
  }
  return undefined;
}

/** Refreshes everything a design write changes on this page. */
async function refreshBody(workspaceId: string, template: string): Promise<void> {
  await Promise.all([
    queries.invalidateQueries({ queryKey: queryKeys.bodyDesign(workspaceId, template) }),
    queries.invalidateQueries({ queryKey: queryKeys.slots(workspaceId, template) }),
    queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId, template) }),
  ]);
}

/**
 * The same, the Slots first: a design that changes remounts the designer, which reads the
 * Element text it starts from as it mounts.
 */
async function refreshBodyInOrder(workspaceId: string, template: string): Promise<void> {
  await queries.invalidateQueries({ queryKey: queryKeys.slots(workspaceId, template) });
  await refreshBody(workspaceId, template);
}

/**
 * Whether `state` is still the design a Template without one opens with (`startingDesign`): the
 * same Elements in the same places and the same text in every locale, its new Element IDs aside.
 */
function untouchedStart(state: DesignerState, slots: ResolvedSlots, from: StartFrom): boolean {
  return sameStart(state, startingDesign(slots, from));
}

/** Two designs and their text compared with each Element ID replaced by its place. */
function sameStart(a: DesignerState, b: DesignerState): boolean {
  return startShape(a) === startShape(b);
}

/** A design and its text as JSON, each Element ID replaced by its place (`#0`, `#1`…). */
function startShape({ design, texts }: DesignerState): string {
  const ids = new Map<string, string>();
  walkElements(design.elements, (element) => ids.set(element.id, `#${ids.size}`));
  const placed = (text: string) => text.replace(/el_[A-Za-z0-9]+/g, (id) => ids.get(id) ?? id);
  // The text's keys are placed before they're sorted, so two starts' IDs sort the same way.
  const byPlace = Object.fromEntries(
    Object.entries(texts).map(([slot, locales]) => [placed(slot), locales]),
  );
  return placed(canonicalJson(design)) + canonicalJson(byPlace);
}

/** What a first design is made from besides the body text: the Layout and the Brand's values. */
export type StartFrom = StartingDesignFrom;

/**
 * The design a Template without one opens with, which is what its email is (docs/adr/0076):
 * the Brand's logo, its own body text in each locale and a footer (contract `startingDesign`),
 * with new Element IDs. Nothing is stored until its first edit; the body Slot stays as it is.
 */
export function startingDesign(slots: ResolvedSlots, from: StartFrom): DesignerState {
  const bodies: Record<string, string> = {};
  for (const [locale, values] of Object.entries(slots.locales)) {
    const body = values.body;
    if (body && body.locale === locale && body.source === "workspace") bodies[locale] = body.value;
  }
  if (!Object.hasOwn(bodies, DEFAULT_LOCALE)) {
    bodies[DEFAULT_LOCALE] = slots.locales[DEFAULT_LOCALE]?.body?.value ?? "";
  }
  return startingDesignOf(bodies, from);
}

/** The Element Slot text of `design`, in every locale. */
export function elementTexts(slots: ResolvedSlots, design: BodyDesign): ElementTexts {
  const wanted = new Set(elementSlots(design));
  let texts: ElementTexts = {};
  for (const [locale, values] of Object.entries(slots.locales)) {
    for (const [slot, value] of Object.entries(values)) {
      if (!wanted.has(slot) || value.locale !== locale || value.source !== "workspace") continue;
      texts = withText(texts, slot, locale, value.value);
    }
  }
  return texts;
}

/**
 * What the designer was opened on: an edit kept from an earlier visit (one that couldn't be
 * saved) is put back only onto the same, so it never lands on a design changed since.
 */
function designBase(resolved: ResolvedBodyDesign, access: DesignerAccess): string {
  return canonicalJson({ design: resolved.design, source: resolved.source, access });
}

/** Each Shared Slot's text as a recipient in `locale` gets it, along the locale chain. */
function sharedIn(
  locales: Record<string, Record<string, ResolvedValue>>,
  locale: string,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const candidate of localeChain(locale).toReversed()) {
    for (const [name, value] of Object.entries(locales[candidate] ?? {}))
      values[name] = value.value;
  }
  return values;
}

/** Each designer field's last value a save stored, which a designer shown again starts from. */
const landed = new Map<string, string>();

/**
 * The Workspace's Brand, asked for inline by the designer (spec #50, story 4): the logo, the
 * first button's colour and the first text's font save to Brand, as Brand's own fields do.
 */
function askForTheme(workspaceId: string): ThemeAsk {
  async function set(field: "logoUrl" | "primaryColor" | "fontFamily", value: string) {
    await call(api(workspaceId).v1.theme[":field"].$put({ param: { field }, json: { value } }));
    await Promise.all([
      queries.invalidateQueries({ queryKey: queryKeys.theme(workspaceId) }),
      queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId) }),
      queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) }),
    ]);
  }
  return {
    setLogo: (url) => set("logoUrl", url),
    setPrimaryColor: (colour) => set("primaryColor", colour),
    setFont: (font) => set("fontFamily", font),
  };
}

/**
 * The designer for one Template, saving as drafts through the autosave (saving.tsx): the design
 * first, then each Element Slot's text that changed. The caller decides `access` (whether the
 * person may edit).
 */
export function EmailDesigner({
  workspaceId,
  template,
  locale,
  variables,
  lists,
  resolved,
  slots,
  access,
  notice,
  unstored,
  onBackToStart,
  chipLabel,
  select,
  selectLink,
  onSelected,
  toolbarEnd,
}: {
  workspaceId: string;
  template: string;
  locale: string;
  variables: readonly string[];
  /** The lists among `variables`, for repeats. */
  lists: readonly ListVariable[];
  resolved: ResolvedBodyDesign & { design: BodyDesign };
  slots: ResolvedSlots;
  access: DesignerAccess;
  notice?: ReactNode;
  /**
   * A first design that isn't stored yet, with its text: the designer starts from it, and its
   * first edit writes the design and every text in it.
   */
  unstored?: DesignerState;
  /**
   * Undone back to the start it opened on, the design isn't stored any more: the page shows that
   * start again, in this same designer (its Undo and Redo kept).
   */
  onBackToStart?: (state: DesignerState) => void;
  /** Variables in words with their sample, on the canvas and in its text. */
  chipLabel?: (source: string) => string | undefined;
  /** A block to select, once ("Ready to send?" links to it); `onSelected` says it's taken. */
  select?: string;
  /** In `select`, a link to open ("Ready to send?" points at it). */
  selectLink?: { url: string; text?: string };
  onSelected?: () => void;
  /**
   * At the designer's toolbar's end: the email's languages, once it has more than one, given the
   * design and its text as they are now (edits not saved yet included).
   */
  toolbarEnd?: (state: DesignerState) => ReactNode;
}) {
  const undoBefore = useOfferedUndo(workspaceId, template);
  const field = `design/${template}`;
  const { unsaved } = useSaving();
  const theme = useQuery(themeQuery(workspaceId));
  // The canvas draws the body on the Layout's body section, as the email does.
  const layout = useQuery(layoutQuery(workspaceId));
  // A custom Layout's header and footer, drawn around the canvas, may read its own Slots.
  const shared = useQuery(sharedSlotsQuery(workspaceId));
  const [base] = useState(() => designBase(resolved, access));
  const [stored] = useState<DesignerState>(
    () => unstored ?? { design: resolved.design, texts: elementTexts(slots, resolved.design) },
  );
  // An edit whose save hasn't landed yet comes back with its field (saving.tsx), unless the
  // design it was made on has changed since (someone replaced it). A save that has stored its
  // value but not yet finished (it refreshes what it changed, which can show this designer
  // again) isn't an edit to keep: it's what the designer starts from.
  const [kept] = useState(() => {
    const value = unsaved(field);
    if (value === undefined || landed.get(field) === value) return undefined;
    const parsed = JSON.parse(value) as { base: string; state: DesignerState };
    return parsed.base === base ? { state: parsed.state } : { dropped: true as const };
  });
  // Said until the next save lands.
  const [dropped, setDropped] = useState(kept?.dropped === true);
  const initial = kept?.state ?? stored;
  const [current, setCurrent] = useState(initial);
  // Nothing stored yet for an unstored start: its first save writes the design and all its text.
  const server = useRef<StoredDesign>(
    unstored
      ? { design: { version: 1, elements: [] }, texts: {}, own: null }
      : { ...stored, own: resolved.design },
  );

  const startFrom: StartFrom = {
    layout: layout.data?.mjml,
    theme: Object.fromEntries(
      Object.entries(theme.data?.fields ?? {}).map(([name, value]) => [name, value?.value]),
    ),
  };
  const touch = useAutosave(
    field,
    canonicalJson({ base, state: current }),
    canonicalJson({ base, state: stored }),
    async (value) => {
      const { state } = JSON.parse(value) as { state: DesignerState };
      const endpoint = api(workspaceId).v1.templates[":key"];
      const slotText = endpoint.slots[":slot"][":locale"];
      // Undone back to the copy of the live text it started as: the design isn't live anywhere,
      // so it goes (with its Element's text), and the email matches what's live again.
      if (untouchedStart(state, slots, startFrom) && server.current.own !== null) {
        const now = await queries.fetchQuery({ ...draftsQuery(workspaceId), staleTime: 0 });
        if (now.changes.added.includes(`templates/${template}/body-design`)) {
          await call(endpoint["body-design"].$delete({ param: { key: template } }));
          server.current = { design: { version: 1, elements: [] }, texts: {}, own: null };
          landed.set(field, value);
          setDropped(false);
          onBackToStart?.(state);
          await refreshBodyInOrder(workspaceId, template);
          await queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) });
          await queries.invalidateQueries({ queryKey: queryKeys.draftStatus(workspaceId) });
          return;
        }
      }
      await saveDesign(
        template,
        server,
        state,
        {
          putDesign: async (design, replaces) =>
            (
              await call(
                endpoint["body-design"].$put({
                  param: { key: template },
                  json: { design, replaces },
                }),
              )
            ).removedSlots,
          putText: async (slot, textLocale, text) => {
            const param = { key: template, slot, locale: textLocale };
            await call(slotText.$put({ param, json: { value: text } }));
          },
          deleteText: async (slot, textLocale) => {
            await call(slotText.$delete({ param: { key: template, slot, locale: textLocale } }));
          },
        },
        stored.texts,
      );
      track("design saved", { email: "workspace" });
      landed.set(field, value);
      setDropped(false);
      // All at once, so the drafts are read again once for them all (queries.tsx).
      await Promise.all([
        refreshBody(workspaceId, template),
        // Which emails hold each section synced may have changed with it.
        queries.invalidateQueries({ queryKey: queryKeys.sections(workspaceId) }),
      ]);
    },
    textsRunCode(current.texts, locale) ? `HTML block: ${HTML_RUNS_CODE}` : undefined,
  );

  // The blocks the Account Locked in its email (docs/adr/0067): marked, and read-only here.
  const templates = useQuery(templatesQuery(workspaceId));
  const common = templates.data?.templates.find((t) => t.key === template)?.common;
  const lockedKey = common?.locked.join(" ") ?? "";
  const account = common?.account;
  const locks = useMemo(
    () =>
      lockedKey && account
        ? { ids: new Set(lockedKey.split(" ")), enforced: true, label: `Locked by ${account}` }
        : undefined,
    [lockedKey, account],
  );
  // The Brand is asked for inline where the design first needs it.
  const themeAsk = useMemo(() => askForTheme(workspaceId), [workspaceId]);
  const fields = theme.data?.fields;
  const themeValues = Object.fromEntries(
    Object.entries(fields ?? {}).map(([name, resolvedField]) => [name, resolvedField?.value]),
  );
  const sections = useDesignerSections(workspaceId, template, current.design, locale);
  const frameParts =
    layout.data && theme.data
      ? emailFrame(layout.data.mjml, {
          theme: themeValues,
          slots: sharedIn(shared.data?.locales ?? {}, locale),
        })
      : undefined;
  return (
    <BodyDesigner
      deviceKey={`${workspaceId}/${template}`}
      sections={sections}
      select={select}
      selectLink={selectLink}
      onSelected={onSelected}
      initial={initial}
      locale={locale}
      variables={variables}
      lists={lists}
      theme={{
        primaryColor: fields?.primaryColor?.value,
        textColor: fields?.textColor?.value,
        backgroundColor: fields?.backgroundColor?.value,
        cardColor: fields?.cardColor?.value,
        fontFamily: fields?.fontFamily?.value,
        logoUrl: fields?.logoUrl?.value,
        senderName: fields?.senderName?.value,
        linkColor: fields?.linkColor?.value,
        linkUnderline: fields?.linkUnderline?.value,
        primaryColorSet: fields && fields.primaryColor?.source !== "default",
        fontFamilySet: fields && fields.fontFamily?.source !== "default",
        layoutBody: layout.data && layoutBody(layout.data.mjml, themeValues),
      }}
      themeAsk={themeAsk}
      themeFrame={
        access === "read"
          ? {
              whoChanges:
                "These are part of this workspace's Brand. A Manager or an Editor can change them.",
            }
          : { settings: <ThemeFrameSettings workspaceId={workspaceId} /> }
      }
      frame={
        frameParts && {
          parts: frameParts,
          edit: (
            <Link
              to="/w/$workspaceId/theme"
              params={{ workspaceId }}
              className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
            >
              Edit in Brand
            </Link>
          ),
        }
      }
      access={access}
      notice={
        dropped ? (
          <>
            <span role="status">
              Couldn't apply your last change; your email is saved as shown.
            </span>
            {notice && <> {notice}</>}
          </>
        ) : (
          notice
        )
      }
      locks={locks}
      onChange={(state) => {
        touch();
        setCurrent(state);
      }}
      chipLabel={chipLabel}
      undoBefore={undoBefore}
      preview={<PreviewPane workspaceId={workspaceId} template={template} locale={locale} />}
      inbox
      toolbarEnd={toolbarEnd?.(current)}
      uploadImage={async (file) =>
        (await call(api(workspaceId).v1.images.$post({ form: { file } }))).url
      }
    />
  );
}

/**
 * The designer's Saved sections for one email (docs/adr/0066): the Workspace's, counted with
 * this email wherever its design holds one synced, saved through the API, and edited on their
 * own page. Empty, and `loading`, until they've loaded.
 */
function useDesignerSections(
  workspaceId: string,
  template: string,
  design: BodyDesign,
  /** The language the email is open in: a section opened from it opens in the same. */
  locale: string,
): DesignerSections | undefined {
  const navigate = useNavigate();
  const sections = useQuery(sectionsQuery(workspaceId));
  const templates = useQuery(templatesQuery(workspaceId));
  const names = new Map(
    (templates.data?.templates ?? []).map((email) => [email.key, emailName(email)]),
  );
  const users = (section: SavedSection) => {
    const keys = new Set(section.usedIn.map((user) => user.template));
    if (syncedSections(design).includes(section.id)) keys.add(template);
    else keys.delete(template);
    return [...keys];
  };
  return {
    list: sections.data?.sections ?? [],
    loading: !sections.data && !sections.error,
    error: sections.error && !sections.data ? sections.error.message : undefined,
    usedIn: (section) => users(section).length,
    emailNames: (section) =>
      users(section).map((key) => names.get(key) ?? emailName({ key, name: null })),
    save: async (name, content) => {
      const saved = await call(api(workspaceId).v1.sections.$post({ json: { name, content } }));
      await queries.invalidateQueries({ queryKey: queryKeys.sections(workspaceId) });
      return saved;
    },
    edit: (section) =>
      void navigate({
        to: "/w/$workspaceId/sections/$sectionId",
        params: { workspaceId, sectionId: section.id },
        // In the language being written here: its text there isn't typed over the English.
        search: { from: template, ...(locale !== DEFAULT_LOCALE && { language: locale }) },
      }),
  };
}
