import {
  DEFAULT_LOGO_WIDTH,
  elementSlotOf,
  isBand,
  isThemeColour,
  isThemeImage,
  SOCIAL_NETWORK_NAMES,
  type DesignPhones,
  type Element,
  type ElementType,
  type SectionStyle,
  type SocialNetwork,
} from "@livery/contract";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import {
  createContext,
  Fragment,
  Suspense,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { LockIcon, TrashIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { onMenuKeys } from "@/components/ui/popover";
import { ImageDrop } from "./image-drop.tsx";
import { cn } from "@/lib/utils";
import { useDeveloperDetails } from "../developer-mode.ts";
import { ADVANCED, DEVELOPER_TYPES, ICONS, PALETTE_LABELS, SectionIcon } from "./palette.tsx";
import { pressCount } from "./presses.ts";
import type { CanvasDock, CanvasFocus } from "./rich-text.tsx";
// The rich editor, loaded as the canvas opens (designer.tsx) or with the first text edited.
import { RichTextField } from "./rich-text-loader.tsx";
import {
  cardColour,
  fourSides,
  linkLook,
  PhoneContext,
  useDesignerView,
  type DesignTheme,
} from "./context.ts";
import {
  phoneFrame,
  phoneIconPadding,
  phonePadding,
  phoneRowRoom,
  phoneText,
  phoneTextSize,
} from "./phone.ts";
import {
  childListId,
  ROOT,
  describeCondition,
  describeRepeat,
  elementName,
  holdsColumns,
  PALETTE,
  plainText,
  syncedName,
  withoutLocale,
  inEnglish,
  textIn,
  TYPE_LABELS,
  type ElementTexts,
  type ListId,
} from "./model.ts";
import {
  asLink,
  canvasHtml,
  chipParts,
  linkProblem,
  liquidLabel,
  LOADABLE_URL,
} from "./liquid-html.ts";

/** What a droppable or draggable carries, for the drop logic and the announcements. */
export type DragData =
  | { kind: "element"; name: string; list: ListId; listName: string }
  | { kind: "end"; list: ListId; listName: string }
  | { kind: "palette"; name: string };

/** The droppable at the end of a list: where a drop adds to the end, or into an empty list. */
export function endZoneId(list: ListId): string {
  return `end:${list}`;
}

/**
 * One list of Elements (the body, a column, a conditional's): each Element sorts within it and
 * moves to other lists, and its end takes drops too.
 */
export function ElementList({
  list,
  name,
  label = name,
  elements,
  className,
  style,
  frame,
}: {
  list: ListId;
  /** What sentences call it: "the email", "Column 2 of 2 columns". */
  name: string;
  /** Its name for screen readers, where that differs ("Email"). */
  label?: string;
  elements: readonly Element[];
  className?: string;
  style?: CSSProperties;
  /**
   * For the email's own list: whether the Layout puts something on the card above and below it,
   * and whether a band reaches the card's edges (`bands`: the card has no side padding).
   */
  frame?: { above: boolean; below: boolean; bands?: boolean };
}) {
  const view = useDesignerView();
  // A Box outside the card ends the card above it and starts it again below (docs/adr/0090):
  // where there is a card on that side of it, its edge is drawn there.
  const cardEdge = (index: number, step: -1 | 1): boolean => {
    if (list !== ROOT || !outsideCard(elements[index])) return false;
    const beside = elements[index + step];
    if (beside) return !outsideCard(beside);
    return (step < 0 ? frame?.above : frame?.below) === true;
  };
  const { dragging, dropAt, selected } = view;
  // A list in a Locked block takes nothing new.
  const owner = list === ROOT ? undefined : list.split("/")[0]!;
  const access = owner !== undefined && view.lockedInside.has(owner) ? "read" : view.access;
  const canDesign = access === "design";
  const dropsAt = (index: number) => dropAt?.list === list && dropAt.index === index;
  // A Box's or column's "+" at the end of its blocks shows only while it's in use: pointed at, or
  // holding (or belonging to) the selected Element. It stays in the Tab order throughout.
  const inUse =
    selected !== undefined &&
    (elements.some((element) => element.id === selected) || list.split("/")[0] === selected);
  // Pointed at itself, not only at a list inside it: its "+" shows.
  const self = useRef<HTMLOListElement>(null);
  const [pointed, setPointed] = useState(false);
  return (
    <ol
      ref={self}
      aria-label={label}
      // The email's own list: its blocks' drag handles stand on the page beside the card.
      data-root={list === ROOT || undefined}
      className={cn("designer-list relative flex min-w-0 flex-col", className)}
      style={style}
      onPointerOver={(event) => {
        const over = (event.target as HTMLElement).closest(".designer-list") === self.current;
        if (over !== pointed) setPointed(over);
      }}
      onPointerLeave={() => setPointed(false)}
    >
      <SortableContext items={elements.map((e) => e.id)} strategy={verticalListSortingStrategy}>
        {elements.map((element, index) => (
          <Fragment key={element.id}>
            {cardEdge(index, -1) && (
              <CardEdge side="end" flush={frame?.bands === true && isBand(elements[index - 1])} />
            )}
            <ElementItem
              element={element}
              list={list}
              listName={name}
              outside={list === ROOT && outsideCard(element)}
              dropBefore={dropsAt(index)}
              insertBefore={
                canDesign && !dragging
                  ? (shown: boolean) => (
                      <InsertPoint
                        list={list}
                        index={index}
                        listName={name}
                        // The gap under the selected block has its "+" too.
                        shown={shown || (index > 0 && elements[index - 1]!.id === selected)}
                        under={index > 0 && elements[index - 1]!.id === selected}
                      />
                    )
                  : undefined
              }
            />
            {cardEdge(index, 1) && (
              <CardEdge side="start" flush={frame?.bands === true && isBand(elements[index + 1])} />
            )}
          </Fragment>
        ))}
      </SortableContext>
      {canDesign && (
        <EndZone
          list={list}
          listName={name}
          empty={elements.length === 0}
          active={dropsAt(elements.length)}
          disabled={Boolean(dragging?.inside.has(list.split("/")[0]!))}
          dragging={dragging !== undefined}
          refused={dragging?.refused.get(list)}
          outside={list === ROOT && outsideCard(elements.at(-1)) && frame?.below !== true}
          insert={
            dragging ? undefined : elements.length === 0 ? (
              // An empty one: its "+" in its middle.
              <InsertPoint list={list} index={0} listName={name} shown place="middle" />
            ) : list === ROOT ? (
              // The email's last block, selected: the "+" under it.
              elements.at(-1)!.id === selected ? (
                <InsertPoint list={list} index={elements.length} listName={name} shown />
              ) : undefined
            ) : (
              // A Box's or column's: a "+" at the end of its blocks, while it's in use.
              <InsertPoint
                list={list}
                index={elements.length}
                listName={name}
                shown={inUse || pointed}
                place="end"
              />
            )
          }
        />
      )}
      {!canDesign && elements.length === 0 && (
        <li aria-hidden className="px-3 py-4 text-center text-xs text-muted-foreground">
          Empty
        </li>
      )}
    </ol>
  );
}

/**
 * Whether `element` is a Box outside the card (docs/adr/0090): at the email's top level the card
 * ends above it and starts again below it.
 */
export function outsideCard(element: Element | undefined): boolean {
  return element?.type === "section" && element.outside === true;
}

/**
 * The card's bottom edge above a Box outside the card (`end`), or its top edge below one
 * (`start`): its padding, border and corners, on the page. Not an item of the list. `flush`: a
 * band is at that edge and reaches it (docs/adr/0110), so the card has no padding there.
 */
function CardEdge({ side, flush }: { side: "start" | "end"; flush: boolean }) {
  const { selectFrame } = useDesignerView();
  return (
    <li role="none" aria-hidden className="outside-card">
      {/* The card's own edge: a click on it selects the email's background and card. */}
      <div
        data-testid={`card-${side}`}
        className={`card-${side}`}
        style={flush ? { height: 0 } : undefined}
        onClick={selectFrame}
      />
    </li>
  );
}

/**
 * A "+" in the gap above an Element, shown when its Element is pointed at or selected, or it's
 * focused: a click opens a short menu of what goes in right there, the palette's blocks in the
 * palette's order, under the same names and marks, and the Saved sections where it has them.
 * The same "+" is at the end of a Box's or column's blocks (`end`: left of the middle, clear of
 * the "+" of the block under the Box), and in the middle of an empty one (`middle`).
 */
function InsertPoint({
  list,
  index,
  listName,
  shown,
  under = false,
  place = "edge",
}: {
  list: ListId;
  index: number;
  listName: string;
  /** Its Element is pointed at or selected. */
  shown: boolean;
  /**
   * It's the gap under the selected block: drawn a little right of the middle, so it never
   * overlaps the selected block's own "+" at its top, however thin the block (a Divider).
   */
  under?: boolean;
  place?: "edge" | "end" | "middle";
}) {
  const { insertAt, cannotInsert, sections, insertSectionAt } = useDesignerView();
  // HTML and Repeat need code or the app's data: for developers only, as in the palette.
  const developer = useDeveloperDetails();
  const [open, setOpen] = useState(false);
  const menu = useId();
  const button = useRef<HTMLButtonElement>(null);
  // Where the menu opens: under the "+", or above it where there's more room (the email's last
  // blocks, near the bottom of the window), and no taller than the room it has.
  const [room, setRoom] = useState<{ up: boolean; height: number }>();
  useLayoutEffect(() => {
    if (!open || !button.current) return setRoom(undefined);
    const at = button.current.getBoundingClientRect();
    const header = Number.parseFloat(
      getComputedStyle(button.current).getPropertyValue("--designer-top"),
    );
    const top = Number.isFinite(header)
      ? header * Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
      : 0;
    // The Blocks palette across the canvas's top lies over the email (and over this menu): above
    // the "+" and in line with it, the room above ends at its foot.
    const palette = document
      .querySelector<HTMLElement>("section.palette:not([data-side])")
      ?.getBoundingClientRect();
    const paletteBottom =
      palette &&
      palette.bottom <= at.top &&
      palette.left < at.right + MENU_WIDTH &&
      palette.right > at.left - MENU_WIDTH
        ? palette.bottom
        : 0;
    const below = window.innerHeight - at.bottom - 12;
    const above = at.top - Math.max(top, paletteBottom) - 12;
    const up = below < MENU_HEIGHT && above > below;
    return setRoom({ up, height: Math.max(160, Math.min(MENU_HEIGHT, up ? above : below)) });
  }, [open]);
  // Placed (and so shown), the first block it can add takes the focus: a menuitem can't take
  // it while the menu is still being measured, out of sight.
  const panel = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const menuNode = panel.current;
    if (!room || !menuNode || menuNode.contains(document.activeElement)) return;
    menuNode.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [room]);
  const blocks = PALETTE.filter((type) => !ADVANCED.has(type));
  const advanced = PALETTE.filter(
    (type) => ADVANCED.has(type) && (developer || !DEVELOPER_TYPES.has(type)),
  );
  const saved = insertSectionAt && !sections?.loading ? (sections?.list ?? []) : [];
  // The first it can add takes the focus, so the arrow-free list is a Tab away from the rest.
  const first = open
    ? [...blocks, ...advanced].find((type) => !cannotInsert(type, list))
    : undefined;
  const item = (type: ElementType) => {
    // What can't go here is shown, greyed, with why: never offered and then refused.
    const refused = cannotInsert(type, list);
    return (
      <button
        key={type}
        type="button"
        role="menuitem"
        autoFocus={type === first}
        disabled={refused !== undefined}
        onClick={() => {
          setOpen(false);
          insertAt(type, { list, index });
        }}
        className={MENU_ITEM}
      >
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {ICONS[type]}
        </svg>
        <span className="flex min-w-0 flex-col">
          <span data-name className={cn(refused && "text-muted-foreground/70")}>
            {PALETTE_LABELS[type] ?? TYPE_LABELS[type]}
          </span>
          {refused && (
            <span className="text-[0.6875rem] leading-snug text-muted-foreground">{refused}</span>
          )}
        </span>
      </button>
    );
  };
  return (
    <span
      className={cn(
        "z-10 flex items-center justify-center",
        place === "edge" && "absolute inset-x-0 top-0 h-0",
        place === "edge" && under && "pl-12",
        place === "end" && "absolute top-0 left-[30%] h-0 w-0",
        place === "middle" && "relative",
      )}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
          // Back to the "+" that opened it, not to the page.
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={`Add a block here, at position ${String(index + 1)} in ${listName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menu : undefined}
        title="Add a block here"
        onClick={() => setOpen((was) => !was)}
        className={cn(
          // 18px across, astride the edge it adds at: between the one over a thin block (a
          // Divider, 21px) and the one under it, the block's middle is still the block's to click.
          // Under a finger it's pressed from 44px (the `after`), drawn no bigger.
          "relative flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-primary/40 bg-background text-primary shadow-sm pointer-coarse:after:absolute pointer-coarse:after:-inset-[13px] transition-opacity outline-none hover:bg-primary hover:text-primary-foreground focus-visible:ring-3 focus-visible:ring-select/70",
          // Out of sight until its Element is pointed at or selected, or it's focused or open (no
          // :hover rule: Chrome then stops updating the lists with :has). The pointer
          // over it is over its Element, so it's never pressed unseen. A finger has no pointing
          // first, so out of sight it lets the tap through: the first tap selects the block and
          // shows the "+".
          !(shown || open) && "opacity-0 focus:opacity-100 pointer-coarse:pointer-events-none",
        )}
      >
        <PlusIcon />
      </button>
      {open && (
        <span
          ref={panel}
          id={menu}
          role="menu"
          aria-label="Add a block here"
          // Up and Down, Home and End move between its items; Tab still does too.
          onKeyDown={onMenuKeys}
          // Over the selected block's tools, under the page's header.
          className={cn(
            "absolute z-[16] flex w-48 flex-col overflow-y-auto rounded-lg border bg-background p-1 shadow-lg",
            room?.up ? "bottom-3" : "top-3",
            // Placed once it's measured.
            !room && "invisible",
          )}
          style={{ maxHeight: room?.height ?? MENU_HEIGHT }}
        >
          {blocks.map(item)}
          {saved.length > 0 && (
            <>
              <span role="separator" className={MENU_HEADING}>
                Sections
              </span>
              {saved.map((section) => (
                <button
                  key={section.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    insertSectionAt!(section, { list, index });
                  }}
                  className={MENU_ITEM}
                >
                  <SectionIcon />
                  <span data-name className="min-w-0 truncate">
                    {section.name}
                  </span>
                </button>
              ))}
            </>
          )}
          {advanced.length > 0 && (
            <>
              <span role="separator" className={MENU_HEADING}>
                Advanced
              </span>
              {advanced.map(item)}
            </>
          )}
        </span>
      )}
    </span>
  );
}

/** The menu's height at most, in px: every block and a few sections without scrolling. */
const MENU_HEIGHT = 416;
/** Its width, in px (`w-48`). */
const MENU_WIDTH = 192;
const MENU_ITEM =
  "flex shrink-0 items-start gap-2 rounded-md px-2 py-1.5 pointer-coarse:py-3 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)] disabled:cursor-not-allowed disabled:hover:bg-transparent";
const MENU_HEADING =
  "mt-1 shrink-0 border-t px-2 pt-2 pb-1 text-[0.6875rem] font-medium tracking-wide text-muted-foreground uppercase";

function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="size-3" fill="none" stroke="currentColor">
      <path d="M8 3v10M3 8h10" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function EndZone({
  list,
  listName,
  empty,
  active,
  disabled,
  dragging,
  refused,
  outside = false,
  insert,
}: {
  list: ListId;
  listName: string;
  /** The "+" at this end of the list, where it has one. */
  insert?: ReactNode;
  /** After a Box outside the card that ends the email: on the page, as that Box is. */
  outside?: boolean;
  empty: boolean;
  /** A drag from elsewhere would land here. */
  active: boolean;
  disabled: boolean;
  dragging: boolean;
  /** Why what's dragged can't go into this list, if it can't: it's no place to drop. */
  refused?: string;
}) {
  const data: DragData = { kind: "end", list, listName };
  const { setNodeRef, isOver } = useDroppable({ id: endZoneId(list), data, disabled });
  // An empty list reads as one sentence: "Drop blocks here or +".
  const hint = refused
    ? "Can't go here"
    : empty
      ? insert
        ? "Drop blocks here or"
        : "Drop blocks here"
      : dragging
        ? "Drop here to add at the end"
        : null;
  const over = (isOver || active) && !refused;
  return (
    <li
      ref={setNodeRef}
      // Not an item of the list: a place to drop, and the keyboard's way into it.
      role="none"
      className={cn(
        "relative flex flex-wrap items-center justify-center gap-x-1 text-xs text-muted-foreground transition-colors",
        empty
          ? // Tall enough for the prompt on two lines, so a drag starting doesn't move it.
            "min-h-[4.5rem] rounded-md border border-dashed border-field bg-background/85 px-3 py-4"
          : dragging
            ? "min-h-5 rounded-md border border-dashed border-field bg-background/85"
            : // No room of its own: the list ends where its last block does, as the email's.
              "h-0",
        over && (empty || dragging) && "border-select bg-select/10 text-select",
        refused && "cursor-not-allowed bg-muted/60 text-muted-foreground/80",
        outside && (empty || dragging) && "outside-card",
      )}
      title={refused}
    >
      {!empty && insert}
      {/* After the last Element: the same line and "+" as between two. */}
      {over && !empty && <DropMark />}
      {hint && <span aria-hidden>{hint}</span>}
      {empty && insert}
    </li>
  );
}

/**
 * Where a drop lands: the line over the gap, with the "+" that adds there in the middle of it,
 * the same insertion point a click uses. Drawn over the gap rather than in it, so the list
 * doesn't move under the pointer.
 */
function DropMark() {
  return (
    <span
      aria-hidden
      data-testid="drop-here"
      className="pointer-events-none absolute inset-x-0 -top-px z-10 flex h-0.5 items-center justify-center rounded-full bg-select"
    >
      <span className="flex size-5 items-center justify-center rounded-full bg-select text-select-foreground shadow-sm">
        <PlusIcon />
      </span>
    </span>
  );
}

/**
 * The selected Element's toolbar, on the canvas in its top corner: Move up and Move down, Delete
 * and, where blocks are Locked (a common email), Lock. Small icons, each saying what it does on
 * hover, the same for every block and narrow enough for one of four columns. `docked` beside its
 * text's formatting bar, above the block: lifted to the bar's line and height, so the two read as
 * one header. `marked`: the block wears its lock mark in the corner, which the tools stay clear of.
 *
 * It sticks under the page's header while its block is scrolled past it, so a tall block's tools
 * stay in reach (and never sit over the header: the header is above everything on the canvas).
 */
function MoveHandles({
  element,
  name,
  docked = false,
  marked = false,
}: {
  element: Element;
  name: string;
  docked?: boolean;
  marked?: boolean;
}) {
  const { move, canMove, remove, canRemove, locking, locks } = useDesignerView();
  const can = canMove(element.id);
  const movable = can.up || can.down;
  // A block holding a Locked one shows its bin greyed, saying why, rather than refusing a click.
  const removable = canRemove(element.id);
  // A synced section leaves this email only; the section itself stays for the others.
  const deleteWords =
    element.type === "synced" ? `Remove ${name} from this email` : `Delete ${name}`;
  const locked = locking?.locked(element.id) ?? false;
  const toolsRef = useRef<HTMLSpanElement>(null);
  const clearOfPanel = useClearOfFloatingProperties(toolsRef);
  return (
    <div
      data-tools-anchor
      // No height of its own: the block's content starts where it would without it.
      className="sticky top-[calc(var(--designer-top,0px)+1rem)] z-[15] h-0"
    >
      <span
        ref={toolsRef}
        style={clearOfPanel}
        role="toolbar"
        aria-label={`Tools for ${name}`}
        data-testid="move-handles"
        data-docked={docked || undefined}
        // A press keeps the focus where it was (in the text being edited): its formatting bar,
        // and these tools lined up with it, stay where they are under the mouse.
        onMouseDown={(event) => event.preventDefault()}
        className={cn(
          "group/tools absolute flex w-max items-center border bg-background",
          docked
            ? // Above the block at its right edge, its bottom on the formatting bar's (LIFT in
              // rich-text.tsx), as tall as it.
              "right-0 bottom-1.5 gap-0 rounded-lg p-1 shadow-md"
            : // Astride its own block's top edge, over its padding and clear of the lock mark: it
              // covers neither the block above nor the first line of its own text.
              // Its 20px tools stand 24px apart, so each is a target of its own (WCAG 2.5.8).
              cn("-top-3 gap-1 rounded-md p-0.5 shadow-sm", marked ? "right-8" : "right-1"),
        )}
      >
        {locking && (
          <button
            type="button"
            aria-label={locked ? "Locked" : "Lock"}
            aria-pressed={locked}
            disabled={locking.busy}
            title={
              locked
                ? "Locked: workspaces can't change, move or delete it. Click to unlock."
                : "Lock it: workspaces can't change, move or delete it. Applies when you publish."
            }
            onClick={() => locking.set(element.id, !locked)}
            className={cn(
              TOOL,
              locked
                ? "bg-primary/10 text-primary hover:bg-primary/15"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <LockIcon aria-hidden className="size-3 group-data-docked/tools:size-3.5" />
          </button>
        )}
        {locking && movable && <span aria-hidden className="mx-0.5 h-3.5 w-px bg-current/20" />}
        {movable && <MoveButtons element={element} can={can} move={move} />}
        {(locking || movable) && <span aria-hidden className="mx-0.5 h-3.5 w-px bg-current/20" />}
        <button
          type="button"
          aria-label={deleteWords}
          // Greyed, but still pressed: the designer then says why it can't be deleted.
          aria-disabled={!removable || undefined}
          title={
            !removable
              ? locks?.ids.has(element.id)
                ? "It's locked, so it can't be deleted"
                : "It holds a locked block, so it can't be deleted"
              : element.type === "synced"
                ? "Remove from this email"
                : "Delete"
          }
          onClick={() => remove(element.id)}
          className={cn(
            TOOL,
            "aria-disabled:cursor-not-allowed aria-disabled:opacity-40",
            removable && "text-muted-foreground hover:bg-destructive/10 hover:text-destructive",
          )}
        >
          <TrashIcon aria-hidden className="size-3 group-data-docked/tools:size-3.5" />
        </button>
      </span>
    </div>
  );
}

/**
 * Where Properties lie over the canvas's right edge (a wide email, docs/adr/0097), a block's
 * tools in its top right corner would be under them: moved left, to just clear of the panel
 * (never past the block's own left edge). Measured again as the panel opens, closes or the
 * window changes.
 */
function useClearOfFloatingProperties(
  toolsRef: RefObject<HTMLSpanElement | null>,
): CSSProperties | undefined {
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const tools = toolsRef.current;
    const anchor = tools?.parentElement;
    const panel = tools
      ?.closest('section[aria-label="Email designer"]')
      ?.querySelector<HTMLElement>('section[aria-label="Properties"]');
    if (!tools || !anchor || !panel) return undefined;
    const measure = () => {
      const over = panel.getBoundingClientRect();
      const here = anchor.getBoundingClientRect();
      // Only a panel lying over the canvas, and open.
      if (!panel.hasAttribute("data-floating") || panel.hidden || over.width === 0) {
        setShift(0);
        return;
      }
      // How far the anchor's right edge (where the tools end) runs under the panel, and a gap.
      const under = here.right - over.left + 8;
      const room = Math.max(0, here.width - tools.offsetWidth);
      setShift(under > 0 ? Math.min(under, room) : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    observer.observe(anchor);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [toolsRef]);
  return shift > 0 ? { transform: `translateX(-${String(shift)}px)` } : undefined;
}

/** One of the toolbar's buttons: an icon, 20 px square (28 px beside the formatting bar). */
const TOOL =
  // Under a finger it's pressed from 44px of height; no wider, so no tool takes its neighbour's presses.
  "relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3 inline-flex size-5 items-center justify-center rounded-sm outline-none group-data-docked/tools:size-7 group-data-docked/tools:rounded-md focus-visible:ring-3 focus-visible:ring-ring/70 disabled:opacity-40";

/** Move up and Move down, in the selected Element's toolbar. */
function MoveButtons({
  element,
  can,
  move,
}: {
  element: Element;
  can: { up: boolean; down: boolean };
  move: (id: string, step: -1 | 1) => void;
}) {
  return (
    <>
      {(
        [
          [-1, "up", can.up],
          [1, "down", can.down],
        ] as const
      ).map(([step, way, possible]) => (
        <button
          key={way}
          type="button"
          aria-label={`Move ${way}`}
          title={`Move ${way}`}
          disabled={!possible}
          onClick={() => move(element.id, step)}
          className={cn(TOOL, "text-muted-foreground hover:bg-muted hover:text-foreground")}
        >
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className="size-3 group-data-docked/tools:size-3.5"
            fill="none"
            stroke="currentColor"
          >
            <path
              d={way === "up" ? "M8 13V3M4 7l4-4 4 4" : "M8 3v10M4 9l4 4 4-4"}
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ))}
    </>
  );
}

function toTransform(transform: { x: number; y: number } | null): string | undefined {
  return transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined;
}

function ElementItem({
  element,
  list,
  listName,
  outside = false,
  dropBefore,
  insertBefore,
}: {
  element: Element;
  list: ListId;
  listName: string;
  /** A Box outside the card: drawn on the page, across the card's whole width. */
  outside?: boolean;
  /** A drag from another list, or the palette, would land just before this Element. */
  dropBefore: boolean;
  /** The "+" in the gap above it, shown while it's pointed at. */
  insertBefore?: (shown: boolean) => ReactNode;
}) {
  const view = useDesignerView();
  const { locale, texts, inherited, selected, select, dragging, flash } = view;
  const box = useContext(BoxContext);
  // On a phone a Box's and a row's side padding and margin shrink (docs/adr/0104).
  // Not in an email kept as designed on phones (docs/adr/0109).
  const onPhone = useContext(PhoneContext);
  const frame = <T extends { padding?: string; margin?: number }>(look: T | undefined) =>
    onPhone === "fit" ? phoneFrame(look) : look;
  // In a Locked block (a Workspace's copy of a common email), nothing about it changes here.
  const access = view.lockedInside.has(element.id) ? "read" : view.access;
  const lockMark = view.locks?.ids.has(element.id) ? view.locks.label : undefined;
  // In another language than English: its words are still the English ones (docs/adr/0119).
  // Not where the block is Locked against this designer (a Workspace's copy): its words aren't
  // written here. Where blocks are Locked (the Account's common email), they're the Account's to
  // write, so a Locked one is marked like any other (docs/adr/0122).
  const stillEnglish =
    !(lockMark && view.locks?.enforced) &&
    !view.lockedInside.has(element.id) &&
    inEnglish(element, locale, texts);
  const flashing = flash === element.id;
  const [pointed, setPointed] = useState(false);
  const item = useRef<HTMLLIElement | null>(null);
  /** Its text's formatting bar is above it: its tools line up beside the bar. */
  const [docked, setDocked] = useState(false);
  useEffect(() => {
    if (!flashing) return;
    // Straight there for a person who asked for less motion.
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    item.current?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  }, [flashing]);
  const name =
    element.type === "synced"
      ? syncedName(view.sections?.list.find((saved) => saved.id === element.sectionId)?.name)
      : elementName(element, locale, texts, inherited);
  const data: DragData = { kind: "element", name, list, listName };
  const insideDragged = dragging !== undefined && dragging.inside.has(element.id);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: element.id,
    data,
    disabled: {
      draggable: access !== "design",
      // What a dragged Element holds can't take it.
      droppable: insideDragged && dragging?.id !== element.id,
    },
  });
  const isSelected = selected === element.id;
  // Its drag handle, and a row's name over it, show only while it's pointed at or selected: the
  // canvas reads as the email.
  const marked = pointed || isSelected || flashing;
  const row = element.type === "columns" || element.type === "section";
  // One of several selected together (Shift-click): marked, but its text isn't opened.
  const inRun = view.multi?.has(element.id) === true;
  const container =
    element.type === "columns" ||
    element.type === "section" ||
    element.type === "conditional" ||
    element.type === "repeat";
  const slot = elementSlotOf(element);
  // Its colours bound to the Brand, as the Brand has them now.
  const shown = useMemo(() => withThemeColours(element, view.theme), [element, view.theme]);

  // A selected text Element's text is edited right here, on the canvas.
  const inPlace =
    isSelected &&
    !view.multi &&
    element.type === "text" &&
    access !== "read" &&
    slot !== undefined &&
    !view.canvasText.lockedSlots.has(slot);
  // An image with no picture yet takes its upload right here, on the canvas.
  const uploadHere =
    element.type === "image" &&
    access === "design" &&
    view.uploadImage !== undefined &&
    noPicture(element.src);
  // A Logo block with no Brand logo yet, where the Brand is this designer's to change: a click on
  // its placeholder asks for the file, and the upload is saved as the Brand's logo.
  const asksForLogo =
    element.type === "logo" &&
    element.src === undefined &&
    !view.theme.logoUrl &&
    view.themeAsk !== undefined &&
    view.uploadImage !== undefined &&
    view.access === "design" &&
    access === "design";
  const logoFile = useRef<HTMLInputElement>(null);
  const [logoError, setLogoError] = useState<string>();
  const [logoBusy, setLogoBusy] = useState(false);
  async function sendLogo(file: File | undefined) {
    if (!file || !view.uploadImage || !view.themeAsk) return;
    setLogoBusy(true);
    setLogoError(undefined);
    try {
      await view.themeAsk.setLogo(await view.uploadImage(file));
    } catch (failure) {
      setLogoError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLogoBusy(false);
      if (logoFile.current) logoFile.current.value = "";
    }
  }
  // A Box or Columns is picked by a click on its own space too (its padding, an empty part of a
  // column), not only on its name: anywhere in it that isn't a block it holds or a control.
  const selectFromOwnSpace = (event: ReactMouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("li[data-element]") !== item.current) return;
    if (target.closest("button, a, input, [role=menu], [role=dialog]")) return;
    select(element.id, event.shiftKey);
  };
  const [within, setWithin] = useState(false);
  const leaving = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  // A Box's or Columns' name is a small tab over its top edge, laid over the email (it takes no
  // room in it), there while the block is in use: the pointer anywhere in it, selected, or
  // holding the selected block.
  const holdsSelected =
    selected !== undefined &&
    childListsOf(element).some((children) => children.some((child) => child.id === selected));
  // A Text in it being typed in has its formatting bar over the top edge, where the tab is: the
  // tab gives way (a click on the block's own space still picks it).
  const editingInside = (() => {
    if (selected === undefined || view.multi || access === "read") return false;
    const find = (lists: readonly (readonly Element[])[]): Element | undefined => {
      for (const children of lists) {
        for (const child of children) {
          if (child.id === selected) return child;
          const inner = find(childListsOf(child));
          if (inner) return inner;
        }
      }
      return undefined;
    };
    const text = find(childListsOf(element));
    const textSlot = text?.type === "text" ? elementSlotOf(text) : undefined;
    return textSlot !== undefined && !view.canvasText.lockedSlots.has(textSlot);
  })();
  const tabShown =
    !editingInside &&
    (isSelected || inRun || flashing || holdsSelected || (within && dragging === undefined));
  // Where its drag handle is: on the page beside the card for the email's own blocks, at the
  // block's own edge for one inside another, and beside the name of a block that shows one.
  const gripPlace = list === ROOT ? "gutter" : container ? "name" : "edge";
  const gripShown = row ? tabShown : marked;
  const grip = access === "design" && (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-label={`Move ${name}`}
      // Laid over the email, never in its way (designer.css).
      data-grip={gripPlace}
      data-row={container || undefined}
      // A click of the mouse on it picks its block, as a click on the block does.
      onClick={(event) => {
        if (event.detail > 0) select(element.id, event.shiftKey);
      }}
      className={cn(
        "group/grip flex w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground/70 outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-select/70 active:cursor-grabbing",
        !gripShown && "opacity-0",
      )}
    >
      {/* A small chip around the dots, legible on a Box's dark colour or picture and on the
          page, rather than a strip as tall as the block laid over it. */}
      <span className="flex h-6 w-4 items-center justify-center rounded-sm bg-background/90 shadow-xs ring-1 ring-border group-hover/grip:bg-muted">
        <GripIcon />
      </span>
    </button>
  );
  // What's selected is outlined inside its own box: nothing is pushed in, or past the card.
  const outline =
    isSelected || inRun
      ? "outline-2 -outline-offset-2 outline-select outline-solid"
      : element.type === "synced"
        ? "outline-1 -outline-offset-1 outline-select/50 outline-dashed hover:outline-select/80"
        : "outline-1 -outline-offset-1 outline-transparent outline-solid hover:outline-select/60";
  const thin = thinBlock(element);
  const content = uploadHere ? (
    <div
      role="group"
      aria-label={name}
      onClick={(event) => select(element.id, event.shiftKey)}
      className={cn("min-w-0 flex-1 rounded-md bg-background/85 p-2", outline)}
    >
      <ImageDrop
        src=""
        upload={view.uploadImage!}
        onUploaded={(url) => view.changeElement({ ...element, src: url })}
      />
    </div>
  ) : inPlace ? (
    <div
      role="group"
      aria-label={name}
      className="min-w-0 flex-1 rounded-sm outline-2 -outline-offset-2 outline-select outline-solid"
    >
      <CanvasText
        element={shown}
        slot={slot}
        dock={{
          tools: () =>
            item.current?.querySelector<HTMLElement>(
              ':scope > [data-tools-anchor] > [data-testid="move-handles"]',
            ),
          onAbove: setDocked,
        }}
      />
    </div>
  ) : (
    <button
      type="button"
      aria-label={name}
      aria-pressed={isSelected}
      // The first press of a double or triple click that opens its text.
      onMouseDown={(event) => {
        if (element.type === "text" && event.button === 0) pressCount(event.nativeEvent);
      }}
      onClick={(event) => {
        // Picked with the pointer: its text takes the focus once it's editable in place, the
        // cursor where the click was (a keyboard's click has no point: at the end).
        if (element.type === "text" && !event.shiftKey) {
          focusOnOpen = {
            id: element.id,
            point: event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined,
          };
        }
        select(element.id, event.shiftKey);
        if (
          asksForLogo &&
          !event.shiftKey &&
          !logoBusy &&
          // On the placeholder itself (or from the keyboard), not the room around it.
          (event.detail === 0 ||
            (event.target as HTMLElement).closest('[data-testid="logo-placeholder"]'))
        ) {
          logoFile.current?.click();
        }
      }}
      className={cn(
        "min-w-0 cursor-pointer text-left focus-visible:ring-3 focus-visible:ring-select/70",
        row
          ? // A Box's or Columns' name: a tab on a solid ground, legible on any card or page.
            cn(
              "max-w-56 truncate rounded-sm border px-1.5 py-0.5 text-[0.6875rem] leading-4 font-medium shadow-xs outline-none",
              isSelected || inRun
                ? "border-select bg-select text-select-foreground"
                : "border-foreground/15 bg-background text-foreground hover:border-foreground/40",
            )
          : container
            ? // A conditional's or a repeat's: a strip of the designer's above what it holds.
              cn(
                "block flex-1 truncate rounded-sm bg-muted px-2 py-1 text-xs font-medium text-muted-foreground",
                outline,
              )
            : cn("block flex-1 rounded-sm", outline, thin && "relative"),
      )}
    >
      {/* A line or a gap can be a pixel tall: a few pixels above and below it pick it too. */}
      {thin && <span aria-hidden="true" className="absolute inset-x-0 -inset-y-1.5 z-[1]" />}
      {container ? (
        element.type === "conditional" ? (
          name
        ) : element.type === "repeat" ? (
          `For each ${describeRepeat(element)}`
        ) : (
          name
        )
      ) : element.type === "synced" ? (
        <SyncedBlock element={element} />
      ) : (
        <Approximation
          element={shown}
          text={slot ? textIn(slot, locale, texts, inherited) : undefined}
          theme={view.theme}
          label={view.chipLabel}
          asksForLogo={view.themeAsk !== undefined && view.access === "design"}
          uploadingLogo={logoBusy}
        />
      )}
    </button>
  );

  return (
    <li
      ref={(node) => {
        setNodeRef(node);
        item.current = node;
      }}
      aria-label={name}
      data-element={element.id}
      // Its "+" shows while the pointer is over it, not over an Element inside it.
      onPointerOver={(event) => {
        const over = (event.target as HTMLElement).closest("li[data-element]") === item.current;
        if (over !== pointed) setPointed(over);
      }}
      onPointerEnter={() => {
        window.clearTimeout(leaving.current);
        setWithin(true);
      }}
      onPointerLeave={() => {
        setPointed(false);
        // A hand on its way to the name tab can cross the block above: the tab waits for it.
        window.clearTimeout(leaving.current);
        leaving.current = window.setTimeout(() => setWithin(false), row ? 600 : 0);
      }}
      data-just-added={flashing || undefined}
      style={{ transform: toTransform(transform), transition } satisfies CSSProperties}
      className={cn(
        "relative min-w-0 transition-shadow duration-700",
        outside ? "outside-card" : "rounded-md",
        isDragging && "opacity-40",
        flashing && "shadow-[0_0_0_4px_color-mix(in_srgb,var(--ring)_35%,transparent)]",
      )}
    >
      {/* Its "+": while it's pointed at or selected, unless its text is being typed in, with its
          formatting bar over that edge (the gap under it has one then). */}
      {insertBefore?.((pointed || isSelected) && !inPlace)}
      {dropBefore && <DropMark />}
      {lockMark && (
        <span
          role="img"
          aria-label={lockMark}
          title={lockMark}
          className="absolute -top-1.5 right-1 z-10 flex size-5 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-xs"
        >
          <LockIcon className="size-3" />
        </span>
      )}
      {/* Not written in the open language yet: what its readers get is the English. Gone while
          its text is typed, where the formatting bar and the block's tools are. */}
      {stillEnglish && !isSelected && (
        <span
          data-testid="in-english"
          className={cn(
            "pointer-events-none absolute -top-2 z-10 rounded-full border bg-background px-1.5 text-[0.625rem] leading-4 font-medium text-muted-foreground shadow-xs",
            // Beside the lock, where the block has one.
            lockMark ? "right-7" : "right-1",
          )}
        >
          In English
        </span>
      )}
      {view.selected === element.id && access === "design" && (
        <MoveHandles
          element={element}
          name={name}
          docked={docked && inPlace}
          marked={lockMark !== undefined}
        />
      )}
      {gripPlace !== "name" && grip}
      {row ? (
        // Its name: a tab over its top edge, out of the email's way. One
        // whose first block has a tab of its own right there stands above that one.
        <div
          data-testid="block-tab"
          data-shown={tabShown || undefined}
          className={cn(
            "absolute left-0 z-[7] flex max-w-full items-center gap-1 pb-0.5 transition-opacity",
            tabOver(element) ? "bottom-[calc(100%+1.375rem)]" : "bottom-full",
            // Out of sight, and of the pointer's way, until its block is in use or it's focused.
            !tabShown &&
              "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100",
          )}
        >
          {gripPlace === "name" && grip}
          {content}
        </div>
      ) : (
        <div className="relative flex min-w-0 items-stretch">
          {gripPlace === "name" && grip}
          {content}
        </div>
      )}
      {/* Selected or not: the caller's note under the text. */}
      {element.type === "text" && slot !== undefined && view.canvasText.note?.(slot)}
      {element.type === "button" && view.askingButton === element.id && access === "design" && (
        <AskButton element={element} />
      )}
      {asksForLogo && (
        <input
          ref={logoFile}
          type="file"
          accept="image/png,image/jpeg,image/gif"
          aria-label="Logo file"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => void sendLogo(event.target.files?.[0])}
        />
      )}
      {logoError && (
        <p role="alert" className="px-1 text-xs text-destructive">
          {logoError}
        </p>
      )}
      {element.type === "columns" && (
        <div
          data-testid="columns-row"
          // On the Mobile view's phone they stack too (designer.css).
          data-stacks={!(element.keepSideBySide || element.fit) || undefined}
          onClick={selectFromOwnSpace}
          // The columns are flush, as the email has them: one's background meets the next's.
          className={cn(
            "group/row grid",
            // On a phone's screen they stack, as the email's do there, unless kept side by side
            // (fitted to their content, they always are).
            !element.keepSideBySide && !element.fit && "max-sm:grid-cols-1!",
            // Selected, the row is outlined inside its own box.
            (isSelected || inRun) && "outline-2 -outline-offset-2 outline-select outline-solid",
          )}
          style={{
            ...rowLook(
              frame((shown.type === "columns" && shown.style?.row) || undefined),
              frame(box),
              view.theme,
            ),
            // At their widths, as the email shows them above phone width; fitted, each as wide
            // as what's in it, together in the middle of the row (docs/adr/0108).
            gridTemplateColumns: element.fit
              ? element.children.map(() => "auto").join(" ")
              : (element.widths ?? element.children.map(() => 1))
                  .map((width) => `minmax(0, ${width}fr)`)
                  .join(" "),
            ...(element.fit && { justifyContent: "center" }),
            alignItems: COLUMN_ALIGN[element.style?.verticalAlign ?? "top"],
          }}
        >
          {element.children.map((column, index) => (
            <ElementList
              key={index}
              list={childListId(element.id, index)}
              name={`Column ${index + 1} of ${name}`}
              elements={column}
              // Each column's outline is a guide, not part of the email, and takes no room in
              // it: there while the row is pointed at or selected, something is dragged, or the
              // column is empty (its own dashed "Drop blocks here").
              className={cn(
                "outline-1 -outline-offset-1 outline-dashed",
                isSelected || view.dragging
                  ? "outline-select/50"
                  : "outline-transparent group-hover/row:outline-select/50",
              )}
              // Each column's own background and padding: a shorter column ends early.
              style={
                shown.type === "columns"
                  ? { backgroundColor: shown.style?.backgroundColor, padding: shown.style?.padding }
                  : undefined
              }
            />
          ))}
        </div>
      )}
      {element.type === "section" && (
        <div
          data-testid="section-box"
          onClick={selectFromOwnSpace}
          // Selected, it's outlined inside its own box; its dashed outline is a guide, there
          // while it's pointed at or something is dragged. Neither takes room in the email.
          className={cn(
            "relative min-w-0",
            isSelected || inRun
              ? "outline-2 -outline-offset-2 outline-select outline-solid"
              : cn(
                  "outline-1 -outline-offset-1 outline-dashed",
                  view.dragging || within
                    ? "outline-select/50"
                    : "outline-transparent hover:outline-select/50",
                ),
          )}
          style={sectionBox(
            frame((shown.type === "section" && shown.style) || NO_LOOK)!,
            view.theme,
            {
              // A picture behind columns runs from edge to edge of the email (docs/adr/0091).
              edgeToEdge: holdsColumns(element),
            },
          )}
        >
          <BoxContext.Provider value={(shown.type === "section" && shown.style) || NO_LOOK}>
            <ElementList
              list={childListId(element.id, 0)}
              name={name}
              elements={element.children}
            />
          </BoxContext.Provider>
          {shown.type === "section" && (
            <BoxCorners
              style={shown.style ?? NO_LOOK}
              behind={
                element.outside ? (view.theme.backgroundColor ?? "#ffffff") : cardColour(view.theme)
              }
              theme={view.theme}
            />
          )}
        </div>
      )}
      {element.type === "conditional" && (
        <ElementList
          list={childListId(element.id, 0)}
          name={`Shown if ${describeCondition(element)}`}
          elements={element.children}
          // Its blocks are where the email has them: the line beside them lies over their edge.
          className="before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:z-[1] before:border-l-2 before:border-dashed before:border-warning/60"
        />
      )}
      {element.type === "repeat" && (
        // Its Elements once, as each item will show them.
        <ElementList
          list={childListId(element.id, 0)}
          name={`For each ${describeRepeat(element)}`}
          elements={element.children}
          className="before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:z-[1] before:border-l-4 before:border-double before:border-select/50"
        />
      )}
    </li>
  );
}

/**
 * `element` with each colour bound to the Brand (`theme.primaryColor`) and each image bound to
 * its logo (`theme.logoUrl`) as the Brand has them now, so the canvas draws it as the email will
 * (compile does the same at publish). An image bound to a logo the Brand doesn't have yet keeps
 * its binding, and the canvas says to add the logo in Brand.
 */
function withThemeColours(element: Element, theme: DesignTheme): Element {
  if (element.type === "image" && isThemeImage(element.src)) {
    element = { ...element, src: theme.logoUrl || element.src };
  }
  const style = "style" in element ? element.style : undefined;
  if (!style) return element;
  const bind = (look: object): object =>
    Object.fromEntries(
      Object.entries(look).map(([key, value]: [string, unknown]) => {
        // A columns Element's row look is a style of its own.
        if (key === "row" && typeof value === "object" && value !== null) {
          return [key, bind(value)];
        }
        if (key === "backgroundImage" && isThemeImage(value as string)) {
          return [key, theme.logoUrl || undefined];
        }
        if (typeof value !== "string" || !isThemeColour(value)) return [key, value];
        const colour =
          value === "theme.primaryColor"
            ? theme.primaryColor
            : value === "theme.textColor"
              ? theme.textColor
              : value === "theme.cardColor"
                ? theme.cardColor
                : theme.backgroundColor;
        return [key, colour];
      }),
    );
  return { ...element, style: bind(style) } as Element;
}

/**
 * A Saved section's Elements as the email shows them, read-only: a synced block on the canvas,
 * and the section in the dialog that adds it (docs/adr/0066).
 */
export function SectionPreview({
  elements,
  texts,
  theme,
  locale,
  label,
}: {
  elements: readonly Element[];
  texts: ElementTexts;
  theme: DesignTheme;
  locale: string;
  label?: (source: string) => string | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      {elements.map((element) => {
        const shown = withThemeColours(element, theme);
        const inner = (children: readonly Element[]) => (
          <SectionPreview
            elements={children}
            texts={texts}
            theme={theme}
            locale={locale}
            label={label}
          />
        );
        if (shown.type === "section") {
          return (
            <div
              key={element.id}
              style={sectionBox(shown.style ?? NO_LOOK, theme, {
                edgeToEdge: holdsColumns(shown),
              })}
            >
              {inner(shown.children)}
            </div>
          );
        }
        if (shown.type === "columns") {
          const row = shown.style?.row;
          return (
            <div
              key={element.id}
              className={cn("grid", !shown.keepSideBySide && !shown.fit && "max-sm:grid-cols-1!")}
              style={{
                // Its row look, as a frame of its own.
                ...(row && {
                  ...sectionBox(row, theme, { edgeToEdge: true }),
                  padding: row.padding ?? 0,
                }),
                gridTemplateColumns: shown.fit
                  ? shown.children.map(() => "auto").join(" ")
                  : (shown.widths ?? shown.children.map(() => 1))
                      .map((width) => `minmax(0, ${width}fr)`)
                      .join(" "),
                ...(shown.fit && { justifyContent: "center" }),
                alignItems: COLUMN_ALIGN[shown.style?.verticalAlign ?? "top"],
              }}
            >
              {shown.children.map((column, index) => (
                <div
                  key={index}
                  style={{
                    backgroundColor: shown.style?.backgroundColor,
                    padding: shown.style?.padding,
                  }}
                >
                  {inner(column)}
                </div>
              ))}
            </div>
          );
        }
        if (shown.type === "conditional" || shown.type === "repeat") {
          return <div key={element.id}>{inner(shown.children)}</div>;
        }
        const slot = elementSlotOf(shown);
        return (
          <Approximation
            key={element.id}
            element={shown}
            text={slot ? textIn(slot, locale, texts) : undefined}
            theme={theme}
            label={label}
          />
        );
      })}
    </div>
  );
}

/**
 * A synced block on the canvas: its section's Elements as they look, under a quiet "Synced ·
 * used in 2 emails". A section no longer here (deleted elsewhere) says so.
 */
function SyncedBlock({ element }: { element: Extract<Element, { type: "synced" }> }) {
  const view = useDesignerView();
  const section = view.sections?.list.find((saved) => saved.id === element.sectionId);
  if (!section) {
    return (
      <p className="inline-flex items-center gap-1.5 px-3 py-3 text-xs text-muted-foreground">
        <SyncIcon />
        {view.sections?.error !== undefined
          ? "A synced section, which couldn't be loaded just now."
          : view.sections && !view.sections.loading
            ? "A synced section that isn't in this workspace any more."
            : "A synced section, changed on its own page."}
      </p>
    );
  }
  return (
    <div className="flex flex-col">
      <span
        data-testid="synced-label"
        // At the left, clear of the selected block's tools in the right corner.
        className="inline-flex items-center gap-1 self-start px-1.5 pt-1 text-[0.6875rem] font-medium text-muted-foreground"
      >
        <SyncIcon />
        {syncedLabel(view.sections!.usedIn(section))}
      </span>
      <SectionPreview
        elements={section.content.design.elements}
        texts={section.content.texts}
        theme={view.theme}
        locale={view.locale}
        label={view.chipLabel}
      />
    </div>
  );
}

/** "Synced · used in 2 emails". */
export function syncedLabel(emails: number): string {
  return `Synced · used in ${String(emails)} ${emails === 1 ? "email" : "emails"}`;
}

/** Two arrows round a circle: kept the same everywhere it's used. */
export function SyncIcon({ className = "size-3" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13 6a5.25 5.25 0 0 0-9.6-1.5M3 10a5.25 5.25 0 0 0 9.6 1.5M3 2.5v2.5h2.5M13 13.5V11h-2.5" />
    </svg>
  );
}

/**
 * Whether the canvas draws the image at `url`: a plain https address, or an http one, which is
 * how an uploaded image (the Brand's logo too) is served in development.
 */
function drawable(url: string): boolean {
  return LOADABLE_URL.test(url) || /^http:\/\/[^\s"'()\\{}<>]+$/.test(url);
}

/** A URL not filled in yet: a new Image's picture, a new Button's link. */
function noPicture(url: string): boolean {
  const trimmed = url.trim();
  return trimmed === "" || trimmed === "https://";
}

/**
 * A new Button's label and link, asked for on the canvas as soon as it's added, the label
 * focused. Both can be changed later in Properties.
 */
function AskButton({ element }: { element: Extract<Element, { type: "button" }> }) {
  const view = useDesignerView();
  const id = useId();
  const slot = elementSlotOf(element);
  // Empty, so typing names it: the starting "Button" shows as the placeholder.
  const [label, setLabel] = useState("");
  const starting = slot
    ? plainText(textIn(slot, view.locale, view.texts, view.inherited) ?? "")
    : "";
  const [url, setUrl] = useState(noPicture(element.url) ? "" : element.url);
  const form = useRef<HTMLFormElement>(null);
  // Why what's typed can't be where the button goes, once Done was tried with it.
  const [tried, setTried] = useState(false);
  const refused = linkProblem(url);
  /** Puts what was typed in the button, and closes: never a link that can't be one. */
  function keep() {
    const href = refused ? "" : asLink(url);
    const text = slot && label.trim() ? { slot, value: label.trim() } : undefined;
    if (text || href) view.changeElement(href ? { ...element, url: href } : element, text);
    view.doneAsking();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    // Done with a link that can't be one says so, and stays open to fix it.
    if (refused) setTried(true);
    else keep();
  }
  // It goes away when it's left: Escape wherever the focus is, a press anywhere outside it (what
  // was typed is kept, as Done would), and another block selected, or none.
  const latest = useRef({ keep, done: view.doneAsking });
  latest.current = { keep, done: view.doneAsking };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      latest.current.done();
    };
    const onPress = (event: PointerEvent) => {
      if (event.target instanceof Node && form.current?.contains(event.target)) return;
      latest.current.keep();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPress, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPress, true);
    };
  }, []);
  const left = view.selected !== element.id;
  useEffect(() => {
    if (left) latest.current.done();
  }, [left]);
  return (
    <form
      ref={form}
      role="dialog"
      aria-label="New button"
      onSubmit={submit}
      // Over the blocks below it, under the page's sticky header.
      className="absolute top-full left-6 z-[15] mt-1 flex w-72 max-w-[calc(100%-1.5rem)] flex-col gap-2 rounded-lg border bg-background p-3 shadow-lg"
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-label`} className="text-xs">
          Button text
        </Label>
        <Input
          id={`${id}-label`}
          autoFocus
          value={label}
          placeholder={starting || "For example: See your booking"}
          className="h-8 text-sm"
          onChange={(event) => setLabel(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-url`} className="text-xs">
          Where it goes
        </Label>
        <Input
          id={`${id}-url`}
          value={url}
          placeholder="https://"
          inputMode="url"
          className="h-8 text-sm"
          aria-invalid={tried && Boolean(refused)}
          aria-describedby={tried && refused ? `${id}-url-problem` : undefined}
          onChange={(event) => setUrl(event.target.value)}
        />
        {tried && refused && (
          <p id={`${id}-url-problem`} role="alert" className="text-xs text-destructive">
            {refused}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" onClick={view.doneAsking}>
          Later
        </Button>
        <Button type="submit" size="xs">
          Done
        </Button>
      </div>
    </form>
  );
}

/** The lists of blocks `element` holds: a Box's, a conditional's or a repeat's one, each column. */
function childListsOf(element: Element): readonly (readonly Element[])[] {
  if (element.type === "columns") return element.children;
  if (element.type === "section" || element.type === "conditional" || element.type === "repeat") {
    return [element.children];
  }
  return [];
}

/**
 * Whether a Box's name tab stands a line higher: its first block is Columns right at its top
 * edge (less padding above it than a tab is tall), whose own tab is where the Box's would be.
 */
function tabOver(element: Element): boolean {
  if (element.type !== "section" || element.children[0]?.type !== "columns") return false;
  const [top] = fourSides(element.style?.padding ?? "0px");
  return (Number.parseFloat(top) || 0) < 22;
}

/** A columns Element's vertical alignment, as the canvas's grid aligns its columns. */
const COLUMN_ALIGN = { top: "start", middle: "center", bottom: "end" } as const;

/** A Box's content position, as its flex column puts its blocks in its height. */
const CONTENT_POSITION = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

const NO_LOOK: SectionStyle = {};

/** The look of the Box an Element is in, at any depth; undefined outside one. */
const BoxContext = createContext<SectionStyle | undefined>(undefined);

/**
 * A columns Element's row look on the canvas (docs/adr/0091). At the email's top level it's a
 * frame of its own behind all the columns, inset by its margin, the card showing at its sides. In
 * a Box (`box`, its look) the Box is the frame: the row's colour is a stripe across the Box, and
 * its padding is added to the Box's own side padding. Without a row look, the columns as they are.
 */
function rowLook(
  row: SectionStyle | undefined,
  box: SectionStyle | undefined,
  theme: DesignTheme,
): CSSProperties {
  if (!row || Object.keys(row).length === 0) return {};
  if (!box) {
    return {
      ...sectionBox(row, theme, { edgeToEdge: true }),
      padding: row.padding ?? 0,
    };
  }
  if (row.backgroundColor === undefined && row.padding === undefined) return {};
  // The stripe runs the Box's whole width; the row's padding is added to the Box's at the sides,
  // as the compiled email has it.
  const [, boxRight, , boxLeft] = fourSides(box.padding ?? "0px");
  const [top, right, bottom, left] = fourSides(row.padding ?? "0px");
  return {
    backgroundColor: row.backgroundColor,
    marginLeft: `calc(-1 * ${boxLeft})`,
    marginRight: `calc(-1 * ${boxRight})`,
    padding: `${top} calc(${boxRight} + ${right}) ${bottom} calc(${boxLeft} + ${left})`,
  };
}

/**
 * A Box's rounded corners clipping what it holds, as the email does (`clippedBoxes` in
 * packages/compile): over each corner, what's outside the Box's curve is painted the colour
 * behind the Box (the card's, or the page's for a Box outside the card), and its border's curve
 * over anything that reaches it. The designer's own marks lie over these, as they lie over the
 * email. None for square corners.
 */
function BoxCorners({
  style,
  behind,
  theme,
}: {
  style: SectionStyle;
  behind: string;
  theme: DesignTheme;
}) {
  const radius = style.borderRadius ?? 0;
  if (radius <= 0) return null;
  const width = Math.min(style.borderWidth ?? (style.borderColor === undefined ? 0 : 1), radius);
  const border = style.borderColor ?? theme.primaryColor ?? "#000000";
  const inner = radius - width;
  // Half a pixel either side of each edge, so the curves are smooth.
  const ring = (at: string) =>
    `radial-gradient(circle at ${at}, transparent ${Math.max(inner - 0.5, 0)}px, ${
      width > 0 ? `${border} ${inner + 0.5}px, ${border} ${radius - 0.5}px,` : ""
    } ${behind} ${radius + 0.5}px)`;
  const corners = [
    ["top-0 left-0", "100% 100%"],
    ["top-0 right-0", "0% 100%"],
    ["bottom-0 right-0", "0% 0%"],
    ["bottom-0 left-0", "100% 0%"],
  ] as const;
  return corners.map(([place, at]) => (
    <span
      key={place}
      aria-hidden
      data-testid="box-corner"
      className={cn("pointer-events-none absolute z-[1]", place)}
      style={{ width: radius, height: radius, background: ring(at) }}
    />
  ));
}

/**
 * A section's box on the canvas: its background, corners, border, padding and margin, exactly as
 * the email has them (the designer's own marks lie over it and take no room). `edgeToEdge`: with
 * a picture it has no margin (a Box holding columns, a row).
 */
function sectionBox(
  style: SectionStyle,
  theme: DesignTheme,
  { edgeToEdge }: { edgeToEdge: boolean },
): CSSProperties {
  const image = style.backgroundImage?.trim();
  const margin = (edgeToEdge && image ? undefined : style.margin) ?? 0;
  const borderWidth = style.borderWidth ?? (style.borderColor === undefined ? 0 : 1);
  // A height of its own, its blocks at its content position (docs/adr/0102); a Box holding
  // columns (`edgeToEdge`) is as tall as its rows, as in the email.
  const height = edgeToEdge ? undefined : style.height;
  return {
    ...(height !== undefined && {
      minHeight: height,
      display: "flex",
      flexDirection: "column",
      justifyContent: CONTENT_POSITION[style.verticalAlign ?? "top"],
    }),
    backgroundColor: style.backgroundColor,
    ...(image &&
      drawable(image) && {
        backgroundImage: `url("${image}")`,
        backgroundSize: style.backgroundSize ?? "cover",
        backgroundPosition: style.backgroundPosition ?? "center",
        backgroundRepeat: "no-repeat",
      }),
    borderRadius: style.borderRadius,
    border:
      borderWidth > 0
        ? `${borderWidth}px solid ${style.borderColor ?? theme.primaryColor ?? "#000000"}`
        : undefined,
    // None of its own: none, as in the email (it's picked by its name tab then).
    padding: style.padding ?? 0,
    // Its margin: the Layout section's background shows on each side of it.
    marginLeft: margin,
    marginRight: margin,
  };
}

/**
 * An Element as the email shows it, roughly: fast to draw while dragging. The Preview view
 * shows the real compiled email.
 */
/**
 * A text's paragraph spacing for the canvas's CSS (email-html.css, docs/adr/0089): that much
 * between its paragraphs and none above the first or below the last. None set: as the email
 * comes, 13 px above and below every paragraph.
 */
function paragraphSpacing(spacing: number | undefined): CSSProperties {
  if (spacing === undefined) return {};
  return { ["--text-gap" as string]: `${spacing}px`, ["--text-edge" as string]: "0px" };
}

/**
 * A text's headings, for the canvas's CSS (email-html.css): with a size or line height of its
 * own, each heading's line height is in proportion to its size, as compile writes it
 * (packages/compile/src/headings.ts); without, they keep the text's, as the email does.
 */
function headingLines(
  style: { fontSize?: number; lineHeight?: number } | undefined,
): CSSProperties {
  if (style?.fontSize === undefined && style?.lineHeight === undefined) return {};
  return {
    ["--h1-line" as string]: "1.2",
    ["--h2-line" as string]: "1.25",
    ["--h3-line" as string]: "1.3",
  };
}

/**
 * A text's look on a phone (docs/adr/0104): its size, line height, headings and side padding as a
 * phone shows them. Its size and line height are its own, else the default Layout's 16 on 24. In
 * an email kept as designed (docs/adr/0109), only its own phone size changes anything.
 */
function textOnPhone(
  style:
    | { fontSize?: number; lineHeight?: number; phoneFontSize?: number; padding?: string }
    | undefined,
  phones: DesignPhones,
): CSSProperties {
  if (phones === "keep") {
    return style?.phoneFontSize === undefined
      ? {}
      : phoneText(style.fontSize ?? 16, style.lineHeight ?? 24, style.phoneFontSize);
  }
  return {
    // MJML's own room (10px 25px) is as it is on a phone; only a padding set is the phone's.
    padding: style?.padding === undefined ? "10px 25px" : phonePadding(style.padding),
    ...phoneText(style?.fontSize ?? 16, style?.lineHeight ?? 24, style?.phoneFontSize),
  };
}

/** The text Element last clicked on the canvas: its editor takes the focus as it opens. */
let focusOnOpen:
  | {
      id: string;
      point: { x: number; y: number } | undefined;
      link?: { url: string; text?: string };
      /** Just added: its words selected, ready to be typed over. */
      all?: boolean;
    }
  | undefined;

/**
 * A text Element just added from Blocks opens with its words selected, so typing replaces them
 * (as a new Button asks for its label). Call before selecting the Element.
 */
export function selectNewText(id: string): void {
  focusOnOpen = { id, point: undefined, all: true };
}

/**
 * Opens a text Element's link as its editor opens ("Ready to send?" points at it): the link's
 * words selected and its form open. Call before selecting the Element.
 */
export function openLinkOnCanvas(id: string, link: { url: string; text?: string }): void {
  focusOnOpen = { id, point: undefined, link };
}

/**
 * A selected text Element's text, edited in place in the email's own look: the rich editor with
 * its formatting bar (Insert a detail among its tools) docked to the block's top edge beside the
 * block's tools (`dock`). Undo and redo start it again from the designer's state.
 */
function CanvasText({ element, slot, dock }: { element: Element; slot: string; dock: CanvasDock }) {
  const view = useDesignerView();
  const { locale, texts, inherited, theme, canvasText, chipLabel } = view;
  const own = texts[slot]?.[locale] ?? "";
  const fallback = textIn(slot, locale, withoutLocale(texts, slot, locale), inherited) ?? "";
  const style = element.type === "text" ? element.style : undefined;
  const onPhone = useContext(PhoneContext);
  // Opened by a click on it: the cursor goes to the end of its text, ready to type.
  const [autofocus] = useState<CanvasFocus>(() =>
    focusOnOpen?.id !== element.id
      ? false
      : focusOnOpen.link
        ? { link: focusOnOpen.link }
        : focusOnOpen.all
          ? "all"
          : focusOnOpen.point
            ? { ...focusOnOpen.point }
            : true,
  );
  // The clicks of a double or triple click that land before the editor has loaded: the editor
  // then selects the word or the paragraph they were on.
  const keepClick = (event: MouseEvent) => {
    if (
      typeof autofocus !== "object" ||
      "link" in autofocus ||
      (event.target as HTMLElement).closest(".ProseMirror")
    ) {
      return;
    }
    autofocus.x = event.clientX;
    autofocus.y = event.clientY;
    autofocus.detail = pressCount(event);
  };
  useEffect(() => {
    if (autofocus) focusOnOpen = undefined;
  }, [autofocus]);
  const textStyle: CSSProperties = {
    padding: style?.padding ?? "10px 25px",
    backgroundColor: style?.backgroundColor,
    color: style?.color ?? theme.textColor ?? "#000000",
    textAlign: style?.align ?? "left",
    fontFamily: style?.fontFamily ?? theme.fontFamily,
    fontSize: style?.fontSize ?? 16,
    fontWeight: style?.fontWeight,
    lineHeight: style?.lineHeight === undefined ? "24px" : `${style.lineHeight}px`,
    letterSpacing: style?.letterSpacing,
    ...paragraphSpacing(style?.paragraphSpacing),
    ...headingLines(style),
    ...linkLook(theme, style?.linkUnderline),
    ...(onPhone && textOnPhone(style, onPhone)),
  };
  // While the editor loads (and until it's made), the text as it will be, at the same place: the
  // other presses of a double or triple click land on the same words.
  const still = <EmailText html={own || fallback} style={textStyle} label={chipLabel} />;
  return (
    <div onMouseDownCapture={(event) => keepClick(event.nativeEvent)}>
      <Suspense fallback={still}>
        <RichTextField
          key={`${element.id}:${locale}:${String(canvasText.revision)}`}
          label="Text"
          value={own}
          // A level above's text in this language is put in to edit; another language's (what
          // this one falls back to) stays the placeholder: it isn't a translation.
          startFrom={own === "" ? inherited[slot]?.[locale] || undefined : undefined}
          placeholder={fallback ? plainText(fallback) : "Write your text here"}
          readOnly={false}
          chipLabel={chipLabel}
          onChange={(value) => canvasText.onText(slot, value)}
          register={() => {}}
          canvas={{
            autofocus,
            dock,
            loading: still,
            style: textStyle,
            details: canvasText.variables.length > 0 ? canvasText.variables : undefined,
            align: {
              value: style?.align ?? "left",
              set:
                view.access === "design" && element.type === "text"
                  ? (side, text) => {
                      const { align: _was, ...rest } = style ?? {};
                      const next = side === "left" ? rest : { ...rest, align: side };
                      const { style: _style, ...bare } = element;
                      view.changeElement(
                        Object.keys(next).length > 0 ? { ...bare, style: next } : bare,
                        { slot, value: text },
                      );
                    }
                  : undefined,
            },
          }}
        />
      </Suspense>
    </div>
  );
}

function Approximation({
  element,
  text,
  theme,
  label,
  asksForLogo = false,
  uploadingLogo = false,
}: {
  element: Element;
  text: string | undefined;
  theme: DesignTheme;
  label?: (source: string) => string | undefined;
  /** An empty Logo block asks for the Brand logo, on a click: it says so. */
  asksForLogo?: boolean;
  /** While the logo just chosen is on its way. */
  uploadingLogo?: boolean;
}) {
  const style = "style" in element ? element.style : undefined;
  const phones = useContext(PhoneContext);
  // The phone rule's, unless the email is kept as designed on phones (docs/adr/0109).
  const onPhone = phones === "fit";
  const box: CSSProperties = {
    // On a phone a padding set is the phone's; MJML's own room (10px 25px) is as it is.
    padding:
      onPhone && style?.padding !== undefined
        ? phonePadding(style.padding)
        : (style?.padding ?? "10px 25px"),
    textAlign: style && "align" in style ? style.align : undefined,
    backgroundColor: style?.backgroundColor,
    fontFamily: theme.fontFamily,
  };
  switch (element.type) {
    case "logo": {
      const src = (element.src ?? theme.logoUrl ?? "").trim();
      return (
        // No line height, as for an Image: nothing below the picture that the email hasn't.
        <div style={{ ...box, textAlign: element.style?.align ?? "center", lineHeight: 0 }}>
          {src && !noPicture(src) ? (
            <EmailImage
              src={src}
              alt={element.alt ?? theme.senderName ?? ""}
              width={element.width ?? DEFAULT_LOGO_WIDTH}
              radius={undefined}
            />
          ) : (
            <span
              data-testid="logo-placeholder"
              // Drawn in the email's own text colour, not the dashboard's, so it reads on its card.
              className="inline-flex flex-col items-center gap-1 rounded-md border border-dashed border-current/25 bg-current/[0.04] px-5 py-3 text-xs"
              style={{
                width: element.width ?? DEFAULT_LOGO_WIDTH * 1.6,
                color: theme.textColor ?? "#000000",
              }}
            >
              <span className="opacity-70">
                <LogoIcon />
              </span>
              <span className="font-medium opacity-90">Your logo</span>
              <span className="opacity-70">
                {element.src !== undefined
                  ? "Add its image"
                  : uploadingLogo
                    ? "Uploading…"
                    : asksForLogo
                      ? "Click to add it"
                      : "Add it in Brand"}
              </span>
            </span>
          )}
        </div>
      );
    }
    case "html":
      return (
        <EmailText
          html={text}
          label={label}
          style={{
            ...box,
            color: theme.textColor ?? "#000000",
            fontSize: 16,
            lineHeight: "24px",
            ["--email-link" as string]: theme.primaryColor,
          }}
        />
      );
    case "text":
      return (
        <EmailText
          html={text}
          label={label}
          style={{
            ...box,
            color: element.style?.color ?? theme.textColor ?? "#000000",
            textAlign: element.style?.align ?? "left",
            fontFamily: element.style?.fontFamily ?? theme.fontFamily,
            // The default Layout's body text: 16 px on 24.
            fontSize: element.style?.fontSize ?? 16,
            fontWeight: element.style?.fontWeight,
            lineHeight:
              element.style?.lineHeight === undefined ? "24px" : `${element.style.lineHeight}px`,
            letterSpacing: element.style?.letterSpacing,
            ...paragraphSpacing(element.style?.paragraphSpacing),
            ...headingLines(element.style),
            ...linkLook(theme, element.style?.linkUnderline),
            ...(phones && textOnPhone(element.style, phones)),
          }}
        />
      );
    case "button": {
      const look = element.style ?? {};
      const borderWidth = look.borderWidth ?? (look.borderColor === undefined ? 0 : 1);
      return (
        <div
          style={{
            ...box,
            // The room around it is the email's. A button too wide for its column is cut at the
            // column's edge rather than laid over the next.
            padding:
              onPhone && look.padding !== undefined
                ? phonePadding(look.padding)
                : (look.padding ?? "10px 25px"),
            overflowX: "clip",
            textAlign: look.align ?? "center",
          }}
        >
          {/* As it's sent (docs/adr/0096): MJML's button, its label 13 px on 120% in the
              Brand's font, 10 px above and below it and 25 px at its sides. */}
          <span
            data-testid="button-face"
            className={cn(
              "align-top",
              look.fullWidth || look.width !== undefined ? "block text-center" : "inline-block",
            )}
            style={{
              backgroundColor: look.buttonColor ?? theme.primaryColor ?? "#414141",
              color: look.textColor ?? "#ffffff",
              borderRadius: look.borderRadius ?? 3,
              border:
                borderWidth > 0
                  ? `${borderWidth}px solid ${look.borderColor ?? theme.primaryColor ?? "#000000"}`
                  : undefined,
              // A width of its own, never wider than its column; the label's width otherwise.
              ...(!look.fullWidth &&
                look.width !== undefined && {
                  width: look.width,
                  maxWidth: "100%",
                  marginLeft: look.align === "left" ? undefined : "auto",
                  marginRight: look.align === "right" ? undefined : "auto",
                }),
              fontFamily: look.fontFamily ?? theme.fontFamily,
              fontSize: onPhone ? phoneTextSize(look.fontSize ?? 13) : (look.fontSize ?? 13),
              fontWeight: look.fontWeight ?? 400,
              lineHeight: "120%",
              letterSpacing: look.letterSpacing,
              padding: look.innerPadding ?? "10px 25px",
            }}
          >
            {text ? <ButtonWords text={text} label={label} /> : "Button"}
          </span>
          {noPicture(element.url) && (
            <span className="mt-1 block text-[0.6875rem] text-warning">No link yet</span>
          )}
        </div>
      );
    }
    case "social": {
      const size = element.style?.iconSize ?? 20;
      return (
        <div style={{ ...box, textAlign: element.style?.align ?? "center" }}>
          <span className="inline-flex max-w-full flex-wrap justify-center">
            {element.items.map((item, index) => (
              <span
                key={index}
                data-testid="social-icon"
                title={SOCIAL_NETWORK_NAMES[item.network]}
                className="inline-flex shrink-0 items-center justify-center overflow-hidden font-semibold text-white"
                style={{
                  width: size,
                  height: size,
                  margin: onPhone
                    ? phoneIconPadding(
                        element.items.length,
                        size,
                        element.style?.iconPadding ?? 4,
                        phoneRowRoom(element.style?.padding),
                      )
                    : (element.style?.iconPadding ?? 4),
                  borderRadius: 3,
                  fontSize: Math.max(8, Math.round(size * 0.45)),
                  backgroundColor:
                    element.style?.iconColor ??
                    // A picture of its own sits on nothing, as in the email.
                    (item.src && drawable(item.src.trim())
                      ? undefined
                      : item.network === "custom" || item.network === "whatsapp"
                        ? "#9ca3af"
                        : NETWORK_COLORS[item.network]),
                }}
              >
                {/* An uploaded picture is served over http in development: drawn all the same. */}
                {item.src && drawable(item.src.trim()) ? (
                  <img src={item.src.trim()} alt="" className="size-full object-contain" />
                ) : (
                  NETWORK_MARKS[item.network]
                )}
              </span>
            ))}
          </span>
        </div>
      );
    }
    case "image":
      return (
        // No line height, as in the sent email (its picture's cell has none): a picture on a
        // line would leave the line's descent below it, and a small icon would sit high.
        <div style={{ ...box, textAlign: element.style?.align ?? "center", lineHeight: 0 }}>
          {isThemeImage(element.src) ? (
            // Bound to a logo the Brand doesn't have yet: the email shows nothing here.
            <span
              data-testid="logo-placeholder"
              // In the email's own text colour, as the Logo block's placeholder.
              className="inline-flex flex-col items-center gap-1 rounded-md border border-dashed border-current/25 bg-current/[0.04] px-5 py-3 text-xs"
              style={{ color: theme.textColor ?? "#000000" }}
            >
              <span className="opacity-70">
                <LogoIcon />
              </span>
              <span className="font-medium opacity-90">Your logo</span>
              <span className="opacity-70">Add it in Brand</span>
            </span>
          ) : (
            <EmailImage
              src={element.src}
              alt={text ? plainText(text) : ""}
              width={element.width}
              radius={element.style?.borderRadius}
            />
          )}
        </div>
      );
    case "divider":
      return (
        <div style={box}>
          <hr
            style={{
              borderTop: `${element.style?.thickness ?? 1}px ${element.style?.lineStyle ?? "solid"} ${element.style?.color ?? theme.primaryColor ?? "#000000"}`,
            }}
          />
        </div>
      );
    case "spacer":
      return (
        <div
          // The label sits at the left, clear of the centred "+" buttons of a chosen spacer and of
          // the 20px drag handle at its left edge in a Box.
          className="flex items-center justify-start bg-[repeating-linear-gradient(45deg,transparent,transparent_6px,rgb(0_0_0/0.04)_6px,rgb(0_0_0/0.04)_12px)] pl-7 text-[0.6875rem]"
          style={{ height: element.height }}
        >
          {/* On a chip of the designer's, legible on any card. */}
          <span className="rounded-sm bg-background/85 px-1 text-muted-foreground">
            {element.height} px
          </span>
        </div>
      );
    default:
      return null;
  }
}

/** The colours MJML's icons sit on, by network (TikTok and Threads: Livery's, as black). */
const NETWORK_COLORS: Record<SocialNetwork, string> = {
  facebook: "#3b5998",
  instagram: "#3f729b",
  x: "#000000",
  youtube: "#eb3323",
  tiktok: "#000000",
  linkedin: "#0077b5",
  pinterest: "#bd081c",
  whatsapp: "#25d366",
  threads: "#000000",
  custom: "#9ca3af",
};

/** A network's mark on the canvas, where the email shows its icon. */
const NETWORK_MARKS: Record<SocialNetwork, string> = {
  facebook: "f",
  instagram: "IG",
  x: "X",
  youtube: "▶",
  tiktok: "♪",
  linkedin: "in",
  pinterest: "P",
  whatsapp: "W",
  threads: "@",
  custom: "★",
};

/**
 * A button's label on the canvas: its words, and each detail in it as a chip showing its example
 * ("Get 15% off now" for `Get {{ discountPercent }}% off now`), as a text shows one, in the
 * button's own colour. Never the Liquid as written.
 */
function ButtonWords({
  text,
  label,
}: {
  text: string;
  label?: (source: string) => string | undefined;
}) {
  const parts = plainText(text).split(/(\{\{[\s\S]*?\}\})/);
  return parts.map((part, index) => {
    if (index % 2 === 0) return part;
    const words = label?.(part);
    const shown = words ? chipParts(words, part) : { label: liquidLabel(part), title: part };
    return (
      <span key={index} className="liquid-chip" title={shown.title} style={{ color: "inherit" }}>
        {shown.label}
      </span>
    );
  });
}

/**
 * A text Element's HTML as the email shows it (`canvasHtml`: nothing runs, loads but https
 * images, or navigates), with its variables as chips. An image that fails to load is marked.
 */
function EmailText({
  html,
  style,
  label,
}: {
  html: string | undefined;
  style: CSSProperties;
  label?: (source: string) => string | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => (html ? canvasHtml(html, label) : ""), [html, label]);
  const empty = shown.trim() === "";
  useEffect(() => {
    const node = box.current;
    // `error` doesn't bubble: caught on its way down.
    const broken = (event: Event) => {
      if (event.target instanceof HTMLImageElement) event.target.classList.add("broken");
    };
    node?.addEventListener("error", broken, true);
    return () => node?.removeEventListener("error", broken, true);
  }, [empty]);
  if (empty) {
    return (
      <div className="text-sm" style={style}>
        <span className="text-muted-foreground italic">Empty</span>
      </div>
    );
  }
  return (
    <div
      ref={box}
      data-testid="email-text"
      className="email-html canvas-text"
      style={style}
      dangerouslySetInnerHTML={{ __html: shown }}
    />
  );
}

/** Under this many pixels tall, a divider or spacer is hard to hit: its click area reaches past it. */
const THIN = 8;

/**
 * Whether a divider or spacer is drawn under `THIN` pixels tall (a divider's line and the room
 * above and below it; a divider's room is MJML's 10px unless set).
 */
function thinBlock(element: Element): boolean {
  if (element.type === "spacer") return element.height < THIN;
  if (element.type !== "divider") return false;
  const [top, , bottom] = fourSides(element.style?.padding ?? "10px 25px").map((side) =>
    Number.parseInt(side, 10),
  );
  return (top ?? 0) + (bottom ?? 0) + (element.style?.thickness ?? 1) < THIN;
}

/**
 * An image Element as the email shows it: the image itself at its width and corners when its URL
 * is plain https; with Liquid in it (or while it fails to load), a placeholder with the URL.
 */
function EmailImage({
  src,
  alt,
  width,
  radius,
}: {
  src: string;
  alt: string;
  width: number | undefined;
  radius: number | undefined;
}) {
  const url = src.trim();
  const [failed, setFailed] = useState<string>();
  // An uploaded image is served over http in development: the canvas draws it all the same.
  if (drawable(url) && failed !== url) {
    return (
      <img
        src={url}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(url)}
        className="inline-block h-auto max-w-full align-top"
        style={{ width: width ?? "100%", borderRadius: radius }}
      />
    );
  }
  return (
    <span
      className="inline-flex min-h-20 w-full max-w-full flex-col items-center justify-center gap-1 rounded-sm bg-muted px-3 py-4 text-xs text-muted-foreground"
      style={{ width, borderRadius: radius }}
    >
      <ImageIcon />
      {noPicture(url) ? (
        // An Image block with no picture yet: said plainly, never as its unfinished address.
        <span>No image yet</span>
      ) : (
        <>
          <span className="max-w-full truncate">{url}</span>
          {failed === url && <span>The image didn't load</span>}
          <span>{alt || "No description"}</span>
        </>
      )}
    </span>
  );
}

function GripIcon() {
  return (
    <svg aria-hidden viewBox="0 0 10 16" className="h-4 w-2.5" fill="currentColor">
      {[2, 8, 14].map((y) => (
        <g key={y}>
          <circle cx="2.5" cy={y} r="1.3" />
          <circle cx="7.5" cy={y} r="1.3" />
        </g>
      ))}
    </svg>
  );
}

function LogoIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor">
      <rect x="3" y="6" width="18" height="12" rx="3" strokeWidth="1.5" />
      <path d="M7.5 14.5 10 10l2 3 1.5-2 3 3.5" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function ImageIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor">
      <rect x="3" y="4" width="18" height="16" rx="2" strokeWidth="1.5" />
      <circle cx="9" cy="10" r="1.75" strokeWidth="1.5" />
      <path d="m4 18 5-5 4 4 3-3 4 4" strokeWidth="1.5" />
    </svg>
  );
}
