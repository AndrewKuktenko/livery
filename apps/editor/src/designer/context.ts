import type { ReactNode } from "react";
import type {
  DesignPhones,
  Element,
  ElementType,
  LayoutBody,
  SavedSection,
  SectionContent,
} from "@livery/contract";
import { createContext, useContext } from "react";
import type { ElementTexts, ListId } from "./model.ts";

/**
 * Who may change what: `design` everything; `text` only the Elements' text (a phone); `read`
 * nothing.
 */
export type DesignerAccess = "design" | "text" | "read";

/** The Theme values the body's approximation draws with; absent ones fall back to plain CSS. */
export interface DesignTheme {
  primaryColor?: string;
  textColor?: string;
  backgroundColor?: string;
  /** The card the email is drawn on, inside the background (docs/adr/0081). */
  cardColor?: string;
  fontFamily?: string;
  /** The Brand's logo, which a logo Element shows unless it has an image of its own. */
  logoUrl?: string;
  /** Who the email is from: a logo's description unless it has its own. */
  senderName?: string;
  /** Whether the Brand has a primary colour of its own; false while it's Livery's default. */
  primaryColorSet?: boolean;
  /** Whether the Brand has a font of its own; false while it's Livery's default. */
  fontFamilySet?: boolean;
  /**
   * The Layout's section around the body (its colour, corners, border, padding, the email's
   * width), which the body is drawn on.
   */
  layoutBody?: LayoutBody;
  /**
   * The Brand's email width and card frame, as the Theme has them (whole pixels without a unit;
   * docs/adr/0088, docs/adr/0090): what the canvas draws where there's no Layout to read.
   */
  emailWidth?: string;
  cardRadius?: string;
  cardBorderWidth?: string;
  cardBorderColor?: string;
  cardPadding?: string;
  cardMargin?: string;
  /** A Text's links' colour and underline, as the Brand has them (docs/adr/0095). */
  linkColor?: string;
  linkUnderline?: string;
}

/**
 * A Text's links on the canvas (email-html.css), as compile writes them
 * (packages/compile/src/link-style.ts): the Brand's link colour, else its Primary, and no
 * underline where the Brand or the Text (`own`) says so.
 */
export function linkLook(
  theme: Pick<DesignTheme, "primaryColor" | "linkColor" | "linkUnderline">,
  own?: boolean,
): Record<string, string | undefined> {
  const underline = own ?? theme.linkUnderline !== "off";
  return {
    "--email-link": theme.linkColor || theme.primaryColor,
    "--email-link-decoration": underline ? undefined : "none",
  };
}

/** Four sides or corners as CSS lengths, in CSS's order: top (left) first, clockwise. */
export type Sides = readonly [string, string, string, string];

/** The card as the canvas draws it (docs/adr/0088, docs/adr/0090). */
export interface CardFrame {
  colour: string;
  /** The email's width, in pixels. */
  width: number;
  /** Its border on all four sides, as CSS (`1px solid #e5e7eb`); none when absent. */
  border?: string;
  borderWidth: number;
  corners: Sides;
  /** Its padding; absent, the canvas's own. */
  padding?: Sides;
  /** The page shown around the card, in pixels: above and below it, and beside it on a phone. */
  margin: number;
}

/** One to four CSS lengths as four sides (or corners), a bare 0 as `0px`. */
export function fourSides(css: string): Sides {
  const [a = "0px", b = a, c = a, d = b] = css
    .trim()
    .split(/\s+/)
    .map((side) => (side === "0" ? "0px" : side));
  return [a, b, c, d];
}

/** A Theme pixel field's number, when it has one. */
function pixels(value: string | undefined): number | undefined {
  return value !== undefined && /^\d+$/.test(value.trim()) ? Number(value) : undefined;
}

/**
 * The card's frame as the canvas draws it: the Layout's body section's (the default Layout reads
 * the Brand's), else, with no Layout to read, the Brand's own as the default Layout would draw
 * it. Anything neither sets is as an email comes: 600 px wide, square, no border.
 */
export function cardFrame(theme: DesignTheme): CardFrame {
  const layout = theme.layoutBody;
  if (layout) {
    return {
      colour: cardColour(theme),
      width: layout.width ?? 600,
      border: layout.border,
      borderWidth: Number(/^(\d+)px/.exec(layout.border ?? "")?.[1] ?? 0),
      corners: fourSides(layout.borderRadius ?? "0px"),
      padding: layout.padding === undefined ? undefined : fourSides(layout.padding),
      margin: layout.margin ?? 0,
    };
  }
  const borderWidth = pixels(theme.cardBorderWidth) ?? 0;
  const padding = pixels(theme.cardPadding);
  return {
    colour: cardColour(theme),
    width: pixels(theme.emailWidth) ?? 600,
    border:
      borderWidth > 0 ? `${borderWidth}px solid ${theme.cardBorderColor ?? "#e5e7eb"}` : undefined,
    borderWidth,
    corners: fourSides(`${pixels(theme.cardRadius) ?? 0}px`),
    padding: padding === undefined ? undefined : fourSides(`${padding}px 0px`),
    margin: pixels(theme.cardMargin) ?? 0,
  };
}

/**
 * The card's colour as the canvas draws the email on it: the Layout's body section's (the default
 * Layout's is the Brand's card colour), else, with no Layout to read, the Brand's card colour, else
 * white.
 */
export function cardColour(theme: DesignTheme): string {
  if (theme.layoutBody) return theme.layoutBody.backgroundColor ?? "#ffffff";
  return theme.cardColor ?? "#ffffff";
}

/**
 * Saved sections where the designer offers them (docs/adr/0066): a Workspace's emails, not a
 * common email's. The designer knows nothing of the API: these do the work.
 */
export interface DesignerSections {
  list: readonly SavedSection[];
  /** While the sections load: synced blocks wait, and the palette keeps their place. */
  loading?: boolean;
  /** Why they couldn't be loaded, if they couldn't: said, never shown as still loading. */
  error?: string;
  /** How many emails hold `section` synced, this one included. */
  usedIn: (section: SavedSection) => number;
  /** The names of those emails, this one included. */
  emailNames: (section: SavedSection) => string[];
  /** Saves `content` as a new section named `name`, and answers it. */
  save: (name: string, content: SectionContent) => Promise<SavedSection>;
  /** Opens the section's own page, to change it in every email holding it. */
  edit: (section: SavedSection) => void;
}

/**
 * The Brand asked for inline, the first time a design needs it (spec #50, story 4): a Logo block
 * with no Brand logo asks for one, and a button coloured with the Brand's colour while the Brand
 * has none of its own asks for that. Each saves to the Brand, so every email using it changes.
 * Absent where the Brand isn't this designer's to change.
 */
export interface ThemeAsk {
  setLogo: (url: string) => Promise<void>;
  setPrimaryColor: (colour: string) => Promise<void>;
  /** Saves the Brand's font, a font list from `INBOX_FONTS`. */
  setFont: (font: string) => Promise<void>;
}

/**
 * The email's background and its card, selected on the canvas as one thing (frame-settings.tsx):
 * the Brand's settings for them. Absent where there's no Brand to show (a section of an Account).
 */
export interface ThemeFrame {
  /** The Brand's own fields for them, to change here: where the Brand is this person's to change. */
  settings?: ReactNode;
  /** Where it isn't: who can change them, said over their values. */
  whoChanges?: string;
}

/**
 * Blocks Locked in a common email (docs/adr/0067), each marked with a small lock that says
 * `label`. `enforced`: they, and what they hold, can't be changed, moved or deleted here (a
 * Workspace's copy); else they're only marked (the Account's designer, where they're Locked).
 */
export interface DesignerLocks {
  ids: ReadonlySet<string>;
  enforced: boolean;
  label: string;
}

/**
 * Locking a common email's blocks (docs/adr/0067), from the Lock button on the selected block's
 * toolbar: for the Account's Owners and Admins, where they design it.
 */
export interface BlockLocking {
  /** Whether the block `id` is Locked in the draft. */
  locked: (id: string) => boolean;
  /** Locks or unlocks it. */
  set: (id: string, on: boolean) => void;
  /** While a change is on its way. */
  busy: boolean;
}

/** What every Element in the body reads while it renders. */
export interface DesignerView {
  access: DesignerAccess;
  /** The Locked blocks, marked. */
  locks: DesignerLocks | undefined;
  /** The Lock button on the selected block's toolbar; absent where blocks aren't locked here. */
  locking?: BlockLocking;
  /** With enforced Locks: every Element in a Locked block, read-only whatever `access` says. */
  lockedInside: ReadonlySet<string>;
  locale: string;
  texts: ElementTexts;
  inherited: ElementTexts;
  theme: DesignTheme;
  selected: string | undefined;
  /** Selects an Element; `extend` (a Shift-click) selects from the selected one to it instead. */
  select: (id: string, extend?: boolean) => void;
  /** Selects the email's background and card (a click on the card's own edge); absent without one. */
  selectFrame?: () => void;
  /** The Elements selected together (Shift-click), when more than one is. */
  multi: ReadonlySet<string> | undefined;
  /** The Workspace's Saved sections, for synced blocks; absent where there are none. */
  sections?: DesignerSections;
  /** While something is dragged: the Elements that can't take it (it and what it holds). */
  dragging:
    | {
        id: string;
        inside: ReadonlySet<string>;
        /** The lists that can't take it, and why: shown as unavailable, never as a place to drop. */
        refused: ReadonlyMap<ListId, string>;
      }
    | undefined;
  /** Where a drag from another list, or the palette, would land. */
  dropAt: { list: ListId; index: number } | undefined;
  /** The Element just added: highlighted a moment, and scrolled into view. */
  flash: string | undefined;
  /** The Element last added, while it stays selected: its Move up and Move down stand out. */
  placed: string | undefined;
  /** Moves an Element one place up or down in its list, and whether it can go each way. */
  move: (id: string, step: -1 | 1) => void;
  canMove: (id: string) => { up: boolean; down: boolean };
  /** Deletes an Element from the email; it can't while a Locked block is in it. */
  remove: (id: string) => void;
  canRemove: (id: string) => boolean;
  /** Variables in words with their sample ("First name · Ada"), on the canvas and in its text. */
  chipLabel?: (source: string) => string | undefined;
  /**
   * The selected text Element's text, edited in place on the canvas: its Slot's text, the
   * variables the picker offers there, and whether its Slot is Locked above. Undo and redo
   * remount it (`revision`).
   */
  /** Adds a new Element of `type` at `at` (a "+" between Elements on the canvas). */
  insertAt: (type: ElementType, at: { list: ListId; index: number }) => void;
  /**
   * Adds a Saved section at `at` (a "+" on the canvas), asking first how, as the palette does;
   * absent where there are no Saved sections.
   */
  insertSectionAt?: (section: SavedSection, at: { list: ListId; index: number }) => void;
  /** Why a new Element of `type` can't go into `list`, if it can't: the "+" shows it unavailable. */
  cannotInsert: (type: ElementType, list: ListId) => string | undefined;
  /** Replaces an Element (the canvas's image upload, a new Button's label and link). */
  changeElement: (next: Element, text?: { slot: string; value: string }) => void;
  /** Uploads an image file and answers its URL; absent where uploads aren't offered. */
  uploadImage?: (file: File) => Promise<string>;
  /** Where the Brand is asked for inline; absent where it isn't this designer's to change. */
  themeAsk?: ThemeAsk;
  /** The Button just added, whose label and link the canvas asks for at once. */
  askingButton: string | undefined;
  doneAsking: () => void;
  canvasText: {
    onText: (slot: string, value: string) => void;
    variables: readonly string[];
    lockedSlots: ReadonlySet<string>;
    revision: number;
    /** Under a text being edited on the canvas: the caller's word on it. */
    note?: (slot: string) => ReactNode;
  };
}

/**
 * Whether the canvas draws the email as a phone shows it (the Mobile view, docs/adr/0104), and
 * how: fitted by the phone rule, or kept as designed, where only a Text's own phone size changes
 * anything (docs/adr/0109). `false` off a phone.
 */
export const PhoneContext = createContext<false | DesignPhones>(false);

export const DesignerViewContext = createContext<DesignerView | undefined>(undefined);

export function useDesignerView(): DesignerView {
  const view = useContext(DesignerViewContext);
  if (!view) throw new Error("useDesignerView() needs a <BodyDesigner>");
  return view;
}
