import {
  DEFAULT_LOCALE,
  DEFAULT_LOGO_WIDTH,
  MAX_BOX_HEIGHT,
  MIN_BOX_HEIGHT,
  DEFAULT_REPEAT_AS,
  DEFAULT_REPEAT_LIMIT,
  elementSlotOf,
  MAX_REPEAT_LIMIT,
  MAX_SOCIAL_ITEMS,
  MIN_SOCIAL_ITEMS,
  SOCIAL_NETWORK_NAMES,
  SOCIAL_NETWORKS,
  SOCIAL_NETWORKS_WITHOUT_ICONS,
  THEME_COLOURS,
  isThemeColour,
  isThemeImage,
  MAX_PARAGRAPH_SPACING,
  PARAGRAPH_SPACINGS,
  THEME_IMAGES,
  type DesignPhones,
  type Element,
  type SectionStyle,
  type ThemeColour,
  type ListVariable,
  type SocialItem,
  type SocialNetwork,
} from "@livery/contract";
import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LockIcon } from "@/components/icons";
import { DisclosureSummary } from "@/components/ui/disclosure";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label, Select } from "@/components/ui/input";
import {
  fieldToken,
  sentenceVariables,
  VariablePicker,
  variableName,
} from "@/components/variable-picker";
import { cn } from "@/lib/utils";
import { colourName } from "../theme-values.ts";
import { DEFAULT_FONT, fontName, INBOX_FONTS, isInboxFont } from "../fonts.ts";
import { cardFrame, type ThemeAsk, type DesignerAccess, type DesignTheme } from "./context.ts";
import {
  BLOCK_HELP,
  HTML_RUNS_CODE,
  TYPE_LABELS,
  holdsColumns,
  htmlDroppedByInboxes,
  htmlRunsCode,
  plainText,
  textIn,
  withoutLocale,
  type ElementTexts,
} from "./model.ts";
import { AskForColour, AskForFont, AskForLogo } from "./theme-ask.tsx";
import { ImageDrop, UPLOADED_IMAGE } from "./image-drop.tsx";
import { asImageAddress, asLink, linkProblem } from "./liquid-html.ts";
import type { InsertTarget } from "./rich-text.tsx";
// The rich editor (ADR 0043) and the one-line field whose details show as chips (a button's
// label), loaded as the canvas opens, not with every page.
import { ChipLineField, RichTextField } from "./rich-text-loader.tsx";

/**
 * Makes `target` the field the picker inserts into: the one used last (`focused`), or, until one
 * is, a text Element's editor.
 */
type Register = (target: InsertTarget, focused: boolean) => void;

/** An input or textarea as the picker's target: the token goes at its cursor. */
function fieldTarget(
  input: HTMLInputElement | HTMLTextAreaElement,
  set: (value: string) => void,
): InsertTarget {
  return {
    connected: () => input.isConnected,
    readOnly: () => input.readOnly,
    insert(token) {
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      set(input.value.slice(0, start) + token + input.value.slice(end));
      requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(start + token.length, start + token.length);
      });
    },
  };
}

export interface PropertiesProps {
  /** Variables in words with their sample ("First name · Ada"). */
  chipLabel?: (source: string) => string | undefined;
  element: Element | undefined;
  name: string | undefined;
  /**
   * Where the block is: at the email's top level (a Box there can be outside the card), and in
   * a Box (which frames the columns in it).
   */
  place?: { topLevel: boolean; inBox: boolean };
  access: DesignerAccess;
  /** For a block in a Locked one (a common email's): what its Lock means, under its name. */
  lockNote?: string;
  /** Beside its name: the caller's "⋯" menu for the block. */
  menu?: ReactNode;
  locale: string;
  texts: ElementTexts;
  inherited: ElementTexts;
  /** Element Slots Locked above this level: their text is read-only. */
  lockedSlots: ReadonlySet<string>;
  /**
   * Under an Element's text field: its caller's status and actions for that Slot, given what may
   * change in the designer as shown (a phone shows it with less than its caller gave).
   */
  slotStatus?: (slot: string, access: DesignerAccess) => ReactNode;
  variables: readonly string[];
  /** The lists a repeat here can go over. */
  lists: readonly ListVariable[];
  theme: DesignTheme;
  onText: (slot: string, value: string) => void;
  /** Replaces the Element with `next`; `run` merges a run of edits into one undo step. */
  onElement: (next: Element, run: string) => void;
  onDuplicate?: () => void;
  /** "Save as section" (docs/adr/0066); absent where sections aren't offered. */
  onSaveSection?: () => void;
  /** Uploads an image file, giving back its permanent URL (designer.tsx). */
  uploadImage?: (file: File) => Promise<string>;
  /** Where the Brand's logo and colour are asked for inline (designer.tsx). */
  themeAsk?: ThemeAsk;
  /** With nothing selected: the way to the email's background and card, under the prompt. */
  frameEntry?: ReactNode;
  /** With nothing selected: what the email is on phones (docs/adr/0109), and its change. */
  phones?: { value: DesignPhones; onChange?: (value: DesignPhones) => void };
}

/** The choices of what an email is on phones, as Properties names them. */
const PHONE_CHOICES: readonly (readonly [DesignPhones, string])[] = [
  ["fit", "Fit to the screen (default)"],
  ["keep", "Keep the design"],
];

/**
 * A button's colour: while the Brand has none of its own, the Brand colour asked for (`ask`),
 * until the person picks one for this button only; then, or with no `ask`, its colour field.
 */
function AskOrField({ ask, field }: { ask: ThemeAsk | undefined; field: ReactNode }) {
  const [onlyThis, setOnlyThis] = useState(false);
  return ask && !onlyThis ? <AskForColour ask={ask} onlyThis={() => setOnlyThis(true)} /> : field;
}

/**
 * The Element types whose panel has a text or a link to put a detail in. A Box, a row of
 * columns and a Social row have none a person would: no picker there.
 */
const TAKES_VARIABLES: ReadonlySet<Element["type"]> = new Set(["html", "text", "button", "image"]);

/** An image Livery stores (an upload), by its address: `…/images/<id>.png`. */
const UPLOADED = UPLOADED_IMAGE;

/** An image Element with no picture yet: its upload is on the canvas. */
export function noImageYet(src: string): boolean {
  const url = src.trim();
  return url === "" || url === "https://";
}

/** What the contract takes as an Element's colour: hex, hex with transparency, or none. */
const HEX = /^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|transparent)$/;
const COLOUR_PROBLEM = "Use a colour code like #1a73e8, #1a73e880 or transparent";
/** A repeat's name for its item, as the contract takes it. */
const LOOP_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
/**
 * Where classic Outlook for Windows shows a property differently (spec #50, "Works in every
 * inbox"): said under the field, in its words.
 */
const OUTLOOK = {
  corners: "Classic Outlook for Windows shows these corners square.",
  font: "Classic Outlook for Windows may show another font in its place.",
  gif: "Classic Outlook for Windows shows only a GIF's first frame.",
  seeThrough:
    "Classic Outlook for Windows doesn't draw see-through colours, so it shows none here.",
} as const;

/** Whether an image URL is a GIF's, by its extension. */
const isGif = (src: string | undefined) => /\.gif([?#]|$)/i.test(src?.trim() ?? "");

/** The corner note, once there are corners to round. */
const cornerNote = (radius: number | undefined) =>
  radius !== undefined && radius > 0 ? OUTLOOK.corners : undefined;

/** Whether a text Element's own text is Locked here (and so stays in the panel, read-only). */
function lockedText(props: PropertiesProps, element: Element): boolean {
  const slot = elementSlotOf(element);
  return slot !== undefined && props.lockedSlots.has(slot);
}

/** The selected Element's text, URLs, style and condition. */
export function Properties(props: PropertiesProps) {
  const { element, name, access, variables } = props;
  const target = useRef<InsertTarget | undefined>(undefined);

  if (!element || !name) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {access === "design"
            ? "Select a block to change it, or add one from Blocks."
            : access === "text"
              ? "Select a block to change its text."
              : "Select a block to see its settings."}
        </p>
        {props.frameEntry}
        {props.phones && (
          <SelectField
            label="On phones"
            tip="On screens under 480px. Fit to the screen shrinks text over 24px to two thirds and the space at the sides over 24px to 24px. Keep the design keeps every size and space as on a computer, for an email that must look the same everywhere; a text's own size on phones still applies."
            value={props.phones.value}
            disabled={!props.phones.onChange}
            options={PHONE_CHOICES}
            onChange={(value) => props.phones?.onChange?.(value as DesignPhones)}
          />
        )}
      </div>
    );
  }

  const register: Register = (next, focused) => {
    if (focused || !target.current) target.current = next;
  };

  /** Puts `{{ variable }}` at the cursor of the field used last (or the end of the Element's text). */
  function insert(variable: string) {
    const token = fieldToken(variable);
    const field = target.current?.connected() ? target.current : undefined;
    if (!field) {
      const slot = element && elementSlotOf(element);
      if (!slot || access === "read" || props.lockedSlots.has(slot)) return;
      props.onText(slot, (props.texts[slot]?.[props.locale] ?? "") + token);
      return;
    }
    if (field.readOnly()) return;
    field.insert(token);
  }

  const canEdit = access !== "read";
  // What the block is, and how it's changed, where its fields alone don't say.
  const help =
    element.type === "text"
      ? lockedText(props, element) || !canEdit
        ? undefined
        : "Click the text in the email and type to change it. Its formatting bar has bold, italic, links and the rest."
      : element.type === "button"
        ? "For an outline button, set the button colour to transparent and give it a border, under Advanced."
        : element.type === "repeat"
          ? `Shows its blocks once for each item of ${variableName(element.variable)}, and nothing when there are none.`
          : element.type === "conditional"
            ? "Shows its blocks only when the field below is filled in, or is exactly what you set, for the person getting the email."
            : BLOCK_HELP[element.type];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 items-start gap-2">
          {/* The "i" follows the name's last word, outside the heading: its name stays the block's. */}
          <div className="min-w-0 flex-1 pt-0.5">
            <h3 className="inline text-sm font-medium break-words">{name}</h3>
            {help && (
              <InfoTip about={TYPE_LABELS[element.type]} className="ml-1.5 -translate-y-px">
                {help}
              </InfoTip>
            )}
          </div>
          {props.menu}
        </div>
        {props.lockNote && (
          <p className="flex items-start gap-1.5 rounded-md bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
            <LockIcon aria-hidden className="mt-px size-3.5 shrink-0" />
            {props.lockNote}
          </p>
        )}
      </div>
      <Fields key={element.id} {...props} element={element} register={register} />
      {canEdit &&
        variables.length > 0 &&
        TAKES_VARIABLES.has(element.type) &&
        !(element.type === "text" && !lockedText(props, element)) && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <VariablePicker variables={variables} onInsert={insert} />
          </div>
        )}
      {access === "design" && (
        <div className="flex flex-wrap gap-1.5 border-t pt-3">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Duplicate ${name}`}
            onClick={props.onDuplicate}
          >
            Duplicate
          </Button>
          {props.onSaveSection && (
            <span className="inline-flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                aria-label={`Save ${name} as a section`}
                onClick={props.onSaveSection}
              >
                Save as section
              </Button>
              <InfoTip about="Save as section">
                Saves this block to add to any email, from Blocks › Sections. To save several
                together, Shift-click another block first.
              </InfoTip>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Fields({
  element,
  place,
  access,
  locale,
  texts,
  inherited,
  lockedSlots,
  slotStatus,
  variables,
  lists,
  theme,
  onText,
  onElement,
  register,
  uploadImage,
  themeAsk,
  chipLabel,
}: PropertiesProps & { element: Element; register: Register }) {
  const canDesign = access === "design";
  const slot = elementSlotOf(element);
  const style: Record<string, unknown> = ("style" in element && element.style) || {};
  // The widest a picture or a button can be: the email's own width, as its Brand sets it.
  const emailWidth = cardFrame(theme).width;
  // Each time a button's Height is set, its Space inside shows the room it now has.
  const [heightRun, setHeightRun] = useState(0);
  const [insideRun, setInsideRun] = useState(0);

  function setStyle(key: string, value: unknown) {
    const { [key]: _old, ...rest } = style;
    const next = value === undefined ? rest : { ...rest, [key]: value };
    const { style: _style, ...withoutStyle } = element as Element & { style?: unknown };
    onElement(
      (Object.keys(next).length === 0 ? withoutStyle : { ...withoutStyle, style: next }) as Element,
      `style:${key}`,
    );
  }

  function setProp(key: string, value: unknown) {
    const { [key]: _old, ...rest } = element as unknown as Record<string, unknown>;
    onElement((value === undefined ? rest : { ...rest, [key]: value }) as Element, `prop:${key}`);
  }

  // What a recipient in this locale gets while this level has none of its own.
  const shownFallback = slot
    ? (textIn(slot, locale, withoutLocale(texts, slot, locale), inherited) ?? "")
    : "";
  const textProps = slot && {
    // No language beside it: the toolbar's switcher says which one is open (docs/adr/0119).
    label: element.type === "image" ? "Image description" : (TEXT_LABELS[element.type] ?? "Text"),
    value: texts[slot]?.[locale] ?? "",
    readOnly: access === "read" || lockedSlots.has(slot),
    note: lockedSlots.has(slot) && !slotStatus ? "Your account locked this text." : undefined,
    onChange: (value: string) => onText(slot, value),
    register,
  };
  // English first (docs/adr/0119): publishing refuses a text another language has and English
  // lacks, so an image's description English doesn't have can't be started in another language.
  const englishFirst =
    element.type === "image" &&
    slot !== undefined &&
    locale !== DEFAULT_LOCALE &&
    !texts[slot]?.[locale] &&
    shownFallback === "";
  // A text Element's text is edited on the canvas, in place; here only when it can't change.
  const onCanvas = element.type === "text" && textProps && !textProps.readOnly;
  const textField =
    textProps &&
    (element.type === "html" ? (
      <HtmlField {...textProps} label="HTML" placeholder={shownFallback} />
    ) : onCanvas ? null : element.type === "text" ? (
      // The rich editor shows the inherited text's words while it's empty.
      <Suspense
        fallback={<div aria-busy="true" className="min-h-36 rounded-md border bg-muted/40" />}
      >
        <RichTextField
          {...textProps}
          chipLabel={chipLabel}
          placeholder={plainText(shownFallback)}
        />
      </Suspense>
    ) : element.type === "button" ? (
      // Its details as chips with their examples ("Get 15% off now"), never Liquid.
      <ChipTextField {...textProps} chipLabel={chipLabel} placeholder={shownFallback} />
    ) : (
      <TextField
        {...textProps}
        readOnly={textProps.readOnly || englishFirst}
        tip={
          englishFirst
            ? "Write the English image description first: every other language falls back to it."
            : undefined
        }
        placeholder={
          englishFirst
            ? "Write the English first"
            : shownFallback ||
              (element.type === "image" ? "Describe the image for people using screen readers" : "")
        }
      />
    ));
  const text = slot && (
    <>
      {textField}
      {slotStatus?.(slot, access)}
    </>
  );

  const align = (
    <SelectField
      label="Alignment"
      value={(style.align as string | undefined) ?? ""}
      disabled={!canDesign}
      options={[
        ["", "Default"],
        ["left", "Left"],
        ["center", "Centre"],
        ["right", "Right"],
      ]}
      onChange={(value) => setStyle("align", value || undefined)}
    />
  );
  const padding = (
    <PaddingField
      label={SPACE_AROUND}
      value={style.padding as string | undefined}
      placeholder="10px 25px"
      tip="The room between this block and the ones next to it. Its background colour fills it."
      readOnly={!canDesign}
      onCommit={(value) => setStyle("padding", value)}
    />
  );
  const background = (
    <ColourField
      label="Background colour"
      value={style.backgroundColor as string | undefined}
      theme={theme}
      readOnly={!canDesign}
      onCommit={(value) => setStyle("backgroundColor", value)}
    />
  );
  /** A colour that, left out, is `fallback`: one of the Brand's colours, or a colour of its own. */
  const colour = (key: string, label: string, fallback: string) => (
    <ColourField
      label={label}
      value={style[key] as string | undefined}
      theme={theme}
      fallback={fallback}
      readOnly={!canDesign}
      onCommit={(value) => setStyle(key, value)}
    />
  );

  switch (element.type) {
    case "logo": {
      const own = element.src !== undefined;
      return (
        <Stack>
          <SelectField
            label="Image"
            tip="Your Brand logo is the one on the Brand page: change it there and every email using it changes."
            value={own ? "own" : "theme"}
            disabled={!canDesign}
            options={[
              ["theme", "Your Brand logo"],
              ["own", "Another image"],
            ]}
            onChange={(value) =>
              setProp("src", value === "own" ? (element.src ?? "https://") : undefined)
            }
          />
          {!own &&
            (!theme.logoUrl && themeAsk && uploadImage && canDesign ? (
              <AskForLogo ask={themeAsk} upload={uploadImage} />
            ) : (
              !theme.logoUrl && (
                <Note>
                  Your Brand has no logo yet. Add one in Brand and it shows here and in every email
                  that uses it.
                </Note>
              )
            ))}
          {own && uploadImage && canDesign && (
            <ImageDrop
              src={noImageYet(element.src ?? "") ? "" : (element.src ?? "")}
              upload={uploadImage}
              onUploaded={(url) => setProp("src", url)}
            />
          )}
          {own && (
            <UrlField
              label="Image address"
              value={element.src ?? ""}
              required="An image needs its address."
              tip="Starting with https://"
              readOnly={!canDesign}
              onCommit={(value) => setProp("src", value)}
              register={register}
            />
          )}
          {isGif(own ? element.src : theme.logoUrl) && <Note>{OUTLOOK.gif}</Note>}
          <UrlField
            label="Link"
            link
            value={element.href ?? ""}
            tip="Where clicking the logo goes, such as your website. Leave empty for none."
            readOnly={!canDesign}
            onCommit={(value) => setProp("href", value || undefined)}
            register={register}
          />
          <SizeField
            label="Size"
            value={element.width}
            sizes={LOGO_SIZES}
            fallback="Medium (default)"
            defaultSize={DEFAULT_LOGO_WIDTH}
            min={1}
            max={emailWidth}
            readOnly={!canDesign}
            onCommit={(value) => setProp("width", value)}
          />
          {align}
          <MoreStyles>
            <TextField
              label="Image description"
              value={element.alt ?? ""}
              placeholder={theme.senderName || "Your company's name"}
              tip="What screen readers say, and what shows while images are off."
              readOnly={!canDesign}
              onChange={(value) => setProp("alt", value.trim() ? value.slice(0, 200) : undefined)}
            />
            {padding}
            {background}
          </MoreStyles>
        </Stack>
      );
    }
    case "html":
      return (
        <Stack>
          {text}
          <MoreStyles>
            {padding}
            {background}
          </MoreStyles>
        </Stack>
      );
    case "text":
      return (
        <Stack>
          {text}
          {element.style?.fontFamily === undefined &&
            theme.fontFamilySet === false &&
            themeAsk &&
            canDesign && <AskForFont ask={themeAsk} standard={DEFAULT_FONT} />}
          {/* Edited on the canvas, its alignment is the formatting bar's: one control for it. */}
          {!onCanvas && align}
          {colour("color", "Text colour", "theme.textColor")}
          <SizeField
            label="Text size"
            value={element.style?.fontSize}
            sizes={TEXT_SIZES}
            fallback="Normal (default)"
            defaultSize={16}
            min={8}
            max={72}
            readOnly={!canDesign}
            onCommit={(value) => setStyle("fontSize", value)}
          />
          <SizeField
            label="Paragraph spacing"
            value={element.style?.paragraphSpacing}
            sizes={PARAGRAPH_SPACING_NAMES}
            fallback="Standard"
            min={0}
            max={MAX_PARAGRAPH_SPACING}
            tip="The space between paragraphs. Standard also adds a little above the first and below the last. Tight and Roomy don't, so this text's Space around (under Advanced) is all the space around it."
            readOnly={!canDesign}
            onCommit={(value) => setStyle("paragraphSpacing", value)}
          />
          <MoreStyles>
            <Fieldset legend="Weight">
              <SelectField
                label="Weight of the whole text"
                tip="To make only a few words bold, select them in the email and press Bold on the formatting bar."
                value={
                  element.style?.fontWeight === undefined ? "" : String(element.style.fontWeight)
                }
                disabled={!canDesign}
                options={fontWeightOptions("Default (regular)")}
                onChange={(value) =>
                  setStyle("fontWeight", value === "" ? undefined : Number(value))
                }
              />
            </Fieldset>
            <Fieldset legend="Typography">
              <FontField
                label="Font"
                value={element.style?.fontFamily}
                themeFont={theme.fontFamily}
                readOnly={!canDesign}
                onCommit={(value) => setStyle("fontFamily", value)}
              />
              <SizeField
                label="Line spacing"
                value={element.style?.lineHeight}
                sizes={LINE_SPACINGS}
                fallback="Normal (default)"
                defaultSize={24}
                min={8}
                max={100}
                readOnly={!canDesign}
                onCommit={(value) => setStyle("lineHeight", value)}
              />
              <SizeField
                label="Letter spacing"
                value={element.style?.letterSpacing}
                sizes={LETTER_SPACINGS}
                fallback="Normal (default)"
                defaultSize={0}
                min={-2}
                max={10}
                decimals
                readOnly={!canDesign}
                onCommit={(value) => setStyle("letterSpacing", value)}
              />
              <SizeField
                label="Text size on phones"
                value={element.style?.phoneFontSize}
                sizes={TEXT_SIZES}
                fallback="Automatic (default)"
                min={8}
                max={72}
                tip="On screens under 480px. Automatic shrinks text over 24px to two thirds."
                readOnly={!canDesign}
                onCommit={(value) => setStyle("phoneFontSize", value)}
              />
            </Fieldset>
            <SelectField
              label="Links"
              tip="Whether this text's links are underlined. Brand's uses the Links settings on the Brand page, which also set their colour. Words you coloured keep their own colour."
              value={
                element.style?.linkUnderline === undefined
                  ? ""
                  : element.style.linkUnderline
                    ? "underline"
                    : "none"
              }
              disabled={!canDesign}
              options={[
                [
                  "",
                  theme.linkUnderline === "off" ? "Brand's (no underline)" : "Brand's (underlined)",
                ],
                ["none", "No underline"],
                ["underline", "Underline"],
              ]}
              onChange={(value) =>
                setStyle("linkUnderline", value === "" ? undefined : value === "underline")
              }
            />
            {padding}
            {background}
          </MoreStyles>
        </Stack>
      );
    case "button":
      return (
        <Stack>
          {text}
          <UrlField
            label="Link"
            link
            value={element.url}
            required="A button needs a link."
            placeholder="For example: https://stayline.example/hotel"
            note={
              element.url === "https://"
                ? "Type the address of the page the button opens."
                : undefined
            }
            readOnly={!canDesign}
            onCommit={(value) => setProp("url", value)}
            register={register}
          />
          {align}
          <ButtonWidthField
            style={element.style ?? {}}
            max={emailWidth}
            readOnly={!canDesign}
            onChange={(next) => onElement(withButtonStyle(element, next), "style:width")}
          />
          <ButtonHeightField
            // Space inside sets the same room: shown afresh after it.
            key={insideRun}
            innerPadding={element.style?.innerPadding}
            readOnly={!canDesign}
            onCommit={(value) => {
              setStyle("innerPadding", value);
              setHeightRun((run) => run + 1);
            }}
          />
          <AskOrField
            ask={
              (element.style?.buttonColor ?? "theme.primaryColor") === "theme.primaryColor" &&
              theme.primaryColorSet === false &&
              canDesign
                ? themeAsk
                : undefined
            }
            field={colour("buttonColor", "Button colour", "theme.primaryColor")}
          />
          {colour("textColor", "Label colour", "#ffffff")}
          <MoreStyles>
            <Fieldset legend="Corners and border">
              <SizeField
                label="Corners"
                value={element.style?.borderRadius}
                sizes={BUTTON_CORNERS}
                fallback="Slightly rounded (default)"
                defaultSize={3}
                min={0}
                max={100}
                note={cornerNote(element.style?.borderRadius ?? 3)}
                readOnly={!canDesign}
                onCommit={(value) => setStyle("borderRadius", value)}
              />
              <SizeField
                label="Border"
                value={element.style?.borderWidth}
                sizes={BORDER_WIDTHS}
                fallback={element.style?.borderColor ? "Thin (default)" : "None (default)"}
                defaultSize={element.style?.borderColor ? 1 : 0}
                min={0}
                max={10}
                readOnly={!canDesign}
                onCommit={(value) => setStyle("borderWidth", value)}
              />
              {hasBorder(element.style ?? {}) &&
                colour("borderColor", "Border colour", "theme.primaryColor")}
            </Fieldset>
            <Fieldset legend="Label">
              <FontField
                label="Font"
                value={element.style?.fontFamily}
                themeFont={theme.fontFamily}
                readOnly={!canDesign}
                onCommit={(value) => setStyle("fontFamily", value)}
              />
              <SizeField
                label="Text size"
                value={element.style?.fontSize}
                sizes={LABEL_SIZES}
                fallback="Normal (default)"
                defaultSize={13}
                min={8}
                max={72}
                readOnly={!canDesign}
                onCommit={(value) => setStyle("fontSize", value)}
              />
              <SelectField
                label="Weight"
                value={
                  element.style?.fontWeight === undefined ? "" : String(element.style.fontWeight)
                }
                disabled={!canDesign}
                options={fontWeightOptions("Regular")}
                onChange={(value) =>
                  setStyle("fontWeight", value === "" ? undefined : Number(value))
                }
              />
              <SizeField
                label="Letter spacing"
                value={element.style?.letterSpacing}
                sizes={LETTER_SPACINGS}
                fallback="Normal (default)"
                defaultSize={0}
                min={-2}
                max={10}
                decimals
                readOnly={!canDesign}
                onCommit={(value) => setStyle("letterSpacing", value)}
              />
              <PaddingField
                // Height sets the same room: shown afresh after it.
                key={heightRun}
                label={SPACE_INSIDE}
                value={element.style?.innerPadding}
                placeholder="10px 25px"
                tip="Between the label and the button's edge: it makes the button itself bigger."
                readOnly={!canDesign}
                onCommit={(value) => {
                  setStyle("innerPadding", value);
                  setInsideRun((run) => run + 1);
                }}
              />
            </Fieldset>
            {padding}
            {background}
          </MoreStyles>
        </Stack>
      );
    case "image": {
      const branded = isThemeImage(element.src);
      return (
        <Stack>
          <SelectField
            label="Image"
            tip={LOGO_TIP}
            value={branded ? "theme" : "own"}
            disabled={!canDesign}
            options={[
              ["own", "Another image"],
              ["theme", "Your Brand logo"],
            ]}
            onChange={(value) => setProp("src", value === "theme" ? THEME_IMAGES[0] : "https://")}
          />
          {branded && <BrandImageNote logo={theme.logoUrl} />}
          {!branded && uploadImage && canDesign && noImageYet(element.src) && (
            <p className="text-xs text-muted-foreground">
              Upload the image in the email on the left, or drop a file there.
            </p>
          )}
          {!branded && uploadImage && canDesign && !noImageYet(element.src) && (
            <ImageDrop
              src={element.src}
              upload={uploadImage}
              onUploaded={(url) => setProp("src", url)}
            />
          )}
          {!branded &&
            (() => {
              const field = (
                <UrlField
                  label="Image address"
                  value={element.src}
                  required="An image needs its address."
                  tip="Starting with https://"
                  readOnly={!canDesign}
                  onCommit={(value) => setProp("src", value)}
                  register={register}
                  problem={(value) =>
                    /^http:\/\//i.test(value) && !uploadImage
                      ? "Use an address starting with https://, since inboxes block http images."
                      : undefined
                  }
                />
              );
              // An uploaded image's address is Livery's own: out of sight unless asked for.
              if (!(uploadImage && canDesign)) return field;
              return (
                <AddressFold
                  // An upload folds it away again: made anew then, not as it's typed in.
                  key={String(UPLOADED.test(element.src))}
                  open={!UPLOADED.test(element.src)}
                >
                  {field}
                </AddressFold>
              );
            })()}
          {isGif(branded ? theme.logoUrl : element.src) && <Note>{OUTLOOK.gif}</Note>}
          {text}
          <UrlField
            label="Link"
            link
            value={element.href ?? ""}
            tip="Where clicking the image goes. Leave empty for none."
            readOnly={!canDesign}
            onCommit={(value) => setProp("href", value || undefined)}
            register={register}
          />
          <SizeField
            label="Size"
            value={element.width}
            sizes={IMAGE_SIZES}
            fallback="Full width (default)"
            min={1}
            max={emailWidth}
            readOnly={!canDesign}
            onCommit={(value) => setProp("width", value)}
          />
          {align}
          <MoreStyles>
            <SizeField
              label="Corners"
              value={element.style?.borderRadius}
              sizes={CORNERS}
              fallback="Square (default)"
              defaultSize={0}
              min={0}
              max={50}
              note={cornerNote(element.style?.borderRadius)}
              readOnly={!canDesign}
              onCommit={(value) => setStyle("borderRadius", value)}
            />
            {padding}
            {background}
          </MoreStyles>
        </Stack>
      );
    }
    case "divider":
      return (
        <Stack>
          {colour("color", "Colour", "theme.primaryColor")}
          <SizeField
            label="Thickness"
            value={element.style?.thickness}
            sizes={THICKNESSES}
            fallback="Thin (default)"
            defaultSize={1}
            min={1}
            max={10}
            readOnly={!canDesign}
            onCommit={(value) => setStyle("thickness", value)}
          />
          <SelectField
            label="Line"
            value={element.style?.lineStyle ?? "solid"}
            disabled={!canDesign}
            options={[
              ["solid", "Solid"],
              ["dashed", "Dashed"],
              ["dotted", "Dotted"],
            ]}
            onChange={(value) => setStyle("lineStyle", value === "solid" ? undefined : value)}
          />
          <MoreStyles>
            {padding}
            {background}
          </MoreStyles>
        </Stack>
      );
    case "social":
      return (
        <Stack>
          <SocialItems
            items={element.items}
            readOnly={!canDesign}
            register={register}
            upload={canDesign ? uploadImage : undefined}
            onChange={(items, run) => onElement({ ...element, items }, run)}
          />
          {align}
          <Fieldset legend="Icons">
            <SizeField
              label="Icon size"
              value={element.style?.iconSize}
              sizes={ICON_SIZES}
              fallback="Medium (default)"
              defaultSize={20}
              min={12}
              max={64}
              readOnly={!canDesign}
              onCommit={(value) => setStyle("iconSize", value)}
            />
            <SizeField
              label="Space around each icon"
              value={element.style?.iconPadding}
              sizes={ICON_SPACES}
              fallback="Normal (default)"
              defaultSize={4}
              min={0}
              max={40}
              readOnly={!canDesign}
              onCommit={(value) => setStyle("iconPadding", value)}
            />
            <ColourField
              label="Icon colour"
              value={element.style?.iconColor}
              theme={theme}
              none="Their own"
              tip="Behind each icon's white mark."
              readOnly={!canDesign}
              onCommit={(value) => setStyle("iconColor", value)}
            />
          </Fieldset>
          <MoreStyles>
            {padding}
            {background}
          </MoreStyles>
        </Stack>
      );
    case "repeat": {
      const paths = lists.map((list) => list.path);
      const choices = paths.includes(element.variable) ? paths : [element.variable, ...paths];
      return (
        <Stack>
          <SelectField
            label="List"
            value={element.variable}
            disabled={!canDesign}
            options={choices.map((choice) => [choice, variableName(choice)])}
            onChange={(next) => onElement({ ...element, variable: next }, "repeat")}
          />
          <PatternField
            label="Name for each item"
            value={element.as}
            placeholder={DEFAULT_REPEAT_AS}
            pattern={LOOP_NAME}
            problem="Letters, digits and underscores, starting with a letter"
            readOnly={!canDesign}
            onCommit={(value) => {
              const { as: _as, ...rest } = element;
              onElement(value === undefined ? rest : { ...rest, as: value }, "prop:as");
            }}
          />
          <NumberField
            label="Show at most"
            value={element.limit}
            min={1}
            max={MAX_REPEAT_LIMIT}
            placeholder={String(DEFAULT_REPEAT_LIMIT)}
            readOnly={!canDesign}
            onCommit={(value) => setProp("limit", value)}
          />
        </Stack>
      );
    }
    case "spacer":
      return (
        <Stack>
          <SizeField
            label="Height"
            value={element.height}
            sizes={SPACER_HEIGHTS}
            min={1}
            max={200}
            readOnly={!canDesign}
            onCommit={(value) => value !== undefined && setProp("height", value)}
          />
        </Stack>
      );
    case "section": {
      const look = lookFields({
        look: element.style ?? {},
        set: setStyle,
        words: BOX_WORDS,
        // A picture behind columns runs from edge to edge of the email (docs/adr/0091).
        edgeToEdge: holdsColumns(element),
        theme,
        readOnly: !canDesign,
        register,
        upload: uploadImage,
      });
      const boxStyle = element.style ?? {};
      // A Box holding columns is as tall as its rows (docs/adr/0102): no height is offered.
      const sizable = !holdsColumns(element);
      // A Box's own look with a height and its content position set (or both taken away) at once.
      const setHeight = (height: number | undefined, position?: string) => {
        const { height: _height, verticalAlign: _position, ...rest } = boxStyle;
        const next = {
          ...rest,
          ...(height !== undefined && { height }),
          ...(height !== undefined && position !== undefined && { verticalAlign: position }),
        };
        const { style: _style, ...bare } = element;
        onElement(
          (Object.keys(next).length === 0 ? bare : { ...bare, style: next }) as Element,
          "style:height",
        );
      };
      const heightFields = sizable && (
        <>
          <SizeField
            label="Height"
            value={boxStyle.height}
            sizes={[]}
            fallback="Fit content (default)"
            min={MIN_BOX_HEIGHT}
            max={MAX_BOX_HEIGHT}
            tip="How tall the box is, from its top edge to its bottom one. Its blocks sit at its content position, and words that need more room make it taller: nothing is cut off."
            readOnly={!canDesign}
            // A height given at first puts the blocks in the middle, as a banner has them.
            onCommit={(value) =>
              setHeight(
                value,
                boxStyle.height === undefined && boxStyle.verticalAlign === undefined
                  ? "middle"
                  : boxStyle.verticalAlign,
              )
            }
          />
          {boxStyle.height !== undefined && (
            <SelectField
              label="Content position"
              value={boxStyle.verticalAlign ?? "top"}
              disabled={!canDesign}
              tip="Where the box's blocks sit in its height: at its top, in its middle or at its bottom. Classic Outlook for Windows puts them there too."
              options={[
                ["top", "Top"],
                ["middle", "Middle"],
                ["bottom", "Bottom"],
              ]}
              onChange={(value) => setHeight(boxStyle.height, value)}
            />
          )}
        </>
      );
      // Beside its picture, where a banner is made; else under Advanced, unless it has one.
      const heightUpFront =
        (boxStyle.backgroundImage ?? "").trim() !== "" || boxStyle.height !== undefined;
      return (
        <Stack>
          <Fieldset legend="Background">{look.background}</Fieldset>
          {heightUpFront && heightFields}
          {look.padding}
          <Fieldset legend="Corners and border">{look.frame}</Fieldset>
          {/* Only a Box at the email's top level can be outside the card (docs/adr/0090). */}
          {place?.topLevel && (
            <CheckField
              label="Outside the card"
              checked={element.outside ?? false}
              disabled={!canDesign}
              tip="Shows this box on the page background instead of on the card. The card ends above it and starts again below it: use it for a line under the card, such as an unsubscribe link, or for a header above it."
              onChange={(value) => setProp("outside", value || undefined)}
            />
          )}
          {(look.margin || (sizable && !heightUpFront)) && (
            <MoreStyles>
              {!heightUpFront && heightFields}
              {look.margin}
            </MoreStyles>
          )}
        </Stack>
      );
    }
    case "columns": {
      const count = element.children.length;
      const { widths: _widths, fit: _fit, ...equal } = element;
      const row: SectionStyle = element.style?.row ?? {};
      // The row's look is a style inside the columns' own: each of its fields is an edit.
      const setRow = (key: string, value: unknown) => {
        const { [key]: _old, ...rest } = row as Record<string, unknown>;
        const next = value === undefined ? rest : { ...rest, [key]: value };
        const { row: _row, ...others } = style;
        const styled = Object.keys(next).length === 0 ? others : { ...others, row: next };
        const { style: _style, ...bare } = element;
        onElement(
          Object.keys(styled).length === 0 ? bare : { ...bare, style: styled },
          `style:row.${key}`,
        );
      };
      const look = lookFields({
        look: row,
        set: setRow,
        words: ROW_WORDS,
        edgeToEdge: true,
        theme,
        readOnly: !canDesign,
        register,
        upload: uploadImage,
      });
      return (
        <Stack>
          <SelectField
            label="Columns"
            value={String(count)}
            disabled={!canDesign}
            options={[
              ["2", "2"],
              ["3", "3"],
              ["4", "4"],
            ]}
            onChange={(value) => {
              const next = Number(value);
              const columns = element.children;
              // Fewer columns: the last column's Elements join the one before it. Widths for
              // another number of columns don't fit: they start equal.
              const children =
                next >= columns.length
                  ? [...columns, ...Array.from({ length: next - columns.length }, () => [])]
                  : [...columns.slice(0, next - 1), columns.slice(next - 1).flat()];
              // Fitted to their content, they stay fitted: that's for any number of columns.
              onElement({ ...equal, ...(element.fit && { fit: true }), children }, "prop:columns");
            }}
          />
          <ColumnWidths
            // Another number of columns offers other presets.
            key={count}
            count={count}
            widths={element.widths}
            fit={element.fit ?? false}
            readOnly={!canDesign}
            onChange={(widths) =>
              onElement(
                widths === "fit" ? { ...equal, fit: true } : widths ? { ...equal, widths } : equal,
                "prop:widths",
              )
            }
          />
          <SelectField
            label="Vertical alignment"
            value={element.style?.verticalAlign ?? "top"}
            disabled={!canDesign}
            options={[
              ["top", "Top"],
              ["middle", "Middle"],
              ["bottom", "Bottom"],
            ]}
            onChange={(value) => setStyle("verticalAlign", value === "top" ? undefined : value)}
          />
          {/* Fitted to their content, they're side by side on every screen already. */}
          {!element.fit && (
            <CheckField
              label="Keep side by side on phones"
              checked={element.keepSideBySide ?? false}
              disabled={!canDesign}
              tip="Off, the columns stack on a phone, one under the other. On, they stay at their widths on every screen: keep what's in them short."
              onChange={(value) => setProp("keepSideBySide", value || undefined)}
            />
          )}
          {place?.inBox ? (
            // In a Box, the Box is the frame: the row has a colour and padding of its own.
            <Fieldset legend="Row">
              {look.colour}
              {look.padding}
              <p className="text-xs text-muted-foreground">
                This row is in a box: the box sets its corners, its border and the space at its
                sides.
              </p>
            </Fieldset>
          ) : (
            <Fieldset legend="Row">{look.background}</Fieldset>
          )}
          <MoreStyles>
            {!place?.inBox && (
              <>
                <Fieldset legend="Row corners and border">{look.frame}</Fieldset>
                {look.padding}
                {look.margin}
              </>
            )}
            <Fieldset legend="Each column">
              <PaddingField
                label="Space inside each column"
                value={element.style?.padding}
                placeholder="0px"
                tip="The space around what's in each column. Columns side by side add theirs together: 8 px left and right makes a 16 px gap between them."
                readOnly={!canDesign}
                onCommit={(value) => setStyle("padding", value)}
              />
              <ColourField
                label="Column background"
                value={element.style?.backgroundColor}
                theme={theme}
                tip="Fills each column on its own, so a shorter column ends early. For one even colour behind all the columns, use Row background."
                readOnly={!canDesign}
                onCommit={(value) => setStyle("backgroundColor", value)}
              />
            </Fieldset>
          </MoreStyles>
        </Stack>
      );
    }
    // A synced section is changed on its own page (sections.tsx).
    case "synced":
      return null;
    case "conditional":
      break;
  }
  const { variable, equals } = element.condition;
  // The fields a sentence could say, as Insert a field lists them; and the one it tests now.
  const offered = sentenceVariables(variables);
  const choices = offered.includes(variable) ? offered : [variable, ...offered];
  return (
    <Stack>
      <SelectField
        label="Field"
        value={variable}
        disabled={!canDesign}
        options={choices.map((choice) => [choice, variableName(choice)])}
        onChange={(next) =>
          onElement({ ...element, condition: { ...element.condition, variable: next } }, "if")
        }
      />
      <SelectField
        label="Show when"
        value={equals === undefined ? "set" : "equals"}
        disabled={!canDesign}
        options={[
          ["set", "it's filled in"],
          ["equals", "it is exactly"],
        ]}
        onChange={(next) =>
          onElement(
            {
              ...element,
              condition: next === "set" ? { variable } : { variable, equals: equals ?? "" },
            },
            "if",
          )
        }
      />
      {equals !== undefined && (
        <>
          <SelectField
            label="Compare as"
            value={typeof equals}
            disabled={!canDesign}
            options={[
              ["string", "text"],
              ["number", "a number"],
              ["boolean", "true or false"],
            ]}
            onChange={(next) =>
              onElement(
                { ...element, condition: { variable, equals: convertEquals(equals, next) } },
                "if",
              )
            }
          />
          {typeof equals === "boolean" ? (
            <SelectField
              label="Value"
              value={String(equals)}
              disabled={!canDesign}
              options={[
                ["true", "true"],
                ["false", "false"],
              ]}
              onChange={(next) =>
                onElement({ ...element, condition: { variable, equals: next === "true" } }, "if")
              }
            />
          ) : typeof equals === "number" ? (
            <PatternField
              label="Value"
              value={String(equals)}
              placeholder="0"
              pattern={NUMBER}
              problem="Use a number, like 3 or 2.5."
              readOnly={!canDesign}
              onCommit={(next) =>
                onElement(
                  { ...element, condition: { variable, equals: Number(next ?? "0") } },
                  "if:value",
                )
              }
            />
          ) : (
            <TextField
              label="Value"
              value={equals}
              placeholder=""
              readOnly={!canDesign}
              // Liquid can't compare with these, so publish refuses them: they aren't typed.
              note='No double quotes ("), backslashes (\) or line breaks.'
              onChange={(next) =>
                onElement(
                  {
                    ...element,
                    condition: { variable, equals: next.replaceAll(/["\\\r\n]/g, "") },
                  },
                  "if:value",
                )
              }
            />
          )}
        </>
      )}
    </Stack>
  );
}

/**
 * What a Box's look, and a columns Element's row look, are called and explained with: the same
 * fields in the same order, so the two read the same (docs/adr/0091).
 */
/**
 * The one pair of words for a block's room: inside it (between its edge and what it holds) and
 * around it (between it and the blocks next to it).
 */
const SPACE_INSIDE = "Space inside";
const SPACE_AROUND = "Space around";

/** Whether a look draws a border: a width of its own, or (with none) a colour, which draws a thin one. */
function hasBorder(style: { borderWidth?: number; borderColor?: string }): boolean {
  return style.borderWidth === undefined ? style.borderColor !== undefined : style.borderWidth > 0;
}

interface LookWords {
  image: string;
  address: string;
  /** Behind the address's "i": what shows over the picture. */
  over: string;
  fit: string;
  position: string;
  colour: string;
  /** Behind the colour's "i" while there's no picture. */
  colourTip?: string;
  corners: string;
  /** Behind the corners' "i": what rounding does, and where Outlook doesn't. */
  cornersTip: string;
  borderColour: string;
  border: string;
  padding: string;
  paddingTip: string;
  margin: string;
  marginTip: string;
  /** Behind the picture's "i" where it runs from edge to edge. */
  edgeToEdge: string;
}

const BOX_WORDS: LookWords = {
  image: "Background image",
  address: "Background image address",
  over: "An https address. Its blocks show over it.",
  fit: "Image fit",
  position: "Image position",
  colour: "Background colour",
  corners: "Corners",
  cornersTip:
    "Rounds the box's corners, and what's at its edges with them: a full-width button or image at its top or bottom is rounded too. Classic Outlook for Windows shows the corners square.",
  borderColour: "Border colour",
  border: "Border",
  padding: SPACE_INSIDE,
  paddingTip: "Between the box's edge and its blocks, inside its background and border.",
  margin: "Space at the sides",
  marginTip:
    "Left and right of the box, where the email's own background shows around it, for example to inset a photo in the card.",
  edgeToEdge:
    "With columns inside, a background image runs from edge to edge of the email, so the box has no space at its sides then.",
};

const ROW_WORDS: LookWords = {
  image: "Row background image",
  address: "Row background image address",
  over: "An https address. The columns show over it.",
  fit: "Row image fit",
  position: "Row image position",
  colour: "Row background",
  colourTip:
    "One colour behind all the columns, so a shorter column leaves no gap. To fill each column on its own, use Column background, under Advanced.",
  corners: "Row corners",
  cornersTip: "Rounds the row's corners. Classic Outlook for Windows shows them square.",
  borderColour: "Row border colour",
  border: "Row border",
  padding: "Space inside the row",
  paddingTip: "Between the row's edge and its columns, inside its background and border.",
  margin: "Space at the row's sides",
  marginTip: "Left and right of the row, where the card shows beside it.",
  edgeToEdge:
    "A background image runs from edge to edge of the email, so the row has no space at its sides then.",
};

/**
 * A Box's or a row's background picture: None, a picture of its own, or the Brand's logo. What's
 * chosen is the person's choice, kept while its address is cleared, typed again or pasted: an
 * empty address is no picture yet (nothing is drawn). Only None takes the picture away.
 */
function BackgroundPicture({
  look,
  set,
  words,
  edgeToEdge,
  theme,
  readOnly,
  register,
  upload,
}: {
  look: SectionStyle;
  set: (key: string, value: unknown) => void;
  words: LookWords;
  edgeToEdge: boolean;
  theme: DesignTheme;
  readOnly: boolean;
  register: Register;
  upload?: (file: File) => Promise<string>;
}) {
  const image = look.backgroundImage ?? "";
  const pictured = image.trim() !== "";
  const branded = isThemeImage(image);
  const [mode, setMode] = useState<"none" | "own" | "theme">(
    branded ? "theme" : pictured ? "own" : "none",
  );
  // Set elsewhere (Undo, another field): a picture there says which it is; none leaves the choice.
  const [seen, setSeen] = useState(image);
  if (image !== seen) {
    setSeen(image);
    if (pictured) setMode(branded ? "theme" : "own");
    else if (mode === "theme") setMode("none");
  }
  return (
    <>
      <SelectField
        label={words.image}
        tip={edgeToEdge ? `${LOGO_TIP} ${words.edgeToEdge}` : LOGO_TIP}
        value={mode}
        disabled={readOnly}
        options={[
          ["none", "None"],
          ["own", "Another image"],
          ["theme", "Your Brand logo"],
        ]}
        onChange={(value) => {
          const next = value === "theme" ? "theme" : value === "own" ? "own" : "none";
          setMode(next);
          set(
            "backgroundImage",
            next === "theme" ? THEME_IMAGES[0] : next === "own" ? "https://" : undefined,
          );
        }}
      />
      {mode === "theme" && <BrandImageNote logo={theme.logoUrl} />}
      {mode === "own" &&
        (() => {
          const address = (
            <UrlField
              label={words.address}
              value={image}
              tip={words.over}
              readOnly={readOnly}
              onCommit={(value) => set("backgroundImage", value || undefined)}
              register={register}
            />
          );
          if (!upload || readOnly) return address;
          // As an Image's picture: uploaded here, its address out of sight unless asked for.
          return (
            <>
              <ImageDrop
                src={noImageYet(image) ? "" : image}
                upload={upload}
                onUploaded={(url) => set("backgroundImage", url)}
              />
              <AddressFold
                // An upload folds it away again: made anew then, not as it's typed in.
                key={String(UPLOADED.test(image))}
                open={!(UPLOADED.test(image) || noImageYet(image))}
              >
                {address}
              </AddressFold>
            </>
          );
        })()}
      {mode !== "none" && (
        <>
          <SelectField
            label={words.fit}
            value={look.backgroundSize ?? "cover"}
            disabled={readOnly}
            options={[
              ["cover", "Cover"],
              ["contain", "Contain"],
              ["auto", "Original size"],
            ]}
            onChange={(value) => set("backgroundSize", value === "cover" ? undefined : value)}
          />
          <SelectField
            label={words.position}
            value={look.backgroundPosition ?? "center"}
            disabled={readOnly}
            options={[
              ["center", "Centre"],
              ["top", "Top"],
              ["bottom", "Bottom"],
            ]}
            onChange={(value) => set("backgroundPosition", value === "center" ? undefined : value)}
          />
        </>
      )}
    </>
  );
}

/**
 * "Use an image address instead", folding a picture's address away: open as it first shows when
 * `open` (an address typed by hand), and then as the person leaves it, whatever the address
 * becomes while they edit it. Its caller makes it anew once a picture is uploaded.
 */
function AddressFold({ open, children }: { open: boolean; children: ReactNode }) {
  const [first] = useState(open);
  return (
    <details className="text-xs" open={first || undefined}>
      <DisclosureSummary className="text-primary hover:text-primary hover:underline">
        Use an image address instead
      </DisclosureSummary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

/**
 * The fields of a Box's look (`SectionStyle`), which a columns Element's row look shares: its
 * background (a picture, a colour), its corners and border, its padding and its side margin.
 * `edgeToEdge`: with a picture it has no side margin (a Box holding columns, a row), so the
 * margin isn't offered then.
 */
function lookFields({
  look,
  set,
  words,
  edgeToEdge,
  theme,
  readOnly,
  register,
  upload,
}: {
  look: SectionStyle;
  set: (key: string, value: unknown) => void;
  words: LookWords;
  edgeToEdge: boolean;
  theme: DesignTheme;
  readOnly: boolean;
  register: Register;
  /** Uploads a picture for the background; absent where uploads aren't offered. */
  upload?: (file: File) => Promise<string>;
}): Record<"background" | "colour" | "frame" | "padding" | "margin", ReactNode> {
  const image = look.backgroundImage ?? "";
  const pictured = image.trim() !== "";
  const colour = (
    <ColourField
      label={words.colour}
      value={look.backgroundColor}
      theme={theme}
      tip={
        pictured
          ? "Shown while the image loads, and where mail apps don't show images."
          : words.colourTip
      }
      readOnly={readOnly}
      onCommit={(value) => set("backgroundColor", value)}
    />
  );
  const background = (
    <>
      <BackgroundPicture
        look={look}
        set={set}
        words={words}
        edgeToEdge={edgeToEdge}
        theme={theme}
        readOnly={readOnly}
        register={register}
        upload={upload}
      />
      {colour}
    </>
  );
  const frame = (
    <>
      <SizeField
        label={words.corners}
        value={look.borderRadius}
        sizes={CORNERS}
        fallback="Square (default)"
        defaultSize={0}
        min={0}
        max={50}
        tip={words.cornersTip}
        readOnly={readOnly}
        onCommit={(value) => set("borderRadius", value)}
      />
      <SizeField
        label={words.border}
        value={look.borderWidth}
        sizes={BORDER_WIDTHS}
        fallback={look.borderColor ? "Thin (default)" : "None (default)"}
        defaultSize={look.borderColor ? 1 : 0}
        min={0}
        max={10}
        readOnly={readOnly}
        onCommit={(value) => set("borderWidth", value)}
      />
      {/* A border's colour is a border's: shown once there's one to colour. */}
      {hasBorder(look) && (
        <ColourField
          label={words.borderColour}
          value={look.borderColor}
          theme={theme}
          fallback="theme.primaryColor"
          readOnly={readOnly}
          onCommit={(value) => set("borderColor", value)}
        />
      )}
    </>
  );
  const padding = (
    <PaddingField
      label={words.padding}
      value={look.padding}
      placeholder="0px"
      tip={words.paddingTip}
      readOnly={readOnly}
      onCommit={(value) => set("padding", value)}
    />
  );
  // Edge to edge, there's no margin to set.
  const margin =
    edgeToEdge && pictured ? null : (
      <SizeField
        label={words.margin}
        value={look.margin}
        sizes={MARGINS}
        fallback={pictured ? "None (default)" : "Automatic (default)"}
        defaultSize={pictured ? 0 : undefined}
        min={0}
        max={60}
        tip={words.marginTip}
        readOnly={readOnly}
        onCommit={(value) => set("margin", value)}
      />
    );
  return { background, colour, frame, padding, margin };
}

const NUMBER = /^-?\d+(\.\d+)?$/;

/** The weights text and labels take, after what an unset one is (`unset`). */
function fontWeightOptions(unset: string): [string, string][] {
  return [
    ["", unset],
    ["300", "Light"],
    ["400", "Regular"],
    ["500", "Medium"],
    ["600", "Semibold"],
    ["700", "Bold"],
  ];
}

/** A condition's value as another kind: text compares as text, a number as a number. */
function convertEquals(equals: string | number | boolean, kind: string): string | number | boolean {
  if (kind === "number") {
    const number = Number(equals);
    return typeof equals !== "boolean" && Number.isFinite(number) ? number : 0;
  }
  if (kind === "boolean") return equals === true || equals === "true";
  return String(equals);
}

const TEXT_LABELS: Partial<Record<Element["type"], string>> = {
  html: "HTML",
  text: "Text",
  button: "Button label",
  image: "Image description",
};

/** A note under a field, such as where classic Outlook shows it differently. */
function Note({ children }: { children: ReactNode }) {
  return <p className="-mt-1 text-xs text-muted-foreground">{children}</p>;
}

/** Where "Your logo" comes from, behind the "i" of a field that offers it. */
const LOGO_TIP =
  "Your Brand logo is the one on the Brand page: change it there and this changes too.";

/** Under a picture that is the Brand's logo while the Brand has none: nothing shows yet. */
function BrandImageNote({ logo }: { logo: string | undefined }) {
  if (logo) return null;
  return <Note>Your Brand has no logo yet, so nothing shows here. Add one in Brand.</Note>;
}

/** Words as a list: "a, b and c". */
function listed(words: readonly string[]): string {
  return words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)!}`;
}

function Stack({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-3">{children}</div>;
}

/** Fields that go together, under a name a screen reader says with each of them. */
/** Whether "Advanced" is open: it stays as the person left it, block to block. */
let moreStylesOpen = false;

/** Spacing, borders and fine typography, folded under the basic fields. */
function MoreStyles({ children }: { children: ReactNode }) {
  return (
    <details
      open={moreStylesOpen || undefined}
      onToggle={(event) => {
        moreStylesOpen = event.currentTarget.open;
      }}
      className="group border-t pt-3"
    >
      <DisclosureSummary className="text-xs font-medium">Advanced</DisclosureSummary>
      <div className="mt-3 flex flex-col gap-4">{children}</div>
    </details>
  );
}

function Fieldset({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 border-t pt-3">
      <legend className="float-left mb-0 w-full text-xs font-medium text-muted-foreground">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}

/**
 * A field under its name. What explains it (`tip`) is behind an "i" beside the name; what a
 * person has to know as things are (`note`: a mail app that shows it differently, a Lock) and
 * what's wrong with it (`error`) are under it.
 */
function FieldShell({
  id,
  label,
  tip,
  note,
  error,
  children,
}: {
  id: string;
  label: string;
  tip?: string;
  note?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <FieldName tip={tip} label={label}>
        <Label id={`${id}-label`} htmlFor={id} className="text-xs">
          {label}
        </Label>
      </FieldName>
      {children}
      {error && (
        <p id={`${id}-problem`} className="text-xs text-destructive">
          {error}
        </p>
      )}
      {note && !error && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/** A field's name with its help, if it has any, behind an "i" right after it. */
function FieldName({ label, tip, children }: { label: string; tip?: string; children: ReactNode }) {
  if (!tip) return <>{children}</>;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {children}
      <InfoTip about={label}>{tip}</InfoTip>
    </div>
  );
}

function TextField({
  label,
  value,
  placeholder,
  readOnly,
  tip,
  note,
  onChange,
  register,
}: {
  label: string;
  value: string;
  placeholder: string;
  readOnly: boolean;
  tip?: string;
  note?: string;
  onChange: (value: string) => void;
  register?: Register;
}) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} tip={tip} note={note}>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        readOnly={readOnly}
        spellCheck={false}
        className="h-8"
        onChange={(event) => onChange(event.target.value)}
        onFocus={(event) => register?.(fieldTarget(event.currentTarget, onChange), true)}
      />
    </FieldShell>
  );
}

/** `TextField` for words that print details (a button's label): each detail a chip, as the subject's. */
function ChipTextField({
  label,
  value,
  placeholder,
  readOnly,
  note,
  chipLabel,
  onChange,
  register,
}: {
  label: string;
  value: string;
  placeholder: string;
  readOnly: boolean;
  note?: string;
  chipLabel?: (source: string) => string | undefined;
  onChange: (value: string) => void;
  register?: Register;
}) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} note={note}>
      <Suspense fallback={<div aria-busy="true" className="h-9 rounded-md border" />}>
        <ChipLineField
          id={id}
          labelId={`${id}-label`}
          value={value}
          placeholder={placeholder}
          readOnly={readOnly}
          chipLabel={chipLabel}
          onChange={onChange}
          register={(target, focused) => register?.(target, focused)}
        />
      </Suspense>
    </FieldShell>
  );
}

/**
 * An html Element's HTML, as code: sent as written, so it says at once when it holds something
 * that would run (which isn't saved).
 */
function HtmlField({
  label,
  value,
  placeholder,
  readOnly,
  note,
  onChange,
  register,
}: {
  label: string;
  value: string;
  placeholder: string;
  readOnly: boolean;
  note?: string;
  onChange: (value: string) => void;
  register?: Register;
}) {
  const id = useId();
  const runs = htmlRunsCode(value);
  const dropped = htmlDroppedByInboxes(value);
  return (
    <FieldShell
      id={id}
      label={label}
      tip="Sent as you write it. Fields go in with Insert a field, below."
      note={
        dropped.length > 0
          ? `Some inboxes don't show ${listed(dropped)} here. The preview's warnings say what to use instead.`
          : note
      }
      error={runs ? HTML_RUNS_CODE : undefined}
    >
      <textarea
        id={id}
        value={value}
        placeholder={placeholder || "<p>Your HTML here.</p>"}
        readOnly={readOnly}
        spellCheck={false}
        rows={10}
        aria-invalid={runs || undefined}
        className={cn(
          "min-h-40 w-full resize-y rounded-md border bg-background px-2.5 py-2 font-mono text-xs leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/70",
          runs && "border-destructive",
        )}
        onChange={(event) => onChange(event.target.value)}
        onFocus={(event) => register?.(fieldTarget(event.currentTarget, onChange), true)}
      />
    </FieldShell>
  );
}

/** What the designer calls each of the Brand's colours. */
export const THEME_COLOUR_NAMES: Record<ThemeColour, string> = {
  "theme.primaryColor": "Primary",
  "theme.textColor": "Text",
  "theme.backgroundColor": "Background",
  "theme.cardColor": "Card",
};

/** A Brand colour's value now, from the Theme the designer draws with. */
export function themeColourValue(colour: ThemeColour, theme: DesignTheme): string | undefined {
  if (colour === "theme.primaryColor") return theme.primaryColor;
  if (colour === "theme.textColor") return theme.textColor;
  if (colour === "theme.cardColor") return theme.cardColor;
  return theme.backgroundColor;
}

/**
 * An Element's colour: one of the Brand's (bound to it, so a Brand change reaches it), one of its
 * own, or none (`fallback`: what it is then, a Brand colour or a fixed one, or `none`'s words).
 * Shown as a swatch and in words; opened, the Brand's colours and a colour of its own.
 */
function ColourField({
  label,
  value,
  theme,
  fallback,
  none = "None",
  tip,
  readOnly,
  onCommit,
}: {
  label: string;
  value: string | undefined;
  theme: DesignTheme;
  fallback?: string;
  /** What no colour means when there's no `fallback`. */
  none?: string;
  tip?: string;
  readOnly: boolean;
  onCommit: (value: string | undefined) => void;
}) {
  const id = useId();
  const [open, setOpenState] = useState(false);
  // One colour open at a time: opening this one folds the one open before.
  const setOpen = (next: boolean) => {
    if (next) window.dispatchEvent(new CustomEvent(COLOUR_OPENED, { detail: id }));
    setOpenState(next);
  };
  useEffect(() => {
    if (!open) return undefined;
    const fold = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id) setOpenState(false);
    };
    window.addEventListener(COLOUR_OPENED, fold);
    return () => window.removeEventListener(COLOUR_OPENED, fold);
  }, [open, id]);
  const [draft, setDraft] = useState(value && !isThemeColour(value) ? value : "");
  const shownOf = (colour: string | undefined) =>
    colour && isThemeColour(colour) ? themeColourValue(colour, theme) : colour;
  const swatch = shownOf(value ?? fallback);
  const words = (() => {
    if (value && isThemeColour(value)) return `Brand ${THEME_COLOUR_NAMES[value].toLowerCase()}`;
    if (value) {
      const named = colourName(value.length === 9 ? value.slice(0, 7) : value);
      return capitalise(value === "transparent" ? "transparent" : (named ?? value));
    }
    if (fallback && isThemeColour(fallback)) {
      return `Brand ${THEME_COLOUR_NAMES[fallback].toLowerCase()}`;
    }
    if (fallback) return capitalise(colourName(fallback) ?? fallback);
    return none;
  })();
  const error = draft.trim() !== "" && !HEX.test(draft.trim()) ? COLOUR_PROBLEM : undefined;
  // A colour with transparency (#1a73e880) isn't drawn at all in classic Outlook.
  const seeThrough = value !== undefined && /^#[0-9a-f]{8}$/i.test(value) && !/ff$/i.test(value);
  const note = seeThrough ? OUTLOOK.seeThrough : undefined;
  const choose = (next: string | undefined) => {
    onCommit(next);
    setDraft(next && !isThemeColour(next) ? next : "");
  };
  const face = (
    <>
      <span
        aria-hidden
        className="size-4 shrink-0 rounded-sm border border-foreground/15 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)]"
        style={{ background: swatch && HEX.test(swatch) ? swatch : "transparent" }}
      />
      <span className="min-w-0 flex-1 truncate">{words}</span>
      {value === undefined && (fallback !== undefined || none !== "None") && (
        <span className="shrink-0 text-muted-foreground">Default</span>
      )}
    </>
  );
  if (!open || readOnly) {
    return (
      <FieldShell id={id} label={label} tip={tip} note={note}>
        <button
          type="button"
          id={id}
          disabled={readOnly}
          aria-expanded={false}
          onClick={() => setOpen(true)}
          className="flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border bg-background pointer-coarse:h-11 px-2 text-left text-xs outline-none hover:border-foreground/30 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/70 disabled:cursor-default disabled:hover:bg-background"
        >
          {face}
          {!readOnly && <span className="shrink-0 text-muted-foreground">Change</span>}
        </button>
      </FieldShell>
    );
  }
  // Opened: the Brand's colours, and a colour of its own, whose code field takes the label.
  return (
    <FieldShell id={id} label={label} tip={tip} note={note} error={error}>
      <div
        className="flex flex-col gap-2.5 rounded-md border bg-muted/30 p-2.5"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      >
        <div className="flex h-6 min-w-0 items-center gap-2 text-xs">
          {face}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="shrink-0 cursor-pointer rounded-sm px-1.5 py-0.5 font-medium text-primary outline-none hover:bg-primary/10 focus-visible:ring-3 focus-visible:ring-ring/70"
          >
            Done
          </button>
        </div>
        <div role="group" aria-label="From your Brand" className="flex flex-col gap-1.5">
          <span aria-hidden className="text-[0.6875rem] font-medium text-muted-foreground">
            From your Brand
          </span>
          <div className="flex flex-wrap gap-1.5">
            {THEME_COLOURS.map((colour) => {
              const shown = themeColourValue(colour, theme);
              const chosen = value === colour || (value === undefined && fallback === colour);
              return (
                <button
                  key={colour}
                  type="button"
                  aria-pressed={chosen}
                  title={shown}
                  onClick={() => {
                    choose(fallback === colour ? undefined : colour);
                    // A Brand colour is the whole choice: the field folds up again.
                    setOpen(false);
                  }}
                  className={cn(
                    "flex h-7 cursor-pointer items-center gap-1.5 rounded-md border bg-background pr-2.5 pl-1 text-xs outline-none pointer-coarse:h-11 hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/70",
                    chosen && "border-primary ring-1 ring-primary",
                  )}
                >
                  <span
                    aria-hidden
                    className="size-5 rounded-full border border-foreground/15 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)]"
                    style={{ background: shown }}
                  />
                  {THEME_COLOUR_NAMES[colour]}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[0.6875rem] font-medium text-muted-foreground">Its own colour</span>
          <div className="flex items-center gap-1.5">
            <span
              className="relative size-8 shrink-0 cursor-pointer overflow-hidden rounded-md border border-foreground/15 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)]"
              style={{ background: HEX.test(draft.trim()) ? draft.trim() : "transparent" }}
              title="Pick a colour"
            >
              <input
                type="color"
                aria-label="Colour picker"
                value={/^#[0-9a-f]{6}$/i.test(draft.trim()) ? draft.trim() : "#000000"}
                onChange={(event) => choose(event.target.value)}
                className="absolute inset-0 size-full cursor-pointer opacity-0"
              />
            </span>
            <Input
              id={id}
              value={draft}
              placeholder="#1a73e8"
              spellCheck={false}
              autoFocus
              aria-invalid={Boolean(error)}
              aria-describedby={error ? `${id}-problem` : undefined}
              className="h-8 font-mono text-xs"
              onChange={(event) => {
                const next = event.target.value.trim();
                setDraft(event.target.value);
                if (next === "") onCommit(undefined);
                else if (HEX.test(next)) onCommit(next);
              }}
            />
          </div>
        </div>
        {value !== undefined && (
          <button
            type="button"
            onClick={() => choose(undefined)}
            className="w-fit cursor-pointer text-xs text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          >
            {fallback !== undefined
              ? `Back to the default (${defaultWords(fallback)})`
              : `No colour (${none.toLowerCase()})`}
          </button>
        )}
      </div>
    </FieldShell>
  );
}

/** Said when a colour field opens, so the one open before folds. */
const COLOUR_OPENED = "livery:colour-opened";

/** A default colour in words: "Brand primary", "white". */
function defaultWords(fallback: string): string {
  if (isThemeColour(fallback)) return `Brand ${THEME_COLOUR_NAMES[fallback].toLowerCase()}`;
  return colourName(fallback) ?? fallback;
}

/**
 * A field whose value must match a rule to be stored. What's typed stays in the field while it
 * doesn't, marked; only a value that does reaches the design. Empty means "the default".
 */
function PatternField({
  label,
  value,
  placeholder,
  pattern,
  problem,
  tip,
  note,
  readOnly,
  onCommit,
}: {
  label: string;
  value: string | undefined;
  placeholder: string;
  /** What a value must pass: a RegExp, or any test. */
  pattern: { test(value: string): boolean };
  problem: string;
  tip?: string;
  note?: string;
  readOnly: boolean;
  onCommit: (value: string | undefined) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value ?? "");
  const error = draft.trim() !== "" && !pattern.test(draft.trim()) ? problem : undefined;
  return (
    <FieldShell id={id} label={label} tip={tip} note={note} error={error}>
      <Input
        id={id}
        value={draft}
        placeholder={placeholder}
        readOnly={readOnly}
        spellCheck={false}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-problem` : undefined}
        className="h-8 font-mono text-xs"
        onChange={(event) => {
          const next = event.target.value.trim();
          setDraft(event.target.value);
          if (next === "") onCommit(undefined);
          else if (pattern.test(next)) onCommit(next);
        }}
      />
    </FieldShell>
  );
}

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;

/** Named amounts of room around a block, top and bottom then the sides, in pixels. */
const PADDING_STEPS: readonly (readonly [name: string, sides: readonly number[]])[] = [
  ["None", [0, 0, 0, 0]],
  ["Small", [8, 16, 8, 16]],
  ["Medium", [16, 25, 16, 25]],
  ["Large", [24, 32, 24, 32]],
  ["Extra large", [40, 48, 40, 48]],
];

/**
 * Which named step `sides` reads as: "" for the default (none of its own, or exactly the
 * default's sides), a step's name when every side is exactly that step's, else "custom": a
 * padding only near a step shows its own sides.
 */
function paddingStep(sides: number[] | undefined, fallback: readonly number[]): string {
  if (!sides) return "";
  if (sides.every((side, at) => side === fallback[at])) return "";
  const exact = PADDING_STEPS.find(([, step]) => step.every((side, at) => side === sides[at]));
  return exact?.[0] ?? "custom";
}

/** CSS padding (one to four sides, px or a bare 0) as its four sides in pixels, top first. */
function paddingSides(css: string | undefined): number[] | undefined {
  const parts = css
    ?.trim()
    .split(/\s+/)
    .map((part) => (part === "0" ? 0 : /^(\d{1,3})px$/.exec(part)?.[1]));
  if (!parts || parts.length > 4 || parts.some((part) => part === undefined)) return undefined;
  const [top, right = top, bottom = top, left = right] = parts.map(Number);
  return [top!, right!, bottom!, left!];
}

const px = (side: number | undefined) => `${side ?? 0}px`;
/** Whether all four sides are the same. */
const sameSides = (sides: readonly number[]) => sides.every((side) => side === sides[0]);
/** A side's field as typed: empty (the default's) or a whole number of pixels. */
const validSide = (draft: string) =>
  draft === "" || (/^\d{1,3}$/.test(draft) && !/^0\d/.test(draft));

/** Four sides as the shortest CSS padding: `16px`, `8px 16px`, `0px 16px 8px`. */
function paddingCss([top, right, bottom, left]: readonly number[]): string {
  if (top === right && right === bottom && bottom === left) return px(top);
  if (top === bottom && right === left) return `${px(top)} ${px(right)}`;
  if (right === left) return `${px(top)} ${px(right)} ${px(bottom)}`;
  return [top, right, bottom, left].map(px).join(" ");
}

/**
 * Padding as pixels for each side: one field while "Same on all sides" is checked, else top,
 * right, bottom and left. A side left empty takes the default's (`placeholder`); all empty is
 * the default.
 */
function PaddingField({
  label,
  value,
  placeholder,
  tip,
  readOnly,
  onCommit,
}: {
  label: string;
  value: string | undefined;
  /** The default padding, as CSS. */
  placeholder: string;
  tip?: string;
  readOnly: boolean;
  onCommit: (value: string | undefined) => void;
}) {
  const id = useId();
  const fallback = paddingSides(placeholder) ?? [0, 0, 0, 0];
  const stored = paddingSides(value);
  const [linked, setLinked] = useState(() => sameSides(stored ?? fallback));
  const [drafts, setDrafts] = useState<string[]>(() =>
    stored ? stored.map(String) : ["", "", "", ""],
  );
  const valid = validSide;
  const error = drafts.some((draft) => !valid(draft)) ? "A whole number from 0 to 999" : undefined;

  function commit(next: string[]) {
    setDrafts(next);
    if (!next.every(valid)) return;
    if (next.every((draft) => draft === "")) {
      onCommit(undefined);
      return;
    }
    onCommit(
      paddingCss(next.map((draft, side) => (draft === "" ? fallback[side]! : Number(draft)))),
    );
  }

  const input = (side: number, name: string) => (
    <div key={name} className="flex min-w-0 flex-col gap-0.5">
      <Label
        htmlFor={`${id}-${side}`}
        className="text-[0.6875rem] font-normal text-muted-foreground"
      >
        {name}
      </Label>
      <Pixels>
        <Input
          id={`${id}-${side}`}
          inputMode="numeric"
          value={drafts[side] ?? ""}
          placeholder={String(fallback[side] ?? 0)}
          readOnly={readOnly}
          aria-invalid={!valid(drafts[side] ?? "")}
          aria-describedby={error ? `${id}-problem` : undefined}
          className="h-8 w-full pr-7 font-mono text-xs"
          onChange={(event) => {
            const draft = event.target.value.trim();
            commit(linked ? [draft, draft, draft, draft] : drafts.with(side, draft));
          }}
        />
      </Pixels>
    </div>
  );

  // A named amount of room, unless someone chose sides of their own ("Custom…").
  const step = paddingStep(stored, fallback);
  const [own, setOwn] = useState(step === "custom");
  const select = (
    <Select
      id={id}
      aria-label={label}
      value={own ? "custom" : step}
      disabled={readOnly}
      className="h-8 text-sm"
      onChange={(event) => {
        const next = event.target.value;
        if (next === "custom") {
          setOwn(true);
          return;
        }
        setOwn(false);
        const sides = PADDING_STEPS.find(([name]) => name === next)?.[1];
        setDrafts(sides ? sides.map(String) : ["", "", "", ""]);
        onCommit(sides ? paddingCss(sides) : undefined);
      }}
    >
      <option value="">Default</option>
      {PADDING_STEPS.map(([name]) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
      <option value="custom">Custom…</option>
    </Select>
  );
  if (!own) {
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <FieldName label={label} tip={tip}>
          <Label htmlFor={id} className="text-xs font-medium">
            {label}
          </Label>
        </FieldName>
        {select}
      </div>
    );
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1 flex items-center gap-1.5 text-xs font-medium">
        {label}
        {tip && <InfoTip about={label}>{tip}</InfoTip>}
      </legend>
      {select}
      <label className="inline-flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={linked}
          disabled={readOnly}
          className="size-4 accent-primary"
          onChange={(event) => {
            setLinked(event.target.checked);
            // Linking takes the top side's value for all four.
            if (event.target.checked) commit([drafts[0]!, drafts[0]!, drafts[0]!, drafts[0]!]);
          }}
        />
        Same on all sides
      </label>
      {linked ? (
        <div className="w-24">{input(0, "All sides")}</div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5">
          {SIDES.map((name, side) => input(side, name))}
        </div>
      )}
      {error && (
        <p id={`${id}-problem`} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/**
 * A URL (Liquid allowed); a required one keeps its last value while the field is empty. A link
 * (`link`) is stored as `asLink` reads what was typed, and never what `linkProblem` refuses; any
 * other address (an image's) just gets its https://.
 */
function UrlField({
  label,
  value,
  required,
  tip,
  note,
  readOnly,
  onCommit,
  register,
  problem: given,
  placeholder,
  link = false,
}: {
  label: string;
  value: string;
  /** Where a click goes, not what's shown: an email address or a phone number is a link too. */
  link?: boolean;
  required?: string;
  /** Shown while it's empty. */
  placeholder?: string;
  tip?: string;
  /** Under it: what it still needs, as it is now. */
  note?: string;
  readOnly: boolean;
  onCommit: (value: string) => void;
  register: Register;
  /** Why a value can't be used, if it can't: shown, and not committed. */
  problem?: (value: string) => string | undefined;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  // Set elsewhere (the new button's "Where it goes", Undo): shown at once, unless being typed in.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (typeof document === "undefined" || document.activeElement?.id !== id) setDraft(value);
  }
  const stored = link ? asLink : asImageAddress;
  const problem = (typed: string) => given?.(typed) ?? (link ? linkProblem(typed) : undefined);
  const error = required && draft.trim() === "" ? required : problem(draft.trim());
  // Stored with its https:// (`asLink`) as it's typed; the field shows it so once it's left.
  // What the field held when it was last entered: what it goes back to when what's typed can't
  // be stored. Each key stores what's typed so far, so "file:/" is stored on the way to
  // "file://": the refusal takes that back too.
  const entered = useRef(value);
  const change = (next: string) => {
    setDraft(next);
    if (problem(next.trim())) {
      if (value !== entered.current) onCommit(entered.current);
    } else if (next.trim() !== "" || !required) onCommit(stored(next));
  };
  return (
    <FieldShell id={id} label={label} tip={tip} note={note} error={error}>
      <Input
        id={id}
        value={draft}
        readOnly={readOnly}
        spellCheck={false}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-problem` : undefined}
        className="h-8 text-sm"
        placeholder={placeholder}
        onChange={(event) => change(event.target.value)}
        // What can't be stored stays as typed, under its message.
        onBlur={() => setDraft((typed) => (problem(typed.trim()) ? typed : stored(typed)))}
        onFocus={(event) => {
          entered.current = value;
          register(fieldTarget(event.currentTarget, change), true);
          // A new button's "https://" is only a start: typing replaces it.
          if (event.currentTarget.value === "https://") event.currentTarget.select();
        }}
      />
    </FieldShell>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  decimals,
  placeholder,
  tip,
  note,
  readOnly,
  required,
  unit,
  onCommit,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  tip?: string;
  note?: string;
  /** Shows "px" in the field. */
  unit?: boolean;
  /** Takes one decimal (0.5), and a minus sign when `min` is below 0. */
  decimals?: boolean;
  placeholder?: string;
  readOnly: boolean;
  required?: boolean;
  onCommit: (value: number | undefined) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));
  const form = decimals ? /^-?\d+(\.\d)?$/ : /^\d+$/;
  const accepts = (text: string) => form.test(text) && Number(text) >= min && Number(text) <= max;
  const error =
    draft === ""
      ? required
        ? `Between ${min} and ${max}`
        : undefined
      : accepts(draft)
        ? undefined
        : decimals
          ? `A number from ${min} to ${max}, to one decimal`
          : `A whole number from ${min} to ${max}`;
  return (
    <FieldShell id={id} label={label} tip={tip} note={note} error={error}>
      {(() => {
        const input = (
          <Input
            id={id}
            inputMode={decimals ? "decimal" : "numeric"}
            value={draft}
            placeholder={placeholder}
            readOnly={readOnly}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-problem` : undefined}
            className={cn("h-8 w-28 font-mono text-xs", unit && "pr-7")}
            onChange={(event) => {
              const next = event.target.value.trim();
              setDraft(next);
              if (next === "") onCommit(undefined);
              else if (accepts(next)) onCommit(Number(next));
            }}
          />
        );
        return unit ? <div className="w-28">{<Pixels>{input}</Pixels>}</div> : input;
      })()}
    </FieldShell>
  );
}

/** Sizes by name, each a number of pixels, smallest first. */
type Sizes = readonly (readonly [name: string, pixels: number])[];

/** A Text's sizes by name: its own (Text size) and its words' (the formatting bar, docs/adr/0101). */
export const TEXT_SIZES: Sizes = [
  ["Extra small", 12],
  ["Small", 14],
  ["Normal", 16],
  ["Large", 20],
  ["Extra large", 28],
  ["Huge", 36],
];
const LABEL_SIZES: Sizes = [
  ["Small", 12],
  ["Normal", 13],
  ["Large", 16],
  ["Extra large", 20],
];
const LINE_SPACINGS: Sizes = [
  ["Tight", 20],
  ["Normal", 24],
  ["Relaxed", 28],
  ["Loose", 32],
];
const LETTER_SPACINGS: Sizes = [
  ["Tight", -0.5],
  ["Normal", 0],
  ["Wide", 1],
  ["Wider", 2],
];
const LOGO_SIZES: Sizes = [
  ["Small", 80],
  ["Medium", DEFAULT_LOGO_WIDTH],
  ["Large", 180],
  ["Extra large", 240],
];
const IMAGE_SIZES: Sizes = [
  ["Small", 150],
  ["Medium", 300],
  ["Large", 450],
];
const CORNERS: Sizes = [
  ["Square", 0],
  ["Slightly rounded", 4],
  ["Rounded", 8],
  ["Very rounded", 16],
];
const BUTTON_CORNERS: Sizes = [...CORNERS.toSpliced(1, 1, ["Slightly rounded", 3]), ["Pill", 100]];
const BORDER_WIDTHS: Sizes = [
  ["None", 0],
  ["Thin", 1],
  ["Medium", 2],
  ["Thick", 4],
];
const THICKNESSES: Sizes = [
  ["Thin", 1],
  ["Medium", 2],
  ["Thick", 4],
];
const SPACER_HEIGHTS: Sizes = [
  ["Small", 10],
  ["Medium", 20],
  ["Large", 40],
  ["Extra large", 80],
];
const ICON_SIZES: Sizes = [
  ["Small", 16],
  ["Medium", 20],
  ["Large", 28],
  ["Extra large", 36],
];
const ICON_SPACES: Sizes = [
  ["Tight", 2],
  ["Normal", 4],
  ["Wide", 8],
];
/** A text's paragraph spacings by name (docs/adr/0089); "Standard" is none of its own. */
const PARAGRAPH_SPACING_NAMES: Sizes = [
  ["Tight", PARAGRAPH_SPACINGS.tight],
  ["Roomy", PARAGRAPH_SPACINGS.roomy],
];
const MARGINS: Sizes = [
  ["None", 0],
  ["Small", 10],
  ["Medium", 20],
  ["Large", 40],
];

/** A number field's "px", inside its right edge. */
function Pixels({ children }: { children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[0.6875rem] text-muted-foreground"
      >
        px
      </span>
    </div>
  );
}

/**
 * A size chosen by name ("Large"), with `fallback` first for no size of its own (absent: a size
 * is required). "Custom" takes any number from `min` to `max`, typed in pixels.
 */
function SizeField({
  label,
  value,
  sizes: given,
  fallback,
  defaultSize,
  min,
  max,
  decimals,
  tip,
  note,
  readOnly,
  onCommit,
}: {
  label: string;
  value: number | undefined;
  sizes: Sizes;
  /** The first choice, meaning no size of its own ("Normal (default)"). */
  fallback?: string;
  /** The size `fallback` gives: not listed again, and a value of it shows as `fallback`. */
  defaultSize?: number;
  min: number;
  max: number;
  decimals?: boolean;
  tip?: string;
  note?: string;
  readOnly: boolean;
  onCommit: (value: number | undefined) => void;
}) {
  const id = useId();
  const sizes =
    fallback === undefined ? given : given.filter(([, pixels]) => pixels !== defaultSize);
  // Only a named size exactly reads as that name: one near it (a Starter's 15 px) is "Custom…"
  // with its own number, never shown as what it isn't. Picking a name sets that size exactly.
  // The default's size set on its own reads as the default: it is the same.
  const shown = fallback !== undefined && value === defaultSize ? undefined : value;
  const named = shown === undefined ? undefined : sizes.find(([, pixels]) => pixels === shown);
  const [custom, setCustom] = useState(shown !== undefined && named === undefined);
  const chosen = custom ? "custom" : shown === undefined ? "" : String(shown);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <FieldShell id={id} label={label} tip={tip} note={custom ? undefined : note}>
        <Select
          id={id}
          value={chosen}
          disabled={readOnly}
          className="h-8 text-sm"
          onChange={(event) => {
            const next = event.target.value;
            if (next === "custom") {
              setCustom(true);
              return;
            }
            setCustom(false);
            onCommit(next === "" ? undefined : Number(next));
          }}
        >
          {fallback !== undefined && <option value="">{fallback}</option>}
          {fallback === undefined && value === undefined && <option value="" disabled />}
          {sizes.map(([name, pixels]) => (
            <option key={name} value={String(pixels)}>
              {name}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </Select>
      </FieldShell>
      {custom && (
        <NumberField
          label={`Custom ${label.toLowerCase()}`}
          value={value}
          min={min}
          max={max}
          decimals={decimals}
          note={note}
          unit
          readOnly={readOnly}
          onCommit={onCommit}
        />
      )}
    </div>
  );
}

type ButtonStyle = NonNullable<Extract<Element, { type: "button" }>["style"]>;

/** `element` with `next` as its style, and none at all when `next` is empty. */
function withButtonStyle(
  element: Extract<Element, { type: "button" }>,
  next: ButtonStyle,
): Extract<Element, { type: "button" }> {
  const { style: _style, ...rest } = element;
  const kept = Object.fromEntries(
    Object.entries(next).filter(([, value]) => value !== undefined),
  ) as ButtonStyle;
  return Object.keys(kept).length === 0 ? rest : { ...rest, style: kept };
}

/**
 * A button's width (docs/adr/0096): as wide as its label (none of its own), its column's whole
 * width (`fullWidth`), or "Custom…", a number of pixels never wider than its column (`width`).
 */
function ButtonWidthField({
  style,
  max,
  readOnly,
  onChange,
}: {
  style: ButtonStyle;
  /** The email's width: no column is wider. */
  max: number;
  readOnly: boolean;
  onChange: (style: ButtonStyle) => void;
}) {
  const id = useId();
  const stored = style.fullWidth ? "full" : style.width !== undefined ? "custom" : "";
  const [custom, setCustom] = useState(stored === "custom");
  const chosen = stored === "full" ? "full" : custom || stored === "custom" ? "custom" : "";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <FieldShell
        id={id}
        label="Width"
        tip="Fits its label: as wide as its words and the room around them. Full width: as wide as the column it's in. Custom: that many pixels, border included, but never wider than its column, so on a phone it narrows to fit. Classic Outlook for Windows keeps a custom width even where the column is narrower."
      >
        <Select
          id={id}
          value={chosen}
          disabled={readOnly}
          className="h-8 text-sm"
          onChange={(event) => {
            const next = event.target.value;
            setCustom(next === "custom");
            onChange({
              ...style,
              fullWidth: next === "full" ? true : undefined,
              width: next === "custom" ? style.width : undefined,
            });
          }}
        >
          <option value="">Fits its label (default)</option>
          <option value="full">Full width</option>
          <option value="custom">Custom…</option>
        </Select>
      </FieldShell>
      {chosen === "custom" && (
        <NumberField
          label="Custom width"
          value={style.width}
          min={1}
          max={max}
          placeholder="200"
          unit
          readOnly={readOnly}
          onCommit={(width) => onChange({ ...style, fullWidth: undefined, width })}
        />
      )}
    </div>
  );
}

/** A button's room inside when it has none of its own: MJML's. */
const BUTTON_INSIDE = "10px 25px";
/** A button's heights by name: the room above and below its label, in pixels. */
const BUTTON_HEIGHTS = [
  ["Compact", 6],
  ["Regular", 10],
  ["Tall", 16],
] as const;

/**
 * A button's height, as the room above and below its label (its Space inside's top and bottom):
 * a named one, or "Custom…", a number of pixels. Its sides keep their room.
 */
function ButtonHeightField({
  innerPadding,
  readOnly,
  onCommit,
}: {
  innerPadding: string | undefined;
  readOnly: boolean;
  onCommit: (innerPadding: string | undefined) => void;
}) {
  const id = useId();
  const fallback = paddingSides(BUTTON_INSIDE)!;
  const sides = paddingSides(innerPadding) ?? fallback;
  const [top, right, bottom, left] = sides as [number, number, number, number];
  const named =
    top === bottom ? BUTTON_HEIGHTS.find(([, pixels]) => pixels === top)?.[1] : undefined;
  const [custom, setCustom] = useState(named === undefined);
  const chosen = custom || named === undefined ? "custom" : named === 10 ? "" : String(named);
  const set = (room: number) => {
    const css = paddingCss([room, right, room, left]);
    onCommit(css === BUTTON_INSIDE ? undefined : css);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <FieldShell
        id={id}
        label="Height"
        tip="The space above and below the label. The space at its sides is under Advanced › Space inside."
      >
        <Select
          id={id}
          value={chosen}
          disabled={readOnly}
          className="h-8 text-sm"
          onChange={(event) => {
            const next = event.target.value;
            setCustom(next === "custom");
            if (next !== "custom") set(next === "" ? 10 : Number(next));
          }}
        >
          {BUTTON_HEIGHTS.map(([name, pixels]) => (
            <option key={name} value={pixels === 10 ? "" : String(pixels)}>
              {pixels === 10 ? `${name} (default)` : name}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </Select>
      </FieldShell>
      {chosen === "custom" && (
        <NumberField
          label="Space above and below the label"
          value={top}
          min={0}
          max={999}
          unit
          required
          readOnly={readOnly}
          onCommit={(room) => {
            if (room !== undefined) set(room);
          }}
        />
      )}
    </div>
  );
}

/**
 * A text's font, picked by name: the Brand's (no font of its own), or one every inbox has. A
 * font set some other way (by a developer) stays among the choices as it is.
 */
function FontField({
  label,
  value,
  themeFont,
  readOnly,
  onCommit,
}: {
  label: string;
  value: string | undefined;
  /** The Brand's font list, if it has one. */
  themeFont: string | undefined;
  readOnly: boolean;
  onCommit: (value: string | undefined) => void;
}) {
  const id = useId();
  const known = isInboxFont(value);
  // Every font listed is in every inbox; only one set another way may not be.
  return (
    <FieldShell id={id} label={label} note={known ? undefined : OUTLOOK.font}>
      <Select
        id={id}
        value={value ?? ""}
        disabled={readOnly}
        className="h-8 text-sm"
        style={{ fontFamily: value ?? themeFont }}
        onChange={(event) => onCommit(event.target.value || undefined)}
      >
        <option value="">{themeFont ? `Brand font (${fontName(themeFont)})` : "Brand font"}</option>
        {INBOX_FONTS.map(([name, stack]) => (
          <option key={name} value={stack} style={{ fontFamily: stack }}>
            {name}
          </option>
        ))}
        {!known && value !== undefined && <option value={value}>{fontName(value)}</option>}
      </Select>
    </FieldShell>
  );
}

function SelectField({
  label,
  value,
  options,
  disabled,
  tip,
  onChange,
}: {
  label: string;
  tip?: string;
  value: string;
  options: readonly (readonly [string, string])[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} tip={tip}>
      <Select
        id={id}
        value={value}
        disabled={disabled}
        className="h-8 text-sm"
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </Select>
    </FieldShell>
  );
}

/** A yes-or-no setting, its label beside the box. */
function CheckField({
  label,
  checked,
  disabled,
  tip,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  tip?: string;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <FieldName label={label} tip={tip}>
      <label htmlFor={id} className="inline-flex min-w-0 items-center gap-2 text-xs font-medium">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          className="size-4 shrink-0 accent-primary"
          onChange={(event) => onChange(event.target.checked)}
        />
        {label}
      </label>
    </FieldName>
  );
}

/** Column widths as the designer names them: "25/50/25". */
function widthsName(widths: readonly number[]): string {
  return widths.join("/");
}

/** The widths a row of this many columns offers by name, in percent; the first is equal. */
const WIDTH_PRESETS: Record<number, readonly (readonly number[])[]> = {
  2: [
    [50, 50],
    [33, 67],
    [67, 33],
    [25, 75],
    [75, 25],
  ],
  3: [
    [33, 33, 33],
    [25, 50, 25],
    [50, 25, 25],
    [25, 25, 50],
  ],
  4: [[25, 25, 25, 25]],
};

/**
 * A columns Element's widths: equal (none stored), a preset, or custom ("20/30/50"), which must
 * be one whole percent per column, adding up to 100.
 */
function ColumnWidths({
  count,
  widths,
  fit,
  readOnly,
  onChange,
}: {
  count: number;
  widths: readonly number[] | undefined;
  /** Each column as wide as what's in it, the row centred (docs/adr/0108). */
  fit: boolean;
  readOnly: boolean;
  /** Widths (none: equal), or `"fit"`: fitted to their content. */
  onChange: (widths: number[] | undefined | "fit") => void;
}) {
  const presets = WIDTH_PRESETS[count] ?? [];
  const preset =
    widths === undefined
      ? "equal"
      : presets.slice(1).some((candidate) => widthsName(candidate) === widthsName(widths))
        ? widthsName(widths)
        : "custom";
  const [custom, setCustom] = useState(preset === "custom");
  const [draft, setDraft] = useState(widths ? widthsName(widths) : "");
  const id = useId();
  const parsed = draft.split("/").map((part) => part.trim());
  const numbers = parsed.map(Number);
  const problem =
    draft.trim() === ""
      ? undefined
      : parsed.length !== count || parsed.some((part) => !/^\d+$/.test(part))
        ? `${count} whole percents separated by slashes, like ${widthsName(presets[0] ?? [])}`
        : numbers.some((width) => width < 5 || width > 95)
          ? "Each column is 5% to 95% wide."
          : numbers.reduce((sum, width) => sum + width, 0) !== 100
            ? `They add up to ${numbers.reduce((sum, width) => sum + width, 0)}%: make it 100%.`
            : undefined;
  return (
    <>
      <SelectField
        label="Widths"
        tip="Fit to content: each column is as wide as what's in it, and they sit together in the middle of the row, side by side on every screen. For an icon beside its words."
        value={fit ? "fit" : custom ? "custom" : preset}
        disabled={readOnly}
        options={[
          ["equal", `Equal (${widthsName(presets[0] ?? [])})`],
          ...presets
            .slice(1)
            .map((candidate): [string, string] => [widthsName(candidate), widthsName(candidate)]),
          ["custom", "Custom"],
          ["fit", "Fit to content, centred"],
        ]}
        onChange={(value) => {
          setCustom(value === "custom");
          if (value === "fit") {
            onChange("fit");
            return;
          }
          if (value === "custom") {
            setDraft(widthsName(widths ?? presets[0] ?? []));
            return;
          }
          onChange(value === "equal" ? undefined : value.split("/").map(Number));
        }}
      />
      {custom && (
        <FieldShell
          id={id}
          label="Custom widths (%)"
          tip="Left to right, adding up to 100."
          error={problem}
        >
          <Input
            id={id}
            value={draft}
            readOnly={readOnly}
            inputMode="numeric"
            spellCheck={false}
            placeholder={widthsName(presets[0] ?? [])}
            aria-invalid={Boolean(problem)}
            aria-describedby={problem ? `${id}-problem` : undefined}
            className="h-8 font-mono text-xs"
            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              const parts = next.split("/").map((part) => part.trim());
              const values = parts.map(Number);
              if (
                parts.length === count &&
                parts.every((part) => /^\d+$/.test(part)) &&
                values.every((width) => width >= 5 && width <= 95) &&
                values.reduce((sum, width) => sum + width, 0) === 100
              ) {
                onChange(values);
              }
            }}
          />
        </FieldShell>
      )}
    </>
  );
}

/**
 * A social row's icons: each a network, its link and (needed for WhatsApp and custom ones) its
 * image, with custom ones' alt text; they can be added up to 8, removed down to 1, and moved.
 */
function SocialItems({
  items,
  readOnly,
  register,
  upload,
  onChange,
}: {
  items: readonly SocialItem[];
  readOnly: boolean;
  register: Register;
  /** Uploads a picture for an icon of its own, as an Image's is (none: its address is typed). */
  upload?: (file: File) => Promise<string>;
  /** The new icons; `run` merges a run of edits to one field into one undo step. */
  onChange: (items: SocialItem[], run: string) => void;
}) {
  // Each add, removal or move lays the rows out again, so no field keeps another icon's draft.
  const [layout, setLayout] = useState(0);
  const rearrange = (next: SocialItem[], what: string) => {
    setLayout((count) => count + 1);
    onChange(next, `social:${what}:${layout}`);
  };
  const set = (index: number, item: SocialItem, field: string) =>
    onChange(items.with(index, item), `social:${index}:${field}`);
  // The links a new row starts with go to each network's front page, not to anyone's own.
  const unfilled = items.filter(linksToNetwork).length;
  return (
    <section aria-label="Icons" className="flex flex-col gap-3">
      {unfilled > 0 && !readOnly && (
        <p className="rounded-md bg-warning/10 px-2.5 py-1.5 text-xs text-foreground/80">
          {unfilled === 1
            ? "1 icon still links to the network, not to your page."
            : `${String(unfilled)} icons still link to the network, not to your page.`}
        </p>
      )}
      <ol className="flex flex-col gap-3">
        {items.map((item, index) => {
          const site = SOCIAL_NETWORK_NAMES[item.network];
          const name = `${site} icon`;
          const needsImage = SOCIAL_NETWORKS_WITHOUT_ICONS.has(item.network);
          return (
            <li key={`${layout}:${index}`} className="min-w-0">
              <fieldset
                aria-label={`Icon ${index + 1} of ${items.length}: ${SOCIAL_NETWORK_NAMES[item.network]}`}
                className="flex min-w-0 flex-col gap-2 rounded-md border p-2"
              >
                <SelectField
                  label={`Icon ${index + 1}`}
                  value={item.network}
                  disabled={readOnly}
                  options={SOCIAL_NETWORKS.map((network) => [
                    network,
                    SOCIAL_NETWORK_NAMES[network],
                  ])}
                  onChange={(value) => {
                    const network = value as SocialNetwork;
                    const { alt: _alt, ...rest } = item;
                    // A custom or WhatsApp icon has no image of its own: one to fill in, and a
                    // custom one, alt text.
                    const src = SOCIAL_NETWORKS_WITHOUT_ICONS.has(network)
                      ? { src: item.src ?? "https://" }
                      : {};
                    const alt = network === "custom" ? { alt: item.alt ?? "Link" } : {};
                    set(index, { ...rest, network, ...src, ...alt }, "network");
                  }}
                />
                <UrlField
                  label="Link"
                  link
                  value={item.href}
                  required="An icon needs a link."
                  note={
                    linksToNetwork(item) && !readOnly
                      ? item.network === "custom"
                        ? "Put the address this icon goes to here."
                        : `Put your own ${site} page's address here.`
                      : undefined
                  }
                  readOnly={readOnly}
                  onCommit={(href) => set(index, { ...item, href }, "href")}
                  register={register}
                />
                {/* A network's icon is its own: only one without (Custom, WhatsApp) asks for a
                    picture, and one given a picture before keeps the field to change it. */}
                {(needsImage || item.src !== undefined) &&
                  (() => {
                    const field = (
                      <UrlField
                        key={item.src}
                        label="Icon image address"
                        value={item.src ?? ""}
                        required={needsImage ? `A ${site} icon needs its image.` : undefined}
                        tip={
                          needsImage
                            ? "The address of the image to show as the icon."
                            : "An image shown in place of the network's own icon. Empty it to go back to the network's icon."
                        }
                        readOnly={readOnly}
                        onCommit={(src) => {
                          const { src: _src, ...rest } = item;
                          set(index, src ? { ...rest, src } : rest, "src");
                        }}
                        register={register}
                      />
                    );
                    if (!upload || readOnly) return field;
                    // Its picture uploaded from a file, as an Image's is; the address typed only
                    // when asked for (open while it's one typed by hand).
                    const typed =
                      item.src !== undefined && !noImageYet(item.src) && !UPLOADED.test(item.src);
                    return (
                      <>
                        <ImageDrop
                          src={item.src ?? ""}
                          upload={upload}
                          label="Upload icon"
                          onUploaded={(src) => set(index, { ...item, src }, "src")}
                        />
                        <details className="text-xs" open={typed || undefined}>
                          <DisclosureSummary className="text-primary hover:text-primary hover:underline">
                            Use an image address instead
                          </DisclosureSummary>
                          <div className="mt-2">{field}</div>
                        </details>
                      </>
                    );
                  })()}
                {item.network === "custom" && (
                  <PatternField
                    label="Icon description"
                    value={item.alt}
                    placeholder="For example: Our blog"
                    pattern={{ test: (alt) => alt.length <= 100 }}
                    problem="At most 100 characters"
                    tip="Read out in place of the icon. A custom icon needs it."
                    readOnly={readOnly}
                    // Emptied, it keeps the last: a custom icon can't go without.
                    onCommit={(alt) => alt && set(index, { ...item, alt }, "alt")}
                  />
                )}
                {!readOnly && (
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={index === 0}
                      onClick={() =>
                        rearrange(items.toSpliced(index, 1).toSpliced(index - 1, 0, item), "move")
                      }
                    >
                      Move left
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={index === items.length - 1}
                      onClick={() =>
                        rearrange(items.toSpliced(index, 1).toSpliced(index + 1, 0, item), "move")
                      }
                    >
                      Move right
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      aria-label={`Remove ${name} ${index + 1}`}
                      disabled={items.length <= MIN_SOCIAL_ITEMS}
                      className="text-destructive hover:text-destructive"
                      onClick={() => rearrange(items.toSpliced(index, 1), "remove")}
                    >
                      Remove
                    </Button>
                  </div>
                )}
              </fieldset>
            </li>
          );
        })}
      </ol>
      {!readOnly && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={items.length >= MAX_SOCIAL_ITEMS}
          title={items.length >= MAX_SOCIAL_ITEMS ? `At most ${MAX_SOCIAL_ITEMS} icons` : undefined}
          onClick={() => rearrange([...items, nextIcon(items)], "add")}
        >
          Add icon
        </Button>
      )}
    </section>
  );
}

/** The icon "Add icon" adds: the first network the row doesn't have yet, linked to its site. */
function nextIcon(items: readonly SocialItem[]): SocialItem {
  const used = new Set(items.map((item) => item.network));
  const network =
    SOCIAL_NETWORKS.find(
      (candidate) => !used.has(candidate) && !SOCIAL_NETWORKS_WITHOUT_ICONS.has(candidate),
    ) ?? "facebook";
  return { network, href: NETWORK_SITES[network] ?? "https://" };
}

/** A link without its last slashes, in lower case: `https://x.com/` and `https://X.com` are one. */
const bare = (url: string) => url.trim().replace(/\/+$/, "").toLowerCase();

/**
 * Whether an icon's link is still the one it started with: its network's front page (or nothing
 * but `https://`), which is nobody's own page.
 */
function linksToNetwork(item: SocialItem): boolean {
  const link = bare(item.href);
  if (link === "https:" || link === "") return true;
  return Object.values(NETWORK_SITES).some((site) => bare(site) === link);
}

/** Where a new icon of a network links until it's given the Workspace's own page there. */
const NETWORK_SITES: Partial<Record<SocialNetwork, string>> = {
  facebook: "https://facebook.com/",
  instagram: "https://instagram.com/",
  x: "https://x.com/",
  youtube: "https://youtube.com/",
  tiktok: "https://tiktok.com/",
  linkedin: "https://linkedin.com/",
  pinterest: "https://pinterest.com/",
  threads: "https://threads.net/",
};

/** "Purple", from "purple". */
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
