import {
  elementSlotOf,
  isBand,
  type DesignPhones,
  type Element,
  type ElementType,
  type ListVariable,
  type SavedSection,
} from "@livery/contract";
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Modifier,
  type Over,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEventHandler,
  type ReactNode,
} from "react";
import { Button, SEGMENT } from "@/components/ui/button";
import { DisclosureSummary } from "@/components/ui/disclosure";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import {
  cardFrame,
  DesignerViewContext,
  PhoneContext,
  type Sides,
  type BlockLocking,
  type ThemeFrame,
  type ThemeAsk,
  type DesignerAccess,
  type DesignerLocks,
  type DesignerSections,
  type DesignerView,
  type DesignTheme,
} from "./context.ts";
import { SharedView, useDesignerView, type Device, type PreviewView } from "../device.ts";
import { PhoneFrame } from "@/components/phone-frame";
import { useHistory } from "./history.ts";
import { ADVANCED, DEVELOPER_TYPES, ICONS, PALETTE_LABELS } from "./palette.tsx";
import { useDeveloperDetails } from "../developer-mode.ts";
import { setHighlightFields, useHighlightFields } from "./field-highlight.ts";
import {
  type DesignerState,
  type ElementTexts,
  type ListId,
  BLOCK_HELP,
  PALETTE,
  ROOT,
  TYPE_LABELS,
  allLists,
  blockPlace,
  blockWords,
  breaksLocks,
  cannotPlace,
  cannotSync,
  createElement,
  detachSection,
  duplicateElement,
  elementIds,
  elementName,
  findElement,
  insertElement,
  insertElements,
  listElements,
  moveElement,
  places,
  removeElement,
  removeRun,
  replaceRun,
  scopeAt,
  sectionContent,
  sectionCopy,
  selectedRun,
  subtreeIds,
  syncedElement,
  syncedName,
  textsOf,
  updateElement,
  withText,
  withoutClashes,
} from "./model.ts";
import {
  AddSectionDialog,
  PaletteSections,
  RunProperties,
  SaveSectionDialog,
  SyncedProperties,
} from "./sections.tsx";
import type { EmailFrameParts } from "./frame.ts";
import { FrameView } from "./frame-view.tsx";
import { FrameEntry, FRAME_ID, FRAME_NAME, FrameSummary } from "./frame-settings.tsx";
import { PHONE_WORDS_CSS } from "./phone.ts";
import { Properties } from "./properties.tsx";
import { loadRichText } from "./rich-text-loader.tsx";
import {
  ElementList,
  openLinkOnCanvas,
  outsideCard,
  selectNewText,
  type DragData,
} from "./tree.tsx";

export { FrameHeading } from "./frame-settings.tsx";
export type {
  BlockLocking,
  ThemeFrame,
  ThemeAsk,
  DesignerAccess,
  DesignerLocks,
  DesignTheme,
} from "./context.ts";
export type { DesignerState, ElementTexts } from "./model.ts";

export interface BodyDesignerProps {
  /** Where the designer starts. It keeps its own state, and its undo history, from then on. */
  initial: DesignerState;
  /** Element Slot text from the levels above, shown where this level has none of its own. */
  inherited?: ElementTexts;
  /** The locale whose Element text is shown and edited. */
  locale: string;
  /** The Template's variables, for the picker and conditionals. */
  variables: readonly string[];
  /** The lists among them, for repeats; inside one, its item's fields join the picker. */
  lists?: readonly ListVariable[];
  theme: DesignTheme;
  /** What may change; on a phone-width screen `design` becomes `text`. */
  access: DesignerAccess;
  /** Why `access` is `text` or `read`, shown above the designer. */
  notice?: ReactNode;
  /** Element Slots Locked above this level: their text is read-only. */
  lockedSlots?: ReadonlySet<string>;
  /** A common email's Locked blocks: marked, and with `enforced` not to be changed here. */
  locks?: DesignerLocks;
  /** The Lock button on the selected block's toolbar, where blocks are Locked (a common email). */
  locking?: BlockLocking;
  /** Beside the selected block's name in Properties: its caller's "⋯" menu for it. */
  blockMenu?: (element: Element, name: string) => ReactNode;
  /**
   * Shown under an Element's text field, for its caller's word on that Slot: where its text comes
   * from, its Lock and the actions on it, given what may change as shown (`access`, after a
   * phone's). In its place, a Locked Slot says "Locked above this level."
   */
  slotStatus?: (slot: string, access: DesignerAccess) => ReactNode;
  /** Under a text edited on the canvas: the caller's word on it. */
  canvasNote?: (slot: string) => ReactNode;
  /**
   * Each new state (an edit, an undo or a redo), to save, in the event that made it (so the
   * caller can mark it unsaved at once). Not called for `initial`.
   */
  onChange: (state: DesignerState) => void;
  /**
   * The real compiled email of the saved drafts, which the toolbar's third view shows in the
   * canvas's place: "Inbox" when it shows a phone's inbox (`inbox`, PreviewPane), else "Preview".
   */
  preview: ReactNode;
  /** `preview` shows a phone's inbox, with the email opened in dark mode. */
  inbox?: boolean;
  /**
   * The email's background and card, selected by a click on the page around the card or on the
   * card's own edge, and offered by name where nothing is selected: the Brand's settings for
   * them, to change (`settings`) or to see, with who can change them. Without it, they aren't
   * offered.
   */
  themeFrame?: ThemeFrame;
  /**
   * Uploads an image for an image Element and gives back its permanent URL. Without it, an image
   * is only set by its URL.
   */
  uploadImage?: (file: File) => Promise<string>;
  /**
   * Where a Logo block with no Brand logo, or a button in the Brand's colour while the Brand has
   * none of its own, asks for it and saves it to the Brand (story 4). Without it, they only say
   * the Brand has none.
   */
  themeAsk?: ThemeAsk;
  /** Variables in words with their sample ("First name · Ada"); without it, their Liquid. */
  chipLabel?: (source: string) => string | undefined;
  /**
   * The email's frame around the body (the Layout's header and footer), drawn dimmed above and
   * below the blocks, with the link to where it's edited (`edit`).
   */
  frame?: { parts: EmailFrameParts; edit: ReactNode };
  /**
   * What Undo does once this history has nothing left to undo, such as bringing back the drafts
   * "Go back to the live version" dropped, while that can still be undone.
   */
  undoBefore?: () => void;
  /** The email being designed: its canvas keeps Mobile while it's open, not for another. */
  deviceKey?: string;
  /**
   * A block to select now, scrolled into view (a link from "Ready to send?"); each new one is
   * selected in turn. `onSelected` is called once it's taken, found or not.
   */
  select?: string;
  /** In `select`, a link to open: a text's in its editor, a button's or image's Link field. */
  selectLink?: { url: string; text?: string };
  onSelected?: () => void;
  /**
   * Saved sections (docs/adr/0066): the palette's Sections, "Save as section" for the selected
   * blocks, and what synced blocks show. Absent: no sections here.
   */
  sections?: DesignerSections;
  /** At the toolbar's end, after the views: its caller's own control, such as the languages. */
  toolbarEnd?: ReactNode;
}

/** Below this width the design is read-only (dragging needs more room); its text isn't. */
const EDITABLE_WIDTH = "(min-width: 640px)";

/** The padding of a card whose Layout sets none: MJML's own for a section, as the email has. */
/** The Blocks down the canvas's side and the gap to it; Properties beside it and their gap. */
const SIDE_PALETTE = 152 + 8;
const SIDE_PROPERTIES = 256 + 8;
/** Properties beside the canvas with the Blocks across the top, and their gap. */
const BESIDE_PROPERTIES = 240 + 16;
const CANVAS_PADDING: Sides = ["20px", "0px", "20px", "0px"];

/**
 * The card's rounded corners over a band that reaches its top or bottom edge (docs/adr/0110),
 * as the email clips it: over each of those corners, what's outside the card's curve is painted
 * the card's border colour, or the page's where it has no border. None for square corners.
 */
function BandCorners({
  corners,
  top,
  bottom,
  page,
  border,
  borderWidth,
}: {
  corners: Sides;
  top: boolean;
  bottom: boolean;
  page: string;
  border: string | undefined;
  borderWidth: number;
}) {
  const behind = border === undefined ? page : (border.trim().split(/\s+/).at(-1) ?? page);
  const cornersAt = [
    ["top-0 left-0", "100% 100%", top],
    ["top-0 right-0", "0% 100%", top],
    ["bottom-0 right-0", "0% 0%", bottom],
    ["bottom-0 left-0", "100% 0%", bottom],
  ] as const;
  return cornersAt.map(([place, at, shown], index) => {
    // Inside the card's border: the curve's own radius less the border.
    const radius = Number.parseFloat(corners[index]!) - borderWidth;
    if (!shown || !(radius > 0)) return null;
    return (
      <span
        key={place}
        aria-hidden
        data-testid="card-corner"
        className={cn("pointer-events-none absolute z-[1]", place)}
        style={{
          width: radius,
          height: radius,
          background: `radial-gradient(circle at ${at}, transparent ${radius - 0.5}px, ${behind} ${radius + 0.5}px)`,
        }}
      />
    );
  });
}

const NO_SLOTS: ReadonlySet<string> = new Set();
/** Why a block can't go into a Locked one. */
const LOCKED_LIST = "That block is locked, so nothing can be added or moved into it";

/** "Locked by Elevated Living" as a sentence says it: "locked by Elevated Living". */
function lockedWords(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}
const NO_TEXTS: ElementTexts = {};
const NO_LISTS: readonly ListVariable[] = [];

/** The canvas's devices, then the email as it's sent (`preview`), in the canvas's place. */
const VIEWS: readonly PreviewView[] = ["Desktop", "Mobile", "Inbox"];

const VIEW_TITLES: Record<PreviewView, string> = {
  Desktop: "The email at a computer's width",
  Mobile: "The email at a phone's width",
  Inbox: "The email in a phone's inbox, and opened in dark mode",
};
/** The third view's name and title where `preview` has no inbox: the sent email. */
const SENT_VIEW = { name: "Preview", title: "The email as it's sent, with its fields' examples" };

/**
 * The drag-and-drop body designer: Elements to add on the left, the body in the middle (drawn as
 * the email looks, at the width of the device chosen; the compiled email opens in a dialog), the
 * selected Element's properties on the right. Every drag has a keyboard path (Space, the arrow keys, Space) that dnd-kit
 * announces, and every Element in the palette can be added with Enter: after the selected
 * Element, in its column, conditional or repeat, announced too; a "+" adds right where it is. It
 * knows nothing of levels or the API: its caller stores each state it reports (`onChange`).
 */
export function BodyDesigner({
  initial,
  inherited = NO_TEXTS,
  locale,
  variables,
  lists = NO_LISTS,
  theme,
  access: given,
  notice,
  lockedSlots = NO_SLOTS,
  locks,
  locking,
  blockMenu,
  slotStatus,
  canvasNote,
  onChange,
  preview,
  inbox = false,
  uploadImage,
  themeAsk,
  themeFrame,
  chipLabel,
  frame,
  undoBefore,
  deviceKey = "",
  select,
  selectLink,
  onSelected,
  sections,
  toolbarEnd,
}: BodyDesignerProps) {
  const wide = useMediaQuery(EDITABLE_WIDTH);
  // The room the designer's panes share, as the window and the page around it leave it.
  const gridRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number>();
  // How tall the Blocks are across the canvas's top: what lies over the canvas stays under them.
  const [blocksBar, setBlocksBar] = useState(0);
  const [canvasTop, setCanvasTop] = useState<string>();
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return undefined;
    const measure = () => {
      const style = getComputedStyle(grid);
      setRoom(
        grid.clientWidth -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight),
      );
      const bar = grid.querySelector<HTMLElement>(":scope > .palette:not([data-side])");
      const height = bar?.offsetHeight ?? 0;
      setBlocksBar(height);
      // On the canvas, what stays under the page's header (a block's tools, the text's toolbar,
      // the "+" menu) stays under the Blocks too: its top is theirs, in rem as the header's is.
      const raw = getComputedStyle(grid).getPropertyValue("--designer-top").trim();
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const header = Number.parseFloat(raw);
      const top = Number.isFinite(header) ? (raw.endsWith("px") ? header / rem : header) : 1;
      setCanvasTop(height > 0 ? `${String(top + height / rem)}rem` : undefined);
    };
    measure();
    // On the next frame: what's measured changes the layout it's measured in.
    let next = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(next);
      next = requestAnimationFrame(measure);
    });
    observer.observe(grid);
    for (const child of grid.children) observer.observe(child);
    return () => {
      cancelAnimationFrame(next);
      observer.disconnect();
    };
  }, []);
  const access: DesignerAccess = wide || given !== "design" ? given : "text";
  const history = useHistory(initial);
  const { design, texts } = history.present;
  // Every Element in a Locked block; enforced, none of them changes here, and a list in one
  // can't take another.
  const inLockedBlock = useMemo(() => {
    const inside = new Set<string>();
    for (const id of locks?.ids ?? []) {
      const element = findElement(design.elements, id);
      if (element) for (const held of subtreeIds(element)) inside.add(held);
    }
    return inside;
  }, [design, locks]);
  const lockedInside = locks?.enforced ? inLockedBlock : NO_SLOTS;
  const lockedList = (list: ListId) =>
    list !== ROOT && lockedInside.has(list.split("/")[0]!) ? LOCKED_LIST : undefined;
  /** Whether the Element `id` is a Locked block, or holds one. */
  const holdsLocked = (id: string) => {
    const element = findElement(design.elements, id);
    return element !== undefined && [...subtreeIds(element)].some((held) => lockedInside.has(held));
  };
  const [selected, setSelectedOnly] = useState<string>();
  // The other end of a Shift-click's run of blocks, in the selected one's list.
  const [through, setThrough] = useState<string>();
  const setSelectedElement = (id: string | undefined) => {
    setSelectedOnly(id);
    setThrough(undefined);
  };
  // "Save as section": the blocks being saved; adding a section: the one being added.
  const [saving, setSaving] = useState<string[]>();
  const [adding, setAdding] = useState<SavedSection>();
  // Where the section being added goes, when a "+" on the canvas asked for it there.
  const addingAt = useRef<{ list: ListId; index: number } | undefined>(undefined);
  // The canvas is the email as it looks: one Desktop / Mobile / Inbox switch narrows it to a
  // phone's width or shows the email as it's sent, in the inbox (or, without one, on its own).
  const viewState = useDesignerView(deviceKey);
  const [view, setView] = viewState;
  // Fields tinted on the canvas, or (off) in the email's own colours, as recipients read them.
  const highlightFields = useHighlightFields();
  const device: Device = view === "Mobile" ? "Mobile" : "Desktop";
  // The phone is drawn where there's room for one: a phone's own window is the phone.
  const phone = device === "Mobile" && wide;
  // The canvas draws the email at a phone's sizes on the Mobile view (docs/adr/0104). A window as
  // narrow as a phone's edits at the sizes set, so a size typed is the size shown.
  const phoneSizes = device === "Mobile";
  const [drag, setDrag] = useState<{
    active: Active;
    inside: ReadonlySet<string>;
    /** The lists that can't take what's dragged, and why: marked from the drag's start. */
    refused: ReadonlyMap<ListId, string>;
  }>();
  const [dropAt, setDropAt] = useState<{ list: ListId; index: number }>();
  // Why what's dragged can't go where the pointer is: said beside it, and no place is marked.
  const [refusedHere, setRefusedHere] = useState<string>();
  // What was just done, or why it wasn't: a short notice beside where it was done, gone again
  // after a few seconds.
  const [toast, setToast] = useState<{ text: string; at: NoticePlace }>();
  const said = toast?.text ?? "";
  const lastPointer = useRef<{ x: number; y: number; at: number } | undefined>(undefined);
  const setSaid = (text: string) => {
    setToast(text ? { text, at: noticePlace(lastPointer.current, sectionRef.current) } : undefined);
  };
  useEffect(() => {
    if (!toast) return undefined;
    // Long enough to read: a few seconds, and longer for a longer sentence.
    const timer = setTimeout(() => setToast(undefined), 4000 + toast.text.length * 40);
    return () => clearTimeout(timer);
  }, [toast]);
  // For screen readers only: what was added ("Image added."); the canvas highlights it.
  const [added, setAdded] = useState("");
  const [flash, setFlash] = useState<string>();
  // The Element last added: its Move up and Move down stand out while it stays selected.
  const [placed, setPlaced] = useState<string>();
  // Where the pointer is while dragging: a drop over an Element's lower half goes after it.
  const pointer = useRef<number | undefined>(undefined);
  const sectionRef = useRef<HTMLElement>(null);
  // The rich editor is fetched as the canvas opens, so the first text selected is editable at
  // once (rich-text-loader.tsx). A failed load is tried again by the field itself.
  useEffect(() => {
    loadRichText().catch(() => {});
  }, []);
  useEffect(() => {
    if (!flash) return undefined;
    const timer = setTimeout(() => setFlash(undefined), 1600);
    return () => clearTimeout(timer);
  }, [flash]);

  // Every state after the first goes to the caller as it's made: edits, undos and redos alike.
  const report = useRef(onChange);
  report.current = onChange;
  // One check for every way a design changes (delete, columns, a section, a paste): none may
  // change, move or delete a Locked block, or the API refuses the design and the email is stuck.
  const commit = (next: DesignerState, run?: string): boolean => {
    if (locks?.enforced && breaksLocks(history.present.design, next.design, locks.ids)) {
      setSaid(
        `That would change, move or delete a block ${lockedWords(locks.label)}, so it wasn't done.`,
      );
      return false;
    }
    history.push(next, run);
    report.current(next);
    return true;
  };
  // The canvas's text editor is made once per Element: it reads the latest of these as it types.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const designRef = useRef(design);
  designRef.current = design;

  // A block asked for from outside: selected, and highlighted where it is.
  const selectedOutside = useRef(onSelected);
  selectedOutside.current = onSelected;
  const linkAsked = useRef(selectLink);
  linkAsked.current = selectLink;
  useEffect(() => {
    if (!select) return undefined;
    const element = findElement(designRef.current.elements, select);
    const link = linkAsked.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (element) {
      // A text's link opens in its editor on the canvas; any other block's in its Link field.
      if (link && element.type === "text" && access !== "read") openLinkOnCanvas(element.id, link);
      // From the Inbox view, back to the canvas first: the block is there to scroll to.
      if (view === "Inbox") setView(device);
      setSelected(select);
      setFlash(select);
      if (link && element.type !== "text") {
        timer = setTimeout(() => {
          const label = [...(sectionRef.current?.querySelectorAll("label") ?? [])].find(
            (candidate) => candidate.textContent?.trim() === "Link",
          );
          const field = label?.htmlFor ? document.getElementById(label.htmlFor) : null;
          field?.scrollIntoView({ block: "center" });
          field?.focus({ preventScroll: true });
        }, 50);
      }
    }
    selectedOutside.current?.();
    return () => clearTimeout(timer);
  }, [select]);
  const textsRef = useRef(texts);
  textsRef.current = texts;
  const undo = () => {
    if (!history.canUndo) {
      undoBefore?.();
      return;
    }
    const now = history.undo();
    if (now) report.current(now);
  };
  const redo = () => {
    const now = history.redo();
    if (now) report.current(now);
  };

  // Undo steps through what's on screen: an edit in another locale isn't, so a locale change
  // starts the history again.
  const shownLocale = useRef(locale);
  const { clear } = history;
  useEffect(() => {
    if (shownLocale.current === locale) return;
    shownLocale.current = locale;
    clear();
  }, [locale, clear]);

  const selectedElement = selected ? findElement(design.elements, selected) : undefined;
  // The email's background and card, selected in a block's place.
  const frameSelected = selected === FRAME_ID && themeFrame !== undefined;
  const selectFrame = themeFrame ? () => setSelected(FRAME_ID) : undefined;
  const run = selected ? selectedRun(design.elements, selected, through) : [];
  const multi = run.length > 1 ? new Set(run) : undefined;
  const sectionOf = (id: string) => sections?.list.find((section) => section.id === id);
  // Inside a repeat, the picker offers its item's fields too, and a repeat its item's lists.
  const selectedPlace = selected ? places(design.elements).get(selected) : undefined;
  const scope = selectedPlace
    ? scopeAt(design, selectedPlace.list, variables, lists)
    : { variables, lists };
  const nameOf = (element: Element) =>
    element.type === "synced"
      ? syncedName(sectionOf(element.sectionId)?.name)
      : elementName(element, locale, texts, inherited);
  const [askingButton, setAskingButton] = useState<string>();
  const addRef = useRef(add);
  addRef.current = add;
  const moveRef = useRef(moveBy);
  moveRef.current = moveBy;
  const removeRef = useRef(remove);
  removeRef.current = remove;
  const holdsLockedRef = useRef(holdsLocked);
  holdsLockedRef.current = holdsLocked;
  const cannotInsertRef = useRef(cannotInsert);
  cannotInsertRef.current = cannotInsert;

  function setSelected(id: string | undefined) {
    setSelectedElement(id);
    // A tap on the block again brings a phone's closed Properties sheet back.
    setSheetClosedFor(undefined);
  }

  /** A click selects a block; a Shift-click, the run from the selected one to it. */
  function selectWith(id: string, extend = false) {
    if (extend && access === "design" && selected && selected !== id) {
      setThrough(id);
    } else setSelected(id);
  }

  /** Where a Saved section goes: where the palette adds. */
  function sectionPlace(): { list: ListId; index: number } {
    return wantedPlace();
  }

  /**
   * Where the palette adds: after the selection, in its Box or column, or (nothing selected) at
   * the end of the email.
   */
  function wantedPlace(): { list: ListId; index: number } {
    const place = selected ? places(design.elements).get(selected) : undefined;
    return place ? { list: place.list, index: place.index + 1 } : endOf(ROOT);
  }

  /** The place at the top level right after the top-level block that holds `list`. */
  function afterTopLevel(list: ListId): number {
    const all = places(design.elements);
    let at = list;
    while (at !== ROOT) {
      const place = all.get(at.slice(0, at.lastIndexOf("/")));
      if (!place) return design.elements.length;
      if (place.list === ROOT) return place.index + 1;
      at = place.list;
    }
    return design.elements.length;
  }

  /**
   * Where a block goes when the place asked for can't take it: right below the top-level block
   * holding that place, and what a sentence calls that ("below 2 columns").
   */
  function insteadOf(list: ListId): { place: { list: ListId; index: number }; words: string } {
    const index = afterTopLevel(list);
    const above = design.elements[index - 1];
    return {
      place: { list: ROOT, index },
      words: above && list !== ROOT ? `below ${nameOf(above)}` : "at the end of the email",
    };
  }

  /**
   * Adds a Saved section where the palette adds: synced, one block at the top level (after the
   * top-level block holding the selection); else a copy of its blocks, the email's own.
   */
  function addSection(section: SavedSection, sync: boolean) {
    const wanted = addingAt.current ?? sectionPlace();
    const instead = insteadOf(wanted.list);
    if (sync) {
      const element = syncedElement(section.id);
      const index = wanted.list === ROOT ? wanted.index : instead.place.index;
      // Its blocks keep their IDs in the email: one of this email's own with the same ID gets
      // another, or the email couldn't be published.
      const own = withoutClashes({ design, texts }, elementIds(section.content.design.elements));
      if (!commit({ design: insertElement(own.design, element, ROOT, index), texts: own.texts })) {
        return;
      }
      setSelectedElement(element.id);
      setFlash(element.id);
      setPlaced(element.id);
      if (wanted.list !== ROOT) {
        // Not where it was asked for: that's worth saying on screen.
        setSaid(
          `A synced section can't go inside another block. "${section.name}" was added ${instead.words} instead.`,
        );
        return;
      }
    } else {
      const copy = sectionCopy(section.content);
      const refusedIn = (list: ListId) =>
        lockedList(list) ??
        copy.elements
          .map((element) => cannotPlace(design, element, list))
          .find((why) => why !== undefined);
      const wantedRefused = refusedIn(wanted.list);
      const target = wantedRefused ? instead.place : wanted;
      const refused = refusedIn(target.list);
      if (refused) {
        setSaid(`"${section.name}" wasn't added: ${refused}.`);
        return;
      }
      if (
        !commit(
          insertElements({ design, texts }, copy.elements, copy.texts, target.list, target.index),
        )
      ) {
        return;
      }
      const first = copy.elements[0]?.id;
      setSelectedElement(first);
      setFlash(first);
      setPlaced(first);
      if (wantedRefused) {
        setSaid(`${wantedRefused}. "${section.name}" was added ${instead.words} instead.`);
        return;
      }
    }
    setSaid("");
    setAdded(`${section.name} added.`);
  }

  /** "Save as section": `ids` saved, and with `sync` replaced here by the synced section. */
  async function saveSection(ids: readonly string[], name: string, sync: boolean) {
    if (!sections) return;
    const now = { design: designRef.current, texts: textsRef.current };
    // The section's blocks get IDs of their own, so another email from the same template, with
    // its own blocks of those IDs, can hold it synced.
    const copy = sectionCopy(sectionContent(now, ids));
    const section = await sections.save(name, {
      design: { version: 1, elements: copy.elements },
      texts: copy.texts,
    });
    // The design as it is now, once it's saved: edits made meanwhile stay.
    const latest = { design: designRef.current, texts: textsRef.current };
    if (sync && ids.every((id) => findElement(latest.design.elements, id))) {
      const element = syncedElement(section.id);
      if (commit(replaceRun(latest, ids, element))) {
        setSelectedElement(element.id);
        setFlash(element.id);
      }
    }
    setSaid(`Saved "${name}". Add it to any email from Blocks › Sections.`);
  }

  /**
   * Adds an Element of `type` where `at` says (a drop, a "+"), else after the selected Element (in
   * its list), else at the end of the body, and
   * says where it went: the new Element is highlighted a moment and scrolled into view.
   */
  function add(type: ElementType, at?: { list: ListId; index: number }, picked = false) {
    const created = createElement(type, variables, lists);
    if (!created) return;
    const place = selected ? places(design.elements).get(selected) : undefined;
    const beside = place && { list: place.list, index: place.index + 1 };
    const wanted = at ?? beside ?? endOf(ROOT);
    const wantedRefused =
      wanted && (lockedList(wanted.list) ?? cannotPlace(design, created.element, wanted.list));
    const name = `A new ${blockWords(type)}`;
    // A drop or a "+" names its very place: refused there, nothing is added (the canvas marked
    // no place for it, and its "+" didn't offer it).
    if (at && wantedRefused) {
      setSaid(`${name} wasn't added: ${wantedRefused}.`);
      return;
    }
    // From the palette, where the selection is can't take it (columns in a column, a box in a
    // box): right below the top-level block holding that place, and said.
    const instead = wantedRefused ? insteadOf(wanted.list) : undefined;
    const target = instead?.place ?? wanted;
    const refused = cannotPlace(design, created.element, target.list);
    if (refused) {
      setSaid(`${name} wasn't added: ${refused}.`);
      return;
    }
    const next = insertElement(design, created.element, target.list, target.index);
    if (!commit({ design: next, texts: { ...texts, ...created.texts } })) return;
    // A new Text from Blocks opens with its words selected, to be typed over.
    if (type === "text" && (!at || picked)) selectNewText(created.element.id);
    // Selected: the next block from the palette goes after this one, in the same list.
    setSelectedElement(created.element.id);
    setFlash(created.element.id);
    setPlaced(created.element.id);
    // A new Button asks for its label and link right away, on the canvas.
    if (type === "button") setAskingButton(created.element.id);
    if (!at || picked) {
      if (instead) {
        // Not where it was asked for: that's worth saying on screen.
        setSaid(
          `${wantedRefused}. The new ${blockWords(type)} was added ${instead.words} instead.`,
        );
      } else {
        setSaid("");
        setAdded(`${TYPE_LABELS[type]} added.`);
      }
    }
  }

  /** Why a new block of `type` can't go into `list`, for a "+" that offers it there. */
  function cannotInsert(type: ElementType, list: ListId): string | undefined {
    const locked = lockedList(list);
    if (locked) return locked;
    const created = createElement(type, variables, lists);
    return created ? cannotPlace(design, created.element, list) : "This email has nothing for it";
  }

  function endOf(list: ListId) {
    return { list, index: listElements(design.elements, list)?.length ?? 0 };
  }

  /** Whether an Element can move up and down in its list. */
  function movable(id: string | undefined): { up: boolean; down: boolean } {
    const place = id ? places(design.elements).get(id) : undefined;
    const count = place ? (listElements(design.elements, place.list)?.length ?? 0) : 0;
    return { up: (place?.index ?? 0) > 0, down: place ? place.index < count - 1 : false };
  }

  /** Moves an Element one place up or down in its list. */
  function moveBy(id: string, step: -1 | 1) {
    const place = places(design.elements).get(id);
    if (!place) return;
    const count = listElements(design.elements, place.list)?.length ?? 0;
    const index = place.index + step;
    if (index < 0 || index >= count) return;
    commit({ design: moveElement(design, id, place.list, index), texts });
    setSaid(step < 0 ? "Moved up." : "Moved down.");
  }

  function remove(id: string) {
    // Its bin is greyed; pressed all the same, it says why nothing happened.
    if (holdsLocked(id)) {
      setSaid(
        locks?.ids.has(id)
          ? `Not deleted: it's ${lockedWords(locks.label)}, and stays in this email.`
          : `Not deleted: it holds a block ${lockedWords(locks?.label ?? "")}, which stays in this email.`,
      );
      return;
    }
    const next = removeElement(design, id);
    if (commit({ design: next, texts: textsOf(next, texts) })) setSelected(undefined);
  }

  /** Where a drop on `over` puts the dragged Element, counted as `moveElement` counts. */
  function dropTarget(active: Active, over: Over | null) {
    if (!over) return undefined;
    const data = over.data.current as DragData | undefined;
    const moving = String(active.id);
    const from = places(design.elements).get(moving);
    if (data?.kind === "end") {
      const items = listElements(design.elements, data.list) ?? [];
      const index = items.filter((item) => item.id !== moving).length;
      return { list: data.list, index, count: index + 1, listName: data.listName };
    }
    if (data?.kind !== "element") return undefined;
    const to = places(design.elements).get(String(over.id));
    if (!to) return undefined;
    const count = (listElements(design.elements, to.list) ?? []).length;
    const sameList = from?.list === to.list;
    // From the palette or another list, over an Element's lower half: the place after it, as
    // the "+" below it would add.
    const y = pointer.current;
    const after = !sameList && y !== undefined && y > over.rect.top + over.rect.height / 2 ? 1 : 0;
    return {
      list: to.list,
      index: to.index + after,
      count: sameList ? count : count + 1,
      listName: data.listName,
      sameList,
    };
  }

  /** Why the dragged thing can't go to `list`, if it can't. */
  function refusal(active: Active, list: ListId): string | undefined {
    const locked = lockedList(list);
    if (locked) return locked;
    const data = active.data.current as (DragData & { type?: ElementType }) | undefined;
    if (data?.kind === "palette") {
      const created = createElement(data.type!, variables, lists);
      return created ? cannotPlace(design, created.element, list) : "Nothing to test or repeat";
    }
    const element = findElement(design.elements, String(active.id));
    if (!element) return "It isn't in the design";
    if (list !== ROOT && subtreeIds(element).has(list.split("/")[0]!)) {
      return "A block can't go inside itself";
    }
    return cannotPlace(removeElement(design, element.id), element, list);
  }

  function onDragStart({ active, activatorEvent }: DragStartEvent) {
    const element = findElement(design.elements, String(active.id));
    pointer.current = pointerY(activatorEvent, 0);
    // Every list that can't take it is known, and marked, before the pointer reaches one.
    const refused = new Map<ListId, string>();
    for (const list of allLists(design)) {
      const why = refusal(active, list);
      if (why) refused.set(list, why);
    }
    setRefusedHere(undefined);
    setDrag({ active, inside: element ? subtreeIds(element) : new Set(), refused });
  }

  function onDragOver({ active, over }: DragOverEvent) {
    const target = dropTarget(active, over);
    const palette = (active.data.current as DragData | undefined)?.kind === "palette";
    // A place that can't take it is never marked: why is said beside the pointer instead.
    const why = target && !target.sameList ? refusal(active, target.list) : undefined;
    setRefusedHere(why);
    // Within its own list, the list itself makes room; elsewhere, a line marks the spot.
    const next = target && !why && (palette || !target.sameList) ? target : undefined;
    setDropAt((was) =>
      was?.list === next?.list && was?.index === next?.index ? was : next && { ...next },
    );
  }

  function onDragMove(event: DragMoveEvent) {
    pointer.current = pointerY(event.activatorEvent, event.delta.y);
    // Over the same Element, its other half is another place.
    onDragOver(event);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setDrag(undefined);
    setDropAt(undefined);
    setRefusedHere(undefined);
    const target = dropTarget(active, over);
    pointer.current = undefined;
    if (!target) return;
    const data = active.data.current as (DragData & { type?: ElementType }) | undefined;
    const why = target.sameList ? undefined : refusal(active, target.list);
    if (why) {
      // Dropped there all the same: nothing moved, and the designer says why.
      setSaid(
        `${nameOfDrag(active)} wasn't ${data?.kind === "palette" ? "added" : "moved"}: ${why}.`,
      );
      return;
    }
    if (data?.kind === "palette") {
      add(data.type!, target);
      return;
    }
    const id = String(active.id);
    const from = places(design.elements).get(id);
    if (from?.list === target.list && from.index === target.index) return;
    // What an earlier drop said is over: taken away now, never while something is dragged.
    if (commit({ design: moveElement(design, id, target.list, target.index), texts })) setSaid("");
  }

  // dnd-kit re-subscribes its announcer whenever this object changes, and can miss a move
  // while it does: one object for the designer's life, reading the latest design.
  const drops = useRef({ dropTarget, refusal });
  drops.current = { dropTarget, refusal };
  const announcements = useMemo<Announcements>(
    () => ({
      onDragStart: ({ active }) => `Picked up ${nameOfDrag(active)}.`,
      onDragOver: ({ active, over }) => {
        // Still over its own place, as when just picked up: "Picked up" says it.
        if (over?.id === active.id) return undefined;
        const target = drops.current.dropTarget(active, over);
        if (!target) return `${nameOfDrag(active)} isn't over a place to drop it.`;
        const refused = drops.current.refusal(active, target.list);
        if (refused) return `${nameOfDrag(active)} can't go here: ${refused}.`;
        return `${nameOfDrag(active)} will go to position ${target.index + 1} of ${target.count} in ${target.listName}.`;
      },
      onDragEnd: ({ active, over }) => {
        const target = drops.current.dropTarget(active, over);
        if (!target) return `${nameOfDrag(active)} was dropped back where it was.`;
        const refused = drops.current.refusal(active, target.list);
        if (refused) return `${nameOfDrag(active)} wasn't moved: ${refused}.`;
        return `${nameOfDrag(active)} was dropped at position ${target.index + 1} of ${target.count} in ${target.listName}.`;
      },
      onDragCancel: ({ active }) => `Moving ${nameOfDrag(active)} was cancelled.`,
    }),
    [],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const context: DesignerView = useMemo(
    () => ({
      access,
      locks,
      locking,
      lockedInside,
      locale,
      texts,
      inherited,
      theme,
      selected,
      select: selectWith,
      selectFrame,
      multi,
      sections,
      dragging: drag && {
        id: String(drag.active.id),
        inside: drag.inside,
        refused: drag.refused,
      },
      dropAt,
      cannotInsert: (type, list) => cannotInsertRef.current(type, list),
      flash,
      placed: placed === selected ? placed : undefined,
      move: (id, step) => moveRef.current(id, step),
      canMove: (id) => movable(id),
      remove: (id) => removeRef.current(id),
      canRemove: (id) => !holdsLockedRef.current(id),
      chipLabel,
      insertAt: (type, at) => addRef.current(type, at, true),
      insertSectionAt: sections
        ? (section, at) => {
            addingAt.current = at;
            setAdding(section);
          }
        : undefined,
      changeElement: (next, text) =>
        commitRef.current(
          {
            design: updateElement(designRef.current, next.id, () => next),
            texts: text
              ? withText(textsRef.current, text.slot, locale, text.value)
              : textsRef.current,
          },
          `${next.id}:canvas`,
        ),
      uploadImage,
      themeAsk,
      askingButton,
      doneAsking: () => setAskingButton(undefined),
      canvasText: {
        onText: (slot, value) =>
          commitRef.current(
            { design: designRef.current, texts: withText(textsRef.current, slot, locale, value) },
            `text:${slot}:${locale}`,
          ),
        variables: scope.variables,
        lockedSlots,
        revision: history.revision,
        note: canvasNote,
      },
    }),
    [
      access,
      locks,
      locking,
      lockedInside,
      locale,
      texts,
      inherited,
      theme,
      selected,
      themeFrame !== undefined,
      through,
      sections,
      drag,
      dropAt,
      design,
      flash,
      placed,
      chipLabel,
      scope.variables,
      lockedSlots,
      history.revision,
      uploadImage,
      themeAsk,
      askingButton,
      canvasNote,
    ],
  );

  function onKeyDown(event: KeyboardEvent) {
    const target = event.target as HTMLElement;
    // Escape leaves the email's background and card (on a phone, its sheet closes first).
    if (
      event.key === "Escape" &&
      frameSelected &&
      !sheetOpen &&
      !event.defaultPrevented &&
      !overlayOpen() &&
      !ownsTyping(target)
    ) {
      event.preventDefault();
      setSelected(undefined);
      return;
    }
    if (access === "read") {
      // A phone's sheet closes with Escape, whoever is looking.
      if (event.key === "Escape" && sheetOpen && !event.defaultPrevented) {
        event.preventDefault();
        closeSheet();
      }
      return;
    }
    // Escape in the text edited on the canvas leaves it, back to the Element itself.
    if (
      event.key === "Escape" &&
      selected &&
      target.closest('[data-testid="email-body"] [contenteditable="true"]')
    ) {
      event.preventDefault();
      const id = selected;
      setSelected(undefined);
      requestAnimationFrame(() =>
        sectionRef.current
          ?.querySelector<HTMLElement>(`li[data-element="${id}"] button[aria-pressed]`)
          ?.focus(),
      );
      return;
    }
    // Escape closes a phone's Properties sheet, back to the block.
    if (event.key === "Escape" && sheetOpen && !event.defaultPrevented) {
      event.preventDefault();
      closeSheet();
      return;
    }
    // A dialog of the designer's is another place: its keys are its own.
    if (!sectionRef.current?.contains(target)) return;
    shortcut(event.nativeEvent, target);
  }

  /**
   * Undo, redo and Delete, for a key pressed in the designer or nowhere in particular (the
   * page itself), never in a text field: that has its own undo and Backspace.
   */
  function shortcut(event: globalThis.KeyboardEvent, target: HTMLElement) {
    if (access === "read" || ownsTyping(target)) return;
    // Something open over the designer (a dialog, a menu, a phone's Properties) has the keys,
    // wherever the focus fell: Delete there never removes the block behind it.
    if (sheetOpen || overlayOpen()) return;
    const mod = event.metaKey || event.ctrlKey;
    // By the key's place, not its letter: on a Cyrillic or Greek layout Z types another letter.
    if (mod && event.code === "KeyZ") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (mod && event.code === "KeyY") {
      event.preventDefault();
      redo();
    } else if (
      (event.key === "Delete" || event.key === "Backspace") &&
      !mod &&
      !event.altKey &&
      // A menu of choices takes letters, and Backspace among them.
      !target.closest("select") &&
      access === "design" &&
      selectedElement &&
      selected &&
      !drag &&
      view !== "Inbox"
    ) {
      event.preventDefault();
      if (!multi) remove(selected);
      else if (run.some(holdsLocked)) {
        setSaid(
          `Not deleted: a block ${lockedWords(locks?.label ?? "")} is among them, and stays in this email.`,
        );
      } else if (commit(removeRun({ design, texts }, run))) setSelected(undefined);
    }
  }
  const shortcutRef = useRef(shortcut);
  shortcutRef.current = shortcut;
  // Whether the keyboard's focus was last in the designer: Duplicate, Delete or an undo can take
  // away what had the focus, which then goes to the selected block, not to the page.
  const focusInside = useRef(false);
  useEffect(() => {
    // With the focus nowhere (the page itself), the designer's shortcuts still work, so Ctrl+Z
    // never falls to the browser's own undo, which would rewrite a field outside the designer.
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.target === document.body) shortcutRef.current(event, document.body);
    };
    const onPointer = (event: PointerEvent) => {
      lastPointer.current = { x: event.clientX, y: event.clientY, at: Date.now() };
      if (
        event.type === "pointerdown" &&
        event.target instanceof Node &&
        !sectionRef.current?.contains(event.target)
      ) {
        focusInside.current = false;
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("pointerup", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("pointerup", onPointer, true);
    };
  }, []);
  useEffect(() => {
    if (!focusInside.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const section = sectionRef.current;
    const block = selected
      ? section?.querySelector<HTMLElement>(
          `li[data-element="${selected}"] > div > button[aria-pressed]`,
        )
      : null;
    (block ?? section)?.focus({ preventScroll: true });
  });

  // On a phone the selected block's Properties are a sheet at the window's bottom; closed, the
  // block stays selected and a button brings them back.
  const [sheetClosedFor, setSheetClosedFor] = useState<string>();
  const narrow = !wide && selected !== undefined && view !== "Inbox";
  // A text is typed on the canvas, and its look is arranged on a wider screen: nothing goes over
  // it while it's typed in, and there's no panel of fields that can't be changed here. The same
  // for a block with no words of its own (a Box, Columns, a Divider): only a block whose words
  // are typed in Properties (a Button's label, an Image's description) or a synced section
  // (Edit section) has a sheet.
  const typing =
    narrow &&
    !multi &&
    selectedElement !== undefined &&
    selectedElement.type !== "synced" &&
    (selectedElement.type === "text" || elementSlotOf(selectedElement) === undefined);
  const sheet = narrow && !typing;
  const sheetOpen = sheet && sheetClosedFor !== selected;
  const sheetRef = useRef<HTMLElement>(null);
  function closeSheet() {
    setSheetClosedFor(selected);
  }
  useEffect(() => {
    if (!sheetOpen || !selected) return;
    // The block stays in sight above the sheet.
    const block = sectionRef.current?.querySelector(`li[data-element="${selected}"]`);
    const over = sheetRef.current?.getBoundingClientRect();
    const box = block?.getBoundingClientRect();
    if (!box || !over) return;
    const hidden = box.bottom + 12 - over.top;
    // Never so far that its top goes under the page's header.
    if (hidden > 0) window.scrollBy({ top: Math.min(hidden, Math.max(box.top - 72, 0)) });
  }, [sheetOpen, selected]);
  useEffect(() => {
    // Closed for one block: the next one selected opens its own.
    setSheetClosedFor((was) => (was === selected ? was : undefined));
  }, [selected]);
  // The canvas's views: on a phone the email is at the phone's own width, so there's one.
  const canvasViews: readonly PreviewView[] = wide ? VIEWS : ["Desktop", "Inbox"];
  const editing = view !== "Inbox";

  const canDesign = access === "design";
  // What the canvas needs to show the email as wide as it's sent, with the room beside the card
  // for the blocks' handles (or the Mobile view's phone), and how the panes are arranged around
  // it in the room there is (docs/adr/0097): the Blocks down its side, else across its top, and
  // Properties beside it, else over its right edge while a block is selected.
  const canvasNeeds = phone ? 375 + 20 + 64 : cardFrame(theme).width + (canDesign ? 56 : 32);
  const arrangement: "side" | "top" | "over" | "phone" = !wide
    ? "phone"
    : canDesign && (room === undefined || room >= SIDE_PALETTE + canvasNeeds + SIDE_PROPERTIES)
      ? "side"
      : room === undefined || room >= canvasNeeds + BESIDE_PROPERTIES
        ? "top"
        : "over";
  const floats = arrangement === "over" && editing;
  const floatOpen = floats && selected !== undefined && sheetClosedFor !== selected;
  const cramped = wide && room !== undefined && room < canvasNeeds;
  const shownNotice =
    wide || given !== "design"
      ? notice
      : "Open this page on a wider screen to arrange the design. Here you can change its text.";
  return (
    <section
      ref={sectionRef}
      aria-label="Email designer"
      onKeyDown={onKeyDown}
      // It takes the focus itself when what had it is gone (a deleted block), never by Tab.
      tabIndex={-1}
      onFocus={() => {
        focusInside.current = true;
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !event.currentTarget.contains(next)) {
          focusInside.current = false;
        }
      }}
      className={cn(
        "flex min-w-0 flex-col rounded-lg border bg-background outline-none",
        // Room to bring the email's last blocks above the phone's Properties sheet.
        sheetOpen && "pb-[45dvh]",
      )}
    >
      <div
        role="toolbar"
        aria-label="Designer"
        className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
      >
        {access !== "read" && (
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={!history.canUndo && !undoBefore}
              onClick={undo}
              title={
                history.canUndo || !undoBefore
                  ? "Undo (Ctrl+Z)"
                  : "Undo (Ctrl+Z): brings back the changes you dropped"
              }
            >
              Undo
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!history.canRedo}
              onClick={redo}
              title="Redo (Ctrl+Shift+Z)"
            >
              Redo
            </Button>
          </>
        )}
        {view !== "Inbox" && (
          <div className="ml-auto flex items-center gap-1">
            <label className="-my-1 inline-flex items-center gap-1.5 py-1 text-xs pointer-coarse:-my-3.5 pointer-coarse:py-3.5">
              <input
                type="checkbox"
                checked={highlightFields}
                className="size-4 accent-primary"
                onChange={(event) => setHighlightFields(event.target.checked)}
              />
              Highlight fields
            </label>
            <InfoTip about="Highlight fields">
              When on, each field is tinted so it stands out. When off, it shows its example in the
              email&apos;s own colours, as it&apos;s sent.
            </InfoTip>
          </div>
        )}
        <div
          role="group"
          aria-label="Preview width"
          className={cn("flex rounded-lg bg-muted p-0.5", view === "Inbox" && "ml-auto")}
        >
          {canvasViews.map((option) => {
            const sent = option === "Inbox" && !inbox;
            // On a phone, the one canvas ("Email") stands for Desktop and Mobile alike.
            const on = wide ? view === option : (option === "Inbox") === (view === "Inbox");
            const only = !wide && option !== "Inbox";
            return (
              <Button
                key={option}
                size="xs"
                variant={on ? "default" : "ghost"}
                className={SEGMENT[on ? "on" : "off"]}
                aria-pressed={on}
                title={
                  only ? "Edit the email's text" : sent ? SENT_VIEW.title : VIEW_TITLES[option]
                }
                onClick={() => setView(option)}
              >
                {only ? "Email" : sent ? SENT_VIEW.name : option}
              </Button>
            );
          })}
        </div>
        {toolbarEnd}
      </div>
      {sections && (
        <>
          <SaveSectionDialog
            open={saving !== undefined}
            count={saving?.length ?? 0}
            syncRefused={
              saving?.some((id) => places(design.elements).get(id)?.list !== ROOT)
                ? "Blocks inside columns or a box are saved as a copy: only blocks at the top of the email stay in sync."
                : saving?.some(holdsLocked)
                  ? `A block ${lockedWords(locks?.label ?? "")} stays as it is here, so these are saved as a copy.`
                  : undefined
            }
            onClose={() => setSaving(undefined)}
            onSave={(name, sync) => saveSection(saving ?? [], name, sync)}
          />
          <AddSectionDialog
            // Each section opens with "Keep in sync" as it was saved.
            key={adding?.id ?? ""}
            section={adding}
            theme={theme}
            locale={locale}
            chipLabel={chipLabel}
            syncRefused={adding && cannotSync(design, adding.id, ROOT)}
            onClose={() => {
              addingAt.current = undefined;
              setAdding(undefined);
            }}
            onAdd={(sync) => adding && addSection(adding, sync)}
          />
        </>
      )}
      {shownNotice && (
        <p role="note" className="border-b bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          {shownNotice}
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {added}
      </p>
      {/*
        What moving or duplicating did, or why an add went elsewhere (dnd-kit announces drags): a
        notice beside where it was done, which clicks pass through. Always there for screen
        readers, empty between notices.
      */}
      <p
        role="status"
        aria-live="polite"
        data-testid="designer-notice"
        className={cn(
          toast
            ? "pointer-events-none fixed z-50 w-max max-w-[min(20rem,calc(100vw-1rem))] rounded-md bg-foreground px-3 py-2 text-xs leading-snug text-background shadow-lg"
            : "sr-only",
        )}
        style={
          toast && {
            left: `min(max(0.5rem, ${String(toast.at.x)}px - 1rem), max(0.5rem, calc(100vw - 20.5rem)))`,
            ...(toast.at.above
              ? { bottom: `calc(100dvh - ${String(toast.at.y)}px + 0.75rem)` }
              : { top: toast.at.y + 18 }),
          }
        }
      >
        {said}
      </p>
      <DesignerViewContext.Provider value={context}>
        <DndContext
          sensors={sensors}
          collisionDetection={collisionDetection}
          measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
          accessibility={{ announcements, screenReaderInstructions: INSTRUCTIONS }}
          onDragStart={onDragStart}
          onDragMove={onDragMove}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setDrag(undefined);
            setDropAt(undefined);
            setRefusedHere(undefined);
          }}
        >
          <div
            ref={gridRef}
            data-testid="designer-panes"
            data-arrangement={arrangement}
            style={{ ["--blocks-bar" as string]: `${String(blocksBar)}px` }}
            className={cn(
              "grid min-w-0 gap-4 p-3",
              // The inbox is to look at: nothing to add or change beside it, so it has the room.
              // The email has the room it's sent at first (ADR 0097): the Blocks go down its
              // side or across its top, and Properties beside it or, with no room, over it.
              editing &&
                {
                  side: "grid-cols-[9.5rem_minmax(0,1fr)_16rem] gap-x-2",
                  top: "grid-cols-[minmax(0,1fr)_15rem]",
                  over: "grid-cols-[minmax(0,1fr)_0px] gap-x-0",
                  phone: "",
                }[arrangement],
            )}
          >
            {canDesign && editing && (
              <Palette
                variables={variables}
                lists={lists}
                onAdd={(type) => add(type)}
                sections={sections?.list}
                sectionsLoading={sections?.loading === true}
                sectionsError={sections?.error}
                onPickSection={setAdding}
                side={arrangement === "side"}
                className={
                  arrangement === "side"
                    ? "sticky top-[var(--designer-top,1rem)] self-start"
                    : // Across the top, it stays in sight as the email scrolls under it.
                      "sm:sticky sm:top-[var(--designer-top,1rem)] sm:z-20 sm:col-span-2 sm:-mx-3 sm:-mt-3 sm:rounded-t-lg sm:border-b sm:bg-background sm:px-3 sm:py-2"
                }
              />
            )}
            <div
              data-testid="canvas-frame"
              // A window too narrow for the email alone: it keeps its width, and scrolls here.
              className={cn("min-w-0", cramped && "overflow-x-auto")}
              style={
                canvasTop === undefined || !editing
                  ? undefined
                  : { ["--designer-top" as string]: canvasTop }
              }
            >
              {/* On a phone Properties are under the whole email, and where they lie over it
                  they're closed until a block is selected: the way to the email's background
                  and card is above it too. */}
              {(!wide || floats) && editing && selectFrame && (
                <FrameEntry
                  compact
                  onSelect={selectFrame}
                  // Clear of the Properties button that lies over the canvas's top right.
                  className={cn("mb-2", floats && "w-[calc(100%-8rem)]")}
                />
              )}
              {view === "Inbox" ? (
                // The inbox in the canvas's place: the email as sent, to look at, not to edit.
                <div className="flex flex-col gap-3">
                  <p className="text-xs text-muted-foreground">
                    {inbox
                      ? "How a phone's inbox shows it, as it's sent."
                      : "The email as it's sent, with its fields' examples."}{" "}
                    {wide ? "Switch to Desktop or Mobile to edit." : "Switch to Email to edit."}
                  </p>
                  <SharedView state={viewState} switchHidden>
                    {preview}
                  </SharedView>
                </div>
              ) : (
                // The email's frame: the Theme's background around the body at the email's width,
                // drawn on the Layout's body section (its colour, corners, border and padding):
                // the Brand's card, with the page shown above and below it.
                (() => {
                  const card = cardFrame(theme);
                  const page = theme.backgroundColor ?? "#f3f4f6";
                  const maxWidth = phone ? 375 : card.width;
                  const above = frame !== undefined && frame.parts.header.length > 0;
                  const below = frame !== undefined && frame.parts.belowBody.length > 0;
                  // A Box outside the card that starts or ends the email: no card edge there.
                  const noTop = !above && outsideCard(design.elements[0]);
                  const noBottom = !below && outsideCard(design.elements.at(-1));
                  const [topLeft, topRight, bottomRight, bottomLeft] = card.corners;
                  const [top, right, bottom, left] = card.padding ?? CANVAS_PADDING;
                  // A band starting or ending the card reaches its edge there, as it reaches its
                  // sides: where the card has no side padding (docs/adr/0110).
                  const bands = parseFloat(right) === 0 && parseFloat(left) === 0;
                  const bandTop = bands && !above && isBand(design.elements[0]);
                  const bandBottom = bands && !below && isBand(design.elements.at(-1));
                  const rounded = card.corners.some((corner) => corner !== "0px");
                  const border = card.border ?? "0px solid transparent";
                  const email = (
                    <div
                      data-testid="email-page"
                      data-fields={highlightFields ? undefined : "plain"}
                      // A click on the page itself selects the email's background and card.
                      onClick={(event) => {
                        if (event.target === event.currentTarget) selectFrame?.();
                      }}
                      // Beside the card, the page has room for the blocks' drag handles.
                      className={cn(
                        "relative",
                        phone ? "py-3" : "rounded-md px-2 py-4",
                        !phone && (canDesign ? "sm:px-7" : "sm:px-4"),
                        // Selected, the page is outlined inside its own edge, and named.
                        frameSelected && "outline-2 -outline-offset-2 outline-select outline-solid",
                        // At a computer's width the email is as wide as it's sent, always (by
                        // the window's width itself, as `wide` is, so a resize never lays it out
                        // at a phone's width with a computer's).
                        !phone && "sm:min-w-[var(--canvas-needs)]",
                      )}
                      style={{
                        backgroundColor: page,
                        ["--canvas-needs" as string]: `${String(canvasNeeds)}px`,
                      }}
                    >
                      {frameSelected && (
                        <span
                          data-testid="frame-selected"
                          className={cn(
                            "pointer-events-none absolute top-0 left-0 z-[8] bg-select px-2 py-0.5 text-[0.6875rem] leading-4 font-medium text-select-foreground",
                            phone ? "rounded-br-md" : "rounded-tl-md rounded-br-md",
                          )}
                        >
                          {FRAME_NAME}
                        </span>
                      )}
                      <div
                        data-testid="email-body"
                        // A click on the card's own edge (its padding, around the blocks) selects
                        // the email's background and card; without them, it leaves the selection.
                        onClick={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (selectFrame) selectFrame();
                          else setSelected(undefined);
                        }}
                        className={cn(
                          "relative transition-[max-width]",
                          phoneSizes && "phone-sizes",
                          // Properties lie over the page's right: the card keeps to its left.
                          floats ? "mr-auto" : "mx-auto",
                          frameSelected && "outline-1 outline-select/60 outline-dashed",
                          // A card that ends for a Box outside it has no one outline to shade.
                          !design.elements.some(outsideCard) && "shadow-xs",
                        )}
                        style={{
                          maxWidth,
                          marginTop: card.margin,
                          marginBottom: card.margin,
                          // A phone is narrower than the card and the space around it: that
                          // space shows beside the card too (docs/adr/0109).
                          ...(phoneSizes &&
                            card.margin > 0 && {
                              marginLeft: card.margin,
                              marginRight: card.margin,
                              ["--card-side" as string]: `${card.margin}px`,
                            }),
                          // Kept as designed on phones, words of a size of their own keep it,
                          // but in a Text with its own phone size (PHONE_WORDS_CSS).
                          ...(phoneSizes &&
                            design.phones === "keep" && { ["--phone-ratio" as string]: "1" }),
                          backgroundColor: card.colour,
                          ...((rounded || noTop || noBottom) && {
                            borderRadius: `${noTop ? "0px 0px" : `${topLeft} ${topRight}`} ${noBottom ? "0px 0px" : `${bottomRight} ${bottomLeft}`}`,
                          }),
                          padding: `${noTop || bandTop ? "0px" : top} ${right} ${noBottom || bandBottom ? "0px" : bottom} ${left}`,
                          borderTop: noTop ? undefined : (frame?.parts.borderTop ?? card.border),
                          borderRight: card.border,
                          borderBottom: noBottom ? undefined : card.border,
                          borderLeft: card.border,
                          // What a Box outside the card draws the card's edges with (designer.css).
                          ["--page-colour" as string]: page,
                          ["--card-colour" as string]: card.colour,
                          ["--card-border" as string]: border,
                          ["--card-top" as string]: top,
                          ["--card-bottom" as string]: bottom,
                          ["--card-left" as string]: `calc(${left} + ${card.borderWidth}px)`,
                          ["--card-right" as string]: `calc(${right} + ${card.borderWidth}px)`,
                          ["--card-start-corners" as string]: `${topLeft} ${topRight} 0 0`,
                          ["--card-end-corners" as string]: `0 0 ${bottomRight} ${bottomLeft}`,
                        }}
                      >
                        {frame && (
                          <FrameView
                            name="header"
                            items={frame.parts.header}
                            edit={frame.edit}
                            fontFamily={theme.fontFamily}
                            chipLabel={chipLabel}
                          />
                        )}
                        {phoneSizes && <style>{PHONE_WORDS_CSS}</style>}
                        <BandCorners
                          corners={card.corners}
                          top={bandTop}
                          bottom={bandBottom}
                          page={page}
                          border={card.border}
                          borderWidth={card.borderWidth}
                        />
                        <PhoneContext.Provider value={phoneSizes && (design.phones ?? "fit")}>
                          <ElementList
                            list={ROOT}
                            name="the email"
                            label="Email"
                            elements={design.elements}
                            frame={{ above, below, bands }}
                          />
                        </PhoneContext.Provider>
                        {frame && (
                          <FrameView
                            name="footer"
                            items={frame.parts.belowBody}
                            edit={frame.edit}
                            fontFamily={theme.fontFamily}
                            chipLabel={chipLabel}
                          />
                        )}
                      </div>
                      {frame && (
                        <FrameView
                          name="footer"
                          items={frame.parts.footer}
                          edit={frame.edit}
                          fontFamily={theme.fontFamily}
                          chipLabel={chipLabel}
                          className={floats ? "mr-auto" : "mx-auto"}
                          style={{ maxWidth }}
                        />
                      )}
                    </div>
                  );
                  // On Mobile, the same phone as the sent email's preview, at a phone's width (or
                  // the room there is, if less). Nothing is cut off at its screen's edge: the
                  // blocks' drag handles stand outside it, in the room beside it (designer.css).
                  return phone ? (
                    <div className="phone-canvas rounded-md bg-canvas px-8 py-4">
                      <PhoneFrame open>
                        <div className="w-[375px] max-w-full">{email}</div>
                      </PhoneFrame>
                    </div>
                  ) : (
                    email
                  );
                })()
              )}
            </div>
            {((sheet && !sheetOpen) || (floats && selected !== undefined && !floatOpen)) && (
              <Button
                size="sm"
                aria-label={`Properties of ${frameSelected ? "the email's background and card" : selectedElement ? nameOf(selectedElement) : "the block"}`}
                onClick={() => setSheetClosedFor(undefined)}
                className={
                  floats
                    ? // Where the closed Properties were: at the canvas's top right.
                      "sticky top-[calc(var(--designer-top,1rem)+var(--blocks-bar,0px)+0.5rem)] z-30 w-max self-start justify-self-end shadow-lg"
                    : "fixed right-4 bottom-4 z-40 shadow-lg"
                }
              >
                Properties
              </Button>
            )}
            <section
              ref={sheetRef}
              aria-label="Properties"
              hidden={!editing || typing || (sheet && !sheetOpen) || (floats && !floatOpen)}
              data-floating={floats ? "" : undefined}
              className={cn(
                "min-w-0",
                sheet
                  ? // A phone's sheet: over the window's bottom, no taller than the email needs to stay in sight.
                    "fixed inset-x-0 bottom-0 z-40 max-h-[45dvh] overflow-y-auto overscroll-contain rounded-t-2xl border-t bg-background px-4 pb-4 shadow-[0_-12px_32px_-16px_var(--scrim)]"
                  : floats
                    ? // No room beside the email at its own width: a panel over its right edge,
                      // closed by its ✕ and brought back by the Properties button in its place.
                      "sticky top-[calc(var(--designer-top,1rem)+var(--blocks-bar,0px)+0.5rem)] z-30 max-h-[calc(100dvh-var(--designer-top,1rem)-var(--blocks-bar,0px)-1.5rem)] w-64 self-start justify-self-end overflow-y-auto overscroll-contain rounded-lg border bg-background px-4 pb-4 shadow-lg"
                    : // Beside a long body, the selected Element's properties stay in view.
                      "sm:sticky sm:top-[var(--designer-top,1rem)] sm:max-h-[calc(100dvh-var(--designer-top,1rem)-1rem)] sm:self-start sm:overflow-y-auto sm:border-l sm:pr-1 sm:pl-4",
              )}
            >
              {sheet || floats ? (
                <div className="sticky top-0 z-10 -mx-4 mb-3 flex items-center gap-2 border-b bg-background px-4 py-2">
                  {/* The block's name is the first thing under it. */}
                  <h2 className="min-w-0 flex-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Properties
                  </h2>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Close Properties"
                    onClick={closeSheet}
                    className="-mr-2 size-8 px-0"
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 16 16"
                      className="size-4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.5}
                      strokeLinecap="round"
                    >
                      <path d="m4 4 8 8M12 4l-8 8" />
                    </svg>
                  </Button>
                </div>
              ) : (
                <h2 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Properties
                </h2>
              )}
              {frameSelected ? (
                (themeFrame.settings ?? (
                  <FrameSummary theme={theme} whoChanges={themeFrame.whoChanges} />
                ))
              ) : multi ? (
                <RunProperties
                  count={run.length}
                  onSave={sections && (() => setSaving(run))}
                  saveRefused={
                    run.some((id) => findElement(design.elements, id)?.type === "synced")
                      ? "These include a synced section, and a section can't hold another, so they can't be saved as one."
                      : undefined
                  }
                  onDelete={() => {
                    if (commit(removeRun({ design, texts }, run))) setSelected(undefined);
                  }}
                  // A Locked block among them, or in one, can't be deleted here, nor the run with it.
                  deleteRefused={
                    run.some(holdsLocked)
                      ? `A block ${lockedWords(locks?.label ?? "")} is among them, so they can't be deleted.`
                      : undefined
                  }
                />
              ) : selectedElement?.type === "synced" ? (
                <SyncedProperties
                  key={selectedElement.id}
                  section={sectionOf(selectedElement.sectionId)}
                  missing={
                    !sections
                      ? "elsewhere"
                      : sections.loading
                        ? "loading"
                        : sections.error !== undefined
                          ? "failed"
                          : "gone"
                  }
                  emails={(() => {
                    const section = sectionOf(selectedElement.sectionId);
                    return section && sections ? sections.emailNames(section) : [];
                  })()}
                  canEdit={access !== "read"}
                  canDesign={canDesign}
                  onEdit={() => {
                    const section = sectionOf(selectedElement.sectionId);
                    if (section) sections?.edit(section);
                  }}
                  onDetach={() => {
                    const section = sectionOf(selectedElement.sectionId);
                    if (!section) return;
                    const detached = detachSection(
                      { design, texts },
                      selectedElement.id,
                      section.content,
                    );
                    commit(detached.state);
                    setSelectedElement(detached.first);
                    setFlash(detached.first);
                    setSaid(
                      `"${section.name}" is this email's own now: changes to the section don't show here.`,
                    );
                  }}
                />
              ) : (
                <Properties
                  onSaveSection={
                    sections &&
                    canDesign &&
                    selectedElement &&
                    !lockedInside.has(selectedElement.id)
                      ? () => setSaving([selectedElement.id])
                      : undefined
                  }
                  key={`${selected ?? ""}:${history.revision}`}
                  element={selectedElement}
                  name={selectedElement && nameOf(selectedElement)}
                  place={selected === undefined ? undefined : blockPlace(design.elements, selected)}
                  access={selected !== undefined && lockedInside.has(selected) ? "read" : access}
                  lockNote={
                    locks && selected !== undefined && inLockedBlock.has(selected)
                      ? locks.enforced
                        ? `${locks.label}. You can't change, move or delete it.`
                        : `${locks.label}.`
                      : undefined
                  }
                  menu={selectedElement && blockMenu?.(selectedElement, nameOf(selectedElement))}
                  locale={locale}
                  texts={texts}
                  inherited={inherited}
                  lockedSlots={lockedSlots}
                  slotStatus={slotStatus}
                  variables={scope.variables}
                  lists={scope.lists}
                  theme={theme}
                  uploadImage={uploadImage}
                  themeAsk={themeAsk}
                  frameEntry={selectFrame && <FrameEntry onSelect={selectFrame} />}
                  phones={{
                    value: design.phones ?? "fit",
                    ...(canDesign && {
                      onChange: (phones: DesignPhones) =>
                        commit({ design: { ...design, phones }, texts }),
                    }),
                  }}
                  chipLabel={chipLabel}
                  onText={(slot, value) =>
                    commit(
                      { design, texts: withText(texts, slot, locale, value) },
                      `text:${slot}:${locale}`,
                    )
                  }
                  onElement={(next, edits) =>
                    commit(
                      { design: updateElement(design, next.id, () => next), texts },
                      `${next.id}:${edits}`,
                    )
                  }
                  onDuplicate={() => {
                    if (!selected) return;
                    const place = places(design.elements).get(selected);
                    const full =
                      selectedElement && place && cannotPlace(design, selectedElement, place.list);
                    if (full) {
                      setSaid(`Not duplicated: ${full}.`);
                      return;
                    }
                    const copied = duplicateElement({ design, texts }, selected);
                    if (!copied || !commit(copied.state)) return;
                    setSelectedElement(copied.id);
                    setSaid("Duplicated: the copy is right after it.");
                  }}
                />
              )}
            </section>
          </div>
          <DragOverlay dropAnimation={null} modifiers={[besidePointer]}>
            {drag ? (
              // As wide as the block it stands for, which the keyboard's moves are measured by;
              // why it can't go here hangs under it, outside that measure.
              <div className="relative">
                <div
                  className={cn(
                    "w-max max-w-64 rounded-md border bg-background px-3 py-2 text-sm font-medium shadow-lg",
                    refusedHere && "cursor-not-allowed text-muted-foreground line-through",
                  )}
                >
                  {nameOfDrag(drag.active)}
                </div>
                {refusedHere && (
                  <div
                    data-testid="drag-refused"
                    className="absolute top-full left-0 mt-1 flex w-max max-w-64 items-start gap-1.5 rounded-md border border-destructive/30 bg-background px-2.5 py-1.5 text-xs font-medium text-destructive shadow-lg"
                  >
                    <NoEntryIcon />
                    {refusedHere}
                  </div>
                )}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </DesignerViewContext.Provider>
    </section>
  );
}

/** Where a notice shows: at a point of the window, below it or (near the window's end) above. */
interface NoticePlace {
  x: number;
  y: number;
  above: boolean;
}

function noticeAt(x: number, y: number): NoticePlace {
  return { x, y, above: y > window.innerHeight - 140 };
}

/**
 * Where to say what was just done: beside the pointer if it did it, else beside what has the
 * keyboard's focus in the designer, else at the designer's top.
 */
function noticePlace(
  pointer: { x: number; y: number; at: number } | undefined,
  designer: HTMLElement | null,
): NoticePlace {
  if (pointer && Date.now() - pointer.at < 1500) return noticeAt(pointer.x, pointer.y);
  const active = document.activeElement;
  if (active && active !== designer && designer?.contains(active)) {
    const box = active.getBoundingClientRect();
    if (box.bottom > 0 && box.top < window.innerHeight) return noticeAt(box.left + 16, box.bottom);
  }
  const box = designer?.getBoundingClientRect();
  return noticeAt((box?.left ?? 0) + 28, Math.max(box?.top ?? 0, 0) + 40);
}

/** Whether typing in `target` is its own: a text field, with its own undo and Backspace. */
function ownsTyping(target: HTMLElement): boolean {
  const field = target.closest("input, textarea, [contenteditable]");
  if (!field) return false;
  if (!(field instanceof HTMLInputElement)) return true;
  return !["checkbox", "radio", "range", "color", "button", "submit", "file"].includes(field.type);
}

const INSTRUCTIONS = {
  draggable:
    "To pick up a block, press Space or Enter. Move it with the arrow keys, then press Space or Enter to drop it, or Escape to cancel.",
};

/** The pointer's height in the window while dragging, from where the drag began; none from the keyboard. */
function pointerY(start: Event | null, moved: number): number | undefined {
  return start && "clientY" in start && typeof start.clientY === "number"
    ? start.clientY + moved
    : undefined;
}

/**
 * What's dragged follows just below and right of the pointer, so the place it would drop (the
 * line and its "+") stays in sight under the pointer. From the keyboard it stays where it is.
 */
const besidePointer: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  if (!draggingNodeRect || !activatorEvent || !("clientX" in activatorEvent)) return transform;
  const start = activatorEvent as PointerEvent;
  return {
    ...transform,
    x: transform.x + start.clientX - draggingNodeRect.left + 14,
    y: transform.y + start.clientY - draggingNodeRect.top + 14,
  };
};

/** A barred circle: it can't go here. */
function NoEntryIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="mt-px size-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
    >
      <circle cx="8" cy="8" r="6" />
      <path d="m3.9 3.9 8.2 8.2" />
    </svg>
  );
}

/** What the announcements call the thing being dragged. */
function nameOfDrag(active: Active): string {
  return (active.data.current as { name?: string } | undefined)?.name ?? "The block";
}

/** How far beside the card a drag still counts for the block at its height, in px. */
const BESIDE_CARD = 48;

/**
 * With a pointer, the innermost place under it (an Element in a column beats the columns
 * Element holding it); beside the card, where the email's own blocks have their drag handles,
 * the outermost block at the pointer's height, so a block dragged straight up or down by its
 * handle goes where it's taken. With the keyboard, the nearest, as dnd-kit's keyboard sorting
 * moves.
 */
const collisionDetection: CollisionDetection = (args) => {
  const area = (id: string | number) => {
    const rect = args.droppableRects.get(id);
    return rect ? rect.width * rect.height : Infinity;
  };
  const innermost = (within: ReturnType<CollisionDetection>) =>
    within.length > 0 ? [within.toSorted((a, b) => area(a.id) - area(b.id))[0]!] : [];
  if (args.pointerCoordinates) {
    const under = pointerWithin(args);
    if (under.length > 0) return innermost(under);
    const { x, y } = args.pointerCoordinates;
    const beside = args.droppableContainers.filter((container) => {
      const rect = args.droppableRects.get(container.id);
      return (
        rect !== undefined &&
        y >= rect.top &&
        y <= rect.bottom &&
        x >= rect.left - BESIDE_CARD &&
        x <= rect.right + BESIDE_CARD
      );
    });
    const width = (id: string | number) => args.droppableRects.get(id)?.width ?? 0;
    const [outermost] = beside.toSorted(
      (a, b) => width(b.id) - width(a.id) || area(a.id) - area(b.id),
    );
    return outermost
      ? [{ id: outermost.id, data: { droppableContainer: outermost, value: 0 } }]
      : [];
  }
  // The keyboard moves the dragged Element's corner onto the place it goes to: a place inside
  // another (a column's end, in a columns Element) wins over the one holding it, so the arrow
  // keys reach into columns and conditionals.
  const corner = { x: args.collisionRect.left + 1, y: args.collisionRect.top + 1 };
  const under = pointerWithin({ ...args, pointerCoordinates: corner }).filter(
    ({ id }) => !String(id).startsWith("palette:"),
  );
  const inner = innermost(under);
  if (inner[0] && String(inner[0].id).startsWith("end:")) return inner;
  return closestCorners(args);
};

function Palette({
  variables,
  lists,
  onAdd,
  sections,
  sectionsLoading,
  sectionsError,
  onPickSection,
  side,
  className,
}: {
  variables: readonly string[];
  lists: readonly ListVariable[];
  onAdd: (type: ElementType) => void;
  /** The Workspace's Saved sections; absent where they aren't offered. */
  sections?: readonly SavedSection[];
  sectionsLoading: boolean;
  /** Why they couldn't be loaded, if they couldn't. */
  sectionsError?: string;
  onPickSection: (section: SavedSection) => void;
  /** Down the side of the canvas, one block to a line; else across its top. */
  side: boolean;
  className?: string;
}) {
  // HTML and Repeat need code or the app's data: for developers only.
  const developer = useDeveloperDetails();
  const advanced = PALETTE.filter(
    (type) => ADVANCED.has(type) && (developer || !DEVELOPER_TYPES.has(type)),
  );
  /** Why a type can't be added: a conditional needs a variable to test, a repeat a list. */
  const unavailable = (type: ElementType) =>
    type === "conditional" && variables.length === 0
      ? "Needs a field in this email to show or hide by, such as a first name; this one has none"
      : type === "repeat" && lists.length === 0
        ? "Needs a list in this email's data, such as the nights of a stay; this one has none"
        : undefined;
  return (
    <section
      aria-label="Blocks"
      // Down the canvas's side, or across its top where the email needs the room (ADR 0097).
      data-side={side ? "" : undefined}
      className={cn("palette group/palette min-w-0", className)}
    >
      <div className="mb-2 flex items-center gap-1.5">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Blocks
        </h2>
        <InfoTip about="Blocks">
          Click a block to add it after the selected one, or drag it into the email. The + adds one
          exactly where you click it.
        </InfoTip>
      </div>
      <ul className="flex flex-wrap gap-1.5 group-data-[side]/palette:flex-col">
        {PALETTE.filter((type) => !ADVANCED.has(type)).map((type) => (
          <PaletteEntry key={type} type={type} unavailable={unavailable(type)} onAdd={onAdd} />
        ))}
      </ul>
      {sections && (
        <PaletteSections
          sections={sections}
          loading={sectionsLoading}
          error={sectionsError}
          onPick={onPickSection}
        />
      )}
      <details
        open={advancedOpen || undefined}
        onToggle={(event) => {
          advancedOpen = event.currentTarget.open;
        }}
        className="mt-3 border-t pt-2"
      >
        <DisclosureSummary className="text-xs font-medium">Advanced</DisclosureSummary>
        <ul className="mt-2 flex flex-wrap gap-1.5 group-data-[side]/palette:flex-col">
          {advanced.map((type) => (
            <PaletteEntry key={type} type={type} unavailable={unavailable(type)} onAdd={onAdd} />
          ))}
        </ul>
      </details>
    </section>
  );
}

function PaletteItem({
  type,
  unavailable,
  onAdd,
}: {
  type: ElementType;
  /** Why it can't be added, if it can't. */
  unavailable: string | undefined;
  onAdd: () => void;
}) {
  const label = PALETTE_LABELS[type] ?? TYPE_LABELS[type];
  const disabled = unavailable !== undefined;
  const data: DragData & { type: ElementType } = {
    kind: "palette",
    name: `A new ${blockWords(type)}`,
    type,
  };
  const { setNodeRef, listeners } = useDraggable({ id: `palette:${type}`, data, disabled });
  return (
    <Button
      ref={setNodeRef}
      variant="outline"
      size="sm"
      disabled={disabled}
      title={unavailable}
      // The pointer drags; a click (and Enter or Space) adds it after the selected Element.
      onPointerDown={listeners?.onPointerDown as PointerEventHandler<HTMLButtonElement> | undefined}
      onClick={onAdd}
      // The wide palette has room for the longest name ("Conditional block") on one line.
      className="h-auto min-h-8 min-w-0 cursor-grab touch-none justify-start gap-1 px-1.5 py-1 text-left leading-tight whitespace-nowrap group-data-[side]/palette:flex-1"
    >
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="size-4 shrink-0 text-muted-foreground"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {ICONS[type]}
      </svg>
      {label}
    </Button>
  );
}

/** Whether the palette's Advanced is open: it stays as the person left it. */
let advancedOpen = false;

/**
 * One palette type. What it does, where its name alone doesn't say, is behind the "i" beside it;
 * why it can't be added (this email has nothing for it) is said there too, and under it on wide
 * screens.
 */
function PaletteEntry({
  type,
  unavailable,
  onAdd,
}: {
  type: ElementType;
  unavailable: string | undefined;
  onAdd: (type: ElementType) => void;
}) {
  // The everyday blocks say what they are; the ones under Advanced say it behind an "i".
  const help = ADVANCED.has(type) ? BLOCK_HELP[type] : undefined;
  return (
    <li className="min-w-0">
      <span className="flex min-w-0 items-center gap-1">
        <PaletteItem type={type} unavailable={unavailable} onAdd={() => onAdd(type)} />
        {help && (
          <InfoTip about={PALETTE_LABELS[type] ?? TYPE_LABELS[type]}>
            {help}
            {unavailable && ` ${unavailable}.`}
          </InfoTip>
        )}
      </span>
      {unavailable && (
        <p className="mt-0.5 max-w-48 text-[0.6875rem] leading-snug hidden text-muted-foreground group-data-[side]/palette:block">
          {unavailable}
        </p>
      )}
    </li>
  );
}

/** Whether `query` matches, kept up to date as the window resizes. */
function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
  );
}

/**
 * Whether something is open over the page: a dialog, a menu or another popover, or a form that
 * acts as a dialog (a new Button's). The designer's shortcuts wait while one is.
 */
function overlayOpen(): boolean {
  if (document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')) return true;
  try {
    // A hint shown on hover (an ⓘ's, `popover="manual"`) takes no keys: it isn't in the way.
    return document.querySelector(':popover-open:not([popover="manual"])') !== null;
  } catch {
    // A browser without popovers has none open.
    return false;
  }
}
