/**
 * A text Element's text as rich text (ADR 0043): bold, italic, underline, strikethrough, links,
 * lists, headings, alignment, colour, size and line breaks, with the Template's variables as chips. It
 * reads and writes the same HTML-with-Liquid string the textarea did, so the compile pipeline
 * doesn't change; what it can't keep as it is (an image, a table, other styles, Liquid tags) opens
 * in the HTML view instead, which edits the string itself.
 */
import { useDeveloperDetails } from "../developer-mode.ts";
import { pressCount } from "./presses.ts";
import {
  Extension,
  mergeAttributes,
  Node,
  nodeInputRule,
  nodePasteRule,
  type AnyExtension,
  type Editor,
} from "@tiptap/core";
import { TextAlign } from "@tiptap/extension-text-align";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import {
  AllSelection,
  NodeSelection,
  Plugin,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Color, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Placeholder, UndoRedo } from "@tiptap/extensions";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import {
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  readText,
  TEXT_NOT_KEPT,
  textLossWords,
  textSize,
  THEME_COLOURS,
} from "@livery/contract";
import { InfoTip } from "@/components/ui/info-tip";
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  AlignIcon,
  BoldIcon,
  BulletListIcon,
  CheckIcon,
  ChevronDownIcon,
  ClearFormattingIcon,
  HeadingIcon,
  ItalicIcon,
  LinkIcon,
  NumberedListIcon,
  ParagraphIcon,
  StrikethroughIcon,
  TextColourIcon,
  UnderlineIcon,
} from "@/components/icons";
import { onMenuKeys, POPOVER_PANEL, usePopover } from "@/components/ui/popover";
import {
  ChipFieldMenu,
  fieldToken,
  isDateField,
  VariablePicker,
} from "@/components/variable-picker";
import { Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fieldOutput, outputSource, withField } from "../field-output.ts";
import { DesignerViewContext } from "./context.ts";
import {
  asLink,
  linkProblem,
  NOT_A_LINK,
  canvasHtml,
  CHIP_SAMPLE,
  chipParts,
  cleanPastedHtml,
  liquidLabel,
  LIQUID_OUTPUT,
  parseLiquidHtml,
  unescapeLiquid,
} from "./liquid-html.ts";
import { TEXT_SIZES, THEME_COLOUR_NAMES, themeColourValue } from "./properties.tsx";

/** A field that takes `{{ variable }}` from the picker at its cursor. */
export interface InsertTarget {
  insert: (token: string) => void;
  readOnly: () => boolean;
  connected: () => boolean;
}

/**
 * A variable's words and sample ("First name · Ana"), or undefined for its Liquid: the chip shows
 * the sample, the words on hover (`chipParts`).
 */
export type ChipLabel = (source: string) => string | undefined;

/**
 * A variable in the text: an atom that shows its path (or, with `label`, its sample) and is
 * written back as `{{ path }}`.
 */
function variableNode(label?: ChipLabel) {
  return Variable.extend({
    renderHTML({ node, HTMLAttributes }) {
      const source = node.attrs.source as string;
      // The sample ("Ada"), its words in the tooltip ("First name: example Ada").
      const words = label?.(source);
      const shown = words
        ? chipParts(words, source)
        : { label: liquidLabel(source), title: source };
      return [
        "span",
        mergeAttributes(HTMLAttributes, {
          class: "liquid-chip",
          title: shown.title,
          contenteditable: "false",
        }),
        shown.label,
      ];
    },
  });
}

const Variable = Node.create({
  name: "variable",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      source: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-liquid") ?? "",
        renderHTML: (attributes) => ({ "data-liquid": attributes.source as string }),
      },
    };
  },
  parseHTML() {
    return [{ tag: LIQUID_OUTPUT }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const source = node.attrs.source as string;
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "liquid-chip",
        title: source,
        contenteditable: "false",
      }),
      liquidLabel(source),
    ];
  },
  renderText({ node }) {
    return node.attrs.source as string;
  },
  addInputRules() {
    return [
      nodeInputRule({
        find: /\{\{\s*[^{}]+?\s*\}\}$/,
        type: this.type,
        getAttributes: (match) => ({ source: match[0] }),
      }),
    ];
  },
  addPasteRules() {
    return [
      nodePasteRule({
        find: /\{\{\s*[^{}]+?\s*\}\}/g,
        type: this.type,
        getAttributes: (match) => ({ source: match[0] }),
      }),
    ];
  },
});

/**
 * Where a selection that is exactly one variable chip ends (a click on it, or Shift+arrow over it),
 * or undefined when the selection is anything else.
 */
function selectedChip(state: EditorState): { to: number } | undefined {
  const { selection, doc } = state;
  if (selection instanceof NodeSelection) {
    return selection.node.type.name === "variable" ? { to: selection.to } : undefined;
  }
  if (selection.empty) return undefined;
  const only = doc.nodeAt(selection.from);
  return only?.type.name === "variable" && selection.from + only.nodeSize === selection.to
    ? { to: selection.to }
    : undefined;
}

/** A letter or digit: what a double-click selects a run of, as a word. */
const WORD = /[\p{L}\p{N}_]/u;

/**
 * The box of the line of `chip` that `clientY` is on, or undefined off its lines. A long chip
 * wraps as words do: the box around all its lines spans the paragraph's width, and isn't it.
 */
function chipLineAt(chip: Element, clientY: number): DOMRect | undefined {
  return [...chip.getClientRects()].find(
    (line) => clientY >= line.top - 2 && clientY <= line.bottom + 2,
  );
}

/**
 * The document position under a point, the point first brought inside the editor's box. The
 * browser puts a point past a chip that ends a line (a click after the last word, or past the end
 * of the line) before the chip; from the chip's right half on, that line, it's after it.
 */
export function caretAt(view: EditorView, clientX: number, clientY: number): number | undefined {
  const box = view.dom.getBoundingClientRect();
  const left = Math.min(Math.max(clientX, box.left + 1), box.right - 1);
  const top = Math.min(Math.max(clientY, box.top + 1), box.bottom - 1);
  let pos = view.posAtCoords({ left, top })?.pos;
  if (pos === undefined) return undefined;
  // A point between two paragraphs (in the gap a block's click often lands in) resolves between
  // them, where no cursor can go: the end of the paragraph before it, else the start of the next.
  const $pos = view.state.doc.resolve(pos);
  if (!$pos.parent.inlineContent) {
    const near = TextSelection.findFrom($pos, -1, true) ?? TextSelection.findFrom($pos, 1, true);
    if (near) pos = near.head;
  }
  const after = view.state.doc.resolve(pos).nodeAfter;
  if (after?.type.name !== "variable") return pos;
  const chip = view.nodeDOM(pos);
  if (!(chip instanceof HTMLElement)) return pos;
  const at = chipLineAt(chip, top);
  return at && left >= at.left + at.width / 2 ? pos + after.nodeSize : pos;
}

function positionAt(view: EditorView, event: MouseEvent): number | undefined {
  return caretAt(view, event.clientX, event.clientY);
}

/**
 * Where a link to `url` is in the text: the one whose words are `text` when it's given (a text
 * can link to one address twice), else the first.
 */
function linkRange(
  editor: Editor,
  url: string,
  text: string | undefined,
): { from: number; to: number } | undefined {
  const runs: { from: number; to: number; words: string }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const href = node.marks.find((mark) => mark.type.name === "link")?.attrs.href as
      string | undefined;
    if (href?.trim() !== url) return;
    const last = runs.at(-1);
    if (last && last.to === pos) {
      last.to = pos + node.nodeSize;
      last.words += node.text ?? "";
    } else runs.push({ from: pos, to: pos + node.nodeSize, words: node.text ?? "" });
  });
  const wanted = text?.replace(/…$/, "");
  return (wanted ? runs.find((run) => runWords(run).startsWith(wanted)) : undefined) ?? runs[0];
}

/** A link's words, spaces folded. */
function runWords(run: { words: string }): string {
  return run.words.replace(/\s+/g, " ").trim();
}

/** The word at `pos` (letters and digits; a chip is never part of one), or the one character. */
function wordAt(doc: ProseMirrorNode, pos: number): { from: number; to: number } {
  const $pos = doc.resolve(pos);
  const { parent } = $pos;
  // One character per position: a chip is one, as its node is.
  const text = parent.textBetween(0, parent.content.size, undefined, "\ufffc");
  let start = $pos.parentOffset;
  let end = start;
  while (start > 0 && WORD.test(text[start - 1]!)) start--;
  while (end < text.length && WORD.test(text[end]!)) end++;
  if (start === end && end < text.length && text[end] !== "\ufffc") end++;
  return { from: $pos.start() + start, to: $pos.start() + end };
}

/**
 * Selecting with the pointer, done by the editor rather than the browser. A chip is a piece of
 * the line the browser can't edit, and it moved a selection dragged across one: the selection's
 * start went to just before the chip, so typing over "tion {chip} a été" replaced only
 * "{chip} a été", and the text came out garbled. Here a press puts the cursor where it is (beside a
 * chip, from its nearer half, on a chip), a drag selects from there, a double-click selects the
 * word and a triple-click the paragraph; Shift extends the selection.
 */
/** What the editor's element is told when a field's chip is clicked: which, and where it is. */
const CHIP_CLICK = "livery:chip-click";
interface ChipClick {
  pos: number;
  chip: Element;
}

/**
 * A chip's field (`firstName`, through filters or not), or undefined for any other node or Liquid
 * that isn't one field.
 */
function chipPath(node: ProseMirrorNode | null | undefined): string | undefined {
  if (node?.type.name !== "variable") return undefined;
  return fieldOutput(node.attrs.source as string)?.path;
}

/**
 * A click on a chip (the button let go on it, every click of a double one too) opens its menu,
 * where the text has one (`CHIP_CLICK`). On the click, not the press: a menu opened on the press
 * is shut by the browser as the button comes up outside it.
 */
function chipClick(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
    return false;
  }
  if (!view.editable) return false;
  const chip = (event.target as HTMLElement | null)?.closest(".liquid-chip");
  if (!chip || !view.dom.contains(chip)) return false;
  const pos = view.posAtDOM(chip, 0);
  if (view.state.doc.nodeAt(pos)?.type.name !== "variable") return false;
  view.dom.dispatchEvent(new CustomEvent<ChipClick>(CHIP_CLICK, { detail: { pos, chip } }));
  return false;
}

function pointerSelect(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey) return false;
  if (!view.editable) return false;
  const target = event.target as HTMLElement | null;
  if (!target || !view.dom.contains(target)) return false;
  const pos = positionAt(view, event);
  if (pos === undefined) return false;
  const presses = pressCount(event);
  event.preventDefault();
  view.focus();
  const select = (anchor: number, head: number) => {
    const { doc } = view.state;
    const selection = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
    view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
  };
  // On a chip, or just beside it (a click aimed at its edge lands a hair outside): beside it.
  const chip =
    target.closest(".liquid-chip") ??
    [...view.dom.querySelectorAll(".liquid-chip")].find((one) => {
      if (presses !== 1) return false;
      return [...one.getClientRects()].some(
        (line) =>
          event.clientY >= line.top &&
          event.clientY <= line.bottom &&
          event.clientX >= line.left - CHIP_SNAP &&
          event.clientX <= line.right + CHIP_SNAP,
      );
    });
  if (chip && !event.shiftKey) {
    const nodePos = view.posAtDOM(chip, 0);
    const node = view.state.doc.nodeAt(nodePos);
    if (node?.type.name === "variable") {
      const box = chipLineAt(chip, event.clientY) ?? chip.getBoundingClientRect();
      const at = event.clientX >= box.left + box.width / 2 ? nodePos + node.nodeSize : nodePos;
      select(at, at);
      return true;
    }
  }
  if (presses === 2 && !event.shiftKey) {
    const word = wordAt(view.state.doc, pos);
    select(word.from, word.to);
    return true;
  }
  if (presses >= 3 && !event.shiftKey) {
    const $pos = view.state.doc.resolve(pos);
    select($pos.start(), $pos.end());
    return true;
  }
  const anchor = event.shiftKey ? view.state.selection.anchor : pos;
  select(anchor, pos);
  const owner = view.dom.ownerDocument;
  const move = (moved: MouseEvent) => {
    if (view.isDestroyed) return;
    const head = positionAt(view, moved);
    if (head !== undefined) select(anchor, head);
  };
  const up = () => {
    owner.removeEventListener("mousemove", move);
    owner.removeEventListener("mouseup", up);
  };
  owner.addEventListener("mousemove", move);
  owner.addEventListener("mouseup", up);
  return true;
}

/** Which end of the paragraph a key goes to: Home or End, or Cmd+Left or Cmd+Right on a Mac. */
function lineEnd(event: globalThis.KeyboardEvent): "start" | "end" | undefined {
  if (event.altKey || event.ctrlKey) return undefined;
  if (event.metaKey) {
    if (event.key === "ArrowRight") return "end";
    if (event.key === "ArrowLeft") return "start";
    return undefined;
  }
  if (event.key === "End") return "end";
  if (event.key === "Home") return "start";
  return undefined;
}

/**
 * Keeps a variable chip from going by accident. A click on a chip puts the cursor beside it (after
 * it from its right half, the side a click past the end of a line lands on) instead of selecting
 * it; and typing or Enter while a chip is selected goes after it rather than replacing it, as
 * typing over a selection with chips in it keeps them. Only Backspace, Delete or cutting removes
 * one.
 */
function chipGuard(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: { mousedown: pointerSelect, click: chipClick },
      handleTextInput(view, _from, _to, text) {
        const chip = selectedChip(view.state);
        if (chip) {
          const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, chip.to));
          view.dispatch(tr.insertText(text));
          return true;
        }
        // Typing over a selection with chips in it replaces its text and keeps its chips, right
        // after what was typed; typing over everything (Select all) replaces everything.
        const { selection, doc } = view.state;
        if (selection.empty || selection instanceof AllSelection) return false;
        const { from, to } = selection;
        if (from <= 1 && to >= doc.content.size - 1) return false;
        // Over whole paragraphs (a triple-click), what's typed replaces them, chips and all.
        const { $from, $to } = selection;
        if ($from.parentOffset === 0 && $to.parentOffset === $to.parent.content.size) return false;
        const chips: ProseMirrorNode[] = [];
        doc.nodesBetween(from, to, (node) => {
          if (node.type.name === "variable") chips.push(node);
        });
        if (chips.length === 0) return false;
        const tr = view.state.tr.delete(from, to).insertText(text, from);
        const caret = from + text.length;
        tr.insert(caret, Fragment.from(chips));
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView());
        return true;
      },
      handleKeyDown(view, event) {
        // Left or Right beside a chip steps over it, to the cursor on its other side: the
        // browser's step selects the chip, and what's typed next then went after it.
        const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
        if (plain && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          const { selection, doc } = view.state;
          const left = event.key === "ArrowLeft";
          const chip = selectedChip(view.state);
          let to: number | undefined;
          if (chip) to = left ? selection.from : selection.to;
          else if (selection.empty) {
            const { $head } = selection;
            const beside = left ? $head.nodeBefore : $head.nodeAfter;
            if (beside?.type.name === "variable") {
              to = left ? $head.pos - beside.nodeSize : $head.pos + beside.nodeSize;
            }
          }
          if (to !== undefined) {
            view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, to)));
            return true;
          }
        }
        // Home and End (and Cmd+Left, Cmd+Right) go to the ends of the paragraph, past any chip.
        // The browser's own stop short of a chip, at the end of a line that wraps before one, and
        // End on a Mac doesn't move the cursor at all; either way, what was typed next landed
        // mid-sentence.
        const ends = lineEnd(event);
        if (ends !== undefined) {
          const { selection, doc } = view.state;
          const { $head } = selection;
          if (!$head.parent.isTextblock) return false;
          const at = ends === "end" ? $head.end() : $head.start();
          const anchor = event.shiftKey ? selection.anchor : at;
          view.dispatch(
            view.state.tr.setSelection(TextSelection.create(doc, anchor, at)).scrollIntoView(),
          );
          return true;
        }
        const chip = selectedChip(view.state);
        if (!chip || event.key !== "Enter") return false;
        // The cursor goes after the chip; Enter itself then splits the line there.
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, chip.to)));
        return false;
      },
    },
  });
}

/** Before the keymaps, so Enter on a selected chip moves past it first. */
const ChipGuard = Extension.create({
  name: "chipGuard",
  priority: 1000,
  addProseMirrorPlugins: () => [chipGuard()],
});

/**
 * A link's URL, as the link field takes it once it has its https:// (`asLink`): a web address,
 * mailto: or tel:, a place in the email, or Liquid that gives one.
 */
const LINK_URL = /^(https?:\/\/\S+|mailto:\S+|tel:\S+|sms:\S+|#\S*|\{\{[\s\S]*)$/i;

/** Where a canvas text opened by a click puts its cursor: at that point, or (true) at its end. */
export type CanvasFocus =
  | boolean
  /** A Text just added: all its words selected, so what's typed takes their place. */
  | "all"
  | { x: number; y: number; detail?: number }
  /** A link to open: its words selected and its form open ("Ready to send?" points at it). */
  | { link: { url: string; text?: string } };

/**
 * The selected block's own tools (Move up, Move down, Delete), which sit at the right of its top
 * edge: the formatting bar stops short of them, and `onAbove` says when the bar is above the
 * block too, so they line up with it as one header.
 */
export interface CanvasDock {
  tools: () => HTMLElement | null | undefined;
  onAbove: (above: boolean) => void;
}

/** Where a text's lines go: left, centred or right. */
export type Side = "left" | "center" | "right";

/**
 * A Text block's own alignment (`style.align`), the one every paragraph without its own follows:
 * the formatting bar's alignment shows it, and with the whole text chosen sets it (`set`, with the
 * text as it is once its paragraphs' own alignments are cleared), where the block's look is the
 * person's to change; else (`set` absent) the bar aligns paragraphs only.
 */
export interface BlockAlign {
  value: Side;
  set?: (side: Side, text: string) => void;
}

/** A text edited in place on the canvas. */
export interface CanvasOptions {
  /** The email's look for the text. */
  style: CSSProperties;
  /** The details "Insert a detail" offers, in the formatting bar; none: no such button. */
  details?: readonly string[];
  /** The block's own alignment, which the bar's alignment shows and sets (`BlockAlign`). */
  align?: BlockAlign;
  autofocus?: CanvasFocus;
  dock?: CanvasDock;
  /** The text as it will be, at the same place, shown until its editor is made. */
  loading?: ReactNode;
}

/** What the rich editor knows: everything it can show is what it writes back. */
export function richTextExtensions(placeholder?: () => string, label?: ChipLabel): AnyExtension[] {
  return [
    StarterKit.configure({
      blockquote: false,
      code: false,
      codeBlock: false,
      horizontalRule: false,
      dropcursor: false,
      gapcursor: false,
      trailingNode: false,
      heading: { levels: [1, 2, 3] },
      link: {
        openOnClick: false,
        autolink: false,
        linkOnPaste: true,
        // Kept as written: no target or rel the email didn't have.
        HTMLAttributes: { target: null, rel: null, class: null },
        isAllowedUri: (url) => linkProblem(url) === undefined,
      },
    }),
    // A colour stops where its words do: what's typed after them is the text's own colour (a
    // colour chosen with nothing selected still colours what's typed next).
    TextStyle.extend({ inclusive: false }),
    Color,
    TextSize,
    TextAlign.configure({
      types: ["heading", "paragraph"],
      alignments: ["left", "center", "right"],
    }),
    label ? variableNode(label) : Variable,
    ChipGuard,
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
  ];
}

/**
 * A size of its own on words (docs/adr/0101), in whole pixels within a Text's limits: the one form
 * the editor keeps (`readText`). Any other size (an `em`, a `pt`) isn't read, so the editor never
 * shows a size it wouldn't store.
 */
const TextSize = FontSize.extend({
  addGlobalAttributes() {
    return [
      {
        types: ["textStyle"],
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element: HTMLElement) => {
              const size = textSize(element.style.fontSize);
              return size === undefined ? null : `${String(size)}px`;
            },
            renderHTML: (attributes: { fontSize?: string | null }) =>
              attributes.fontSize ? { style: `font-size: ${attributes.fontSize}` } : {},
          },
        },
      },
    ];
  },
});

/** Starts with a block (`<p>`, a heading, a list): written back whole; else one paragraph's content. */
function startsWithBlock(value: string): boolean {
  return /^\s*<(p|h[1-6]|ul|ol|div|blockquote|table)\b/i.test(value);
}

/** `value` as the rich editor reads it: variables as chips, attributes as written. */
export function toEditorHtml(value: string): string {
  return parseLiquidHtml(value).innerHTML;
}

/**
 * The rich editor's HTML as the value to store: chips back to `{{ … }}` exactly, an `<li>` holding
 * one paragraph without it (as written by hand), and, when the value didn't start with a block,
 * a lone paragraph as its content, so `Hi {{ name }}` stays that and gets no margins.
 */
export function fromEditorHtml(html: string, inline: boolean): string {
  const body = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html").body;
  for (const chip of body.querySelectorAll(LIQUID_OUTPUT)) {
    chip.replaceWith(body.ownerDocument.createTextNode(chip.getAttribute("data-liquid") ?? ""));
  }
  // The editor shows spaces typed one after another as typed; an email would show them as one.
  // So all but the last of them are spaces that don't break, and the gap is sent as it's seen.
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (text.data.includes("  ")) {
      text.data = text.data.replace(/ {2,}/g, (run) => `${" ".repeat(run.length - 1)} `);
    }
  }
  for (const item of body.querySelectorAll("li")) {
    const only = item.children[0];
    if (item.childNodes.length === 1 && only?.tagName === "P" && only.attributes.length === 0) {
      only.replaceWith(...only.childNodes);
    }
  }
  const only = body.children[0];
  const lone =
    body.childNodes.length === 1 && only?.tagName === "P" && only.attributes.length === 0;
  const out = inline && lone ? only.innerHTML : body.innerHTML;
  // An editor with nothing in it is a value of nothing.
  return unescapeLiquid(out === "<p></p>" ? "" : out);
}

/**
 * The rich editor's HTML as the value to store, in the one form the editor writes
 * (`readText`, docs/adr/0098): so opening a text and saving it again changes nothing.
 */
export function storedText(html: string, inline: boolean): string {
  return readText(fromEditorHtml(html, inline)).kept;
}

/**
 * Why the rich editor can't show `value` whole, for a developer (the HTML view says it), or
 * undefined when it can: the rule is `readText`'s, which the API warns by too.
 */
export function richTextProblem(value: string): string | undefined {
  const [first] = readText(value).lost;
  if (first === undefined) return undefined;
  return {
    rules: "It has Liquid tags like {% if %}, which only the HTML view keeps.",
    picture: "It has an image (an img tag), which only the HTML view keeps.",
    table: "It has a table, which only the HTML view keeps.",
    styles: "It has styles the rich editor can't keep (only alignment and colour).",
    other: "It has HTML the rich editor would change.",
  }[first];
}

/** Whether `value` holds what the rich editor can't keep, said in a manager's words. */
function lostWords(value: string): string | undefined {
  const { lost } = readText(value);
  return lost.length === 0 ? undefined : textLossWords(lost);
}

/**
 * Whether the text is shown as rich text, as its HTML, or (`kept`) as it was opened, untouched,
 * because its formatting can't be kept in the rich editor and the person chose to keep it.
 */
type Mode = "rich" | "html" | "kept";

/**
 * What a manager is told of a text that has formatting the rich editor can't keep (docs/adr/0098):
 * in plain words, with a way to keep the original as it is, or (once kept) to edit it here after
 * all.
 */
function NotKeptNotice({
  words,
  kept,
  onKeep,
  onEdit,
}: {
  words: string;
  kept: boolean;
  onKeep: () => void;
  onEdit: () => void;
}) {
  return (
    <div
      role="note"
      data-testid="text-not-kept"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-warning/10 px-2 py-1 text-xs text-foreground"
    >
      <span className="inline-flex items-center">
        {kept ? "The original is kept as it was" : TEXT_NOT_KEPT}
        <InfoTip about="formatting that couldn't be kept" className="ml-1">
          {kept
            ? `It has ${words}, which can't be changed here. To change its words, choose Edit here, and that formatting is removed.`
            : `It had ${words}, which can't be changed here. Your edits are saved without it. Keep the original to send it as it was.`}
        </InfoTip>
      </span>
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={kept ? onEdit : onKeep}
        className="rounded-sm px-1 font-medium underline underline-offset-2 outline-none hover:text-warning focus-visible:ring-3 focus-visible:ring-ring/70"
      >
        {kept ? "Edit here" : "Keep the original"}
      </button>
    </div>
  );
}

/** A text kept as it was opened: shown as the email shows it, not edited. */
function KeptText({
  value,
  style,
  label,
}: {
  value: string;
  style?: CSSProperties;
  label?: ChipLabel;
}) {
  return (
    <div
      data-testid="text-kept"
      className={cn(
        "email-html",
        style ? "canvas-text" : "rounded-md border bg-white px-3 py-2 text-sm text-[#111827]",
      )}
      style={style}
      // The canvas's own reading of it: nothing in it runs, loads or navigates.
      dangerouslySetInnerHTML={{ __html: canvasHtml(value, label) }}
    />
  );
}

/**
 * A text Element's text field: the rich editor with its toolbar, or the HTML view (the stored
 * string in a textarea). Each edit reports the whole value (`onChange`), as the textarea did.
 */
export function RichTextField({
  label,
  labelId: outerLabelId,
  value,
  placeholder,
  codePlaceholder = placeholder,
  readOnly,
  note,
  describedBy,
  startFrom,
  chipLabel,
  onChange,
  register,
  canvas,
}: {
  label: string;
  /**
   * Edited in place on the designer's canvas: the text in the email's own look (`style`), the
   * formatting bar docked to its top edge, and `picker` and HTML under it.
   */
  canvas?: CanvasOptions;
  /** A label shown elsewhere, which names the field instead of `label` (then not shown). */
  labelId?: string;
  value: string;
  placeholder: string;
  /** The HTML view's placeholder, when it should keep the Liquid the rich one reads as words. */
  codePlaceholder?: string;
  readOnly: boolean;
  note?: ReactNode;
  /** More description for the text box, by id. */
  describedBy?: string;
  /**
   * Text the field inherits: shown as its placeholder while it has none of its own, and put in it,
   * all selected, when it's focused empty, so typing replaces it and the arrow keys edit it.
   */
  startFrom?: string;
  /** Variable chips in words with their sample; the HTML view keeps the Liquid. */
  chipLabel?: ChipLabel;
  onChange: (value: string) => void;
  register: (target: InsertTarget, focused: boolean) => void;
}) {
  const id = useId();
  const labelId = outerLabelId ?? `${id}-label`;
  const [problem, setProblem] = useState(() => richTextProblem(value));
  // The HTML view is a developer detail (docs/adr/0098): to a manager a text the rich editor
  // can't show whole opens as rich text all the same, saying what it couldn't keep.
  const developer = useDeveloperDetails();
  const [mode, setMode] = useState<Mode>(problem && developer ? "html" : "rich");
  const [said, setSaid] = useState<string>();
  const showToggle = developer;
  const textarea = useRef<HTMLTextAreaElement>(null);
  /** The text as it was opened, for "Keep the original", and what of it can't be kept. */
  const [original] = useState(value);
  const [notKept] = useState(() => lostWords(value));
  const notice = notKept && mode !== "html" && (
    <NotKeptNotice
      words={notKept}
      kept={mode === "kept"}
      onKeep={() => {
        if (value !== original) onChange(original);
        setMode("kept");
      }}
      onEdit={() => setMode("rich")}
    />
  );

  function toggle() {
    if (mode !== "html") {
      setMode("html");
      setSaid(undefined);
      return;
    }
    const why = richTextProblem(value);
    setProblem(why);
    if (why) setSaid(`Still in HTML: ${why}`);
    else {
      setMode("rich");
      setSaid(undefined);
    }
  }

  const htmlTarget = (): InsertTarget => ({
    connected: () => textarea.current?.isConnected ?? false,
    readOnly: () => readOnly,
    insert(token) {
      const input = textarea.current;
      if (!input) return;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      onChange(input.value.slice(0, start) + token + input.value.slice(end));
      requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(start + token.length, start + token.length);
      });
    },
  });

  const htmlToggle = showToggle && (
    <button
      type="button"
      aria-pressed={mode === "html"}
      title={mode === "html" ? "Edit as rich text" : "Edit the HTML"}
      onMouseDown={(event) => event.preventDefault()}
      onClick={toggle}
      className={cn(
        "inline-flex h-7 items-center rounded-md px-1.5 font-mono text-[0.6875rem] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70",
        mode === "html" && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
      )}
    >
      HTML
    </button>
  );
  if (canvas) {
    return (
      <div className="relative flex min-w-0 flex-col">
        <span id={labelId} className="sr-only">
          {label}
        </span>
        {mode === "html" ? (
          <div className="flex flex-col gap-1 p-1">
            <div className="flex justify-end">{htmlToggle}</div>
            {problem && (
              <p id={`${id}-why`} className="text-xs text-muted-foreground">
                {problem}
              </p>
            )}
            <Textarea
              ref={textarea}
              data-testid="text-html"
              aria-labelledby={labelId}
              aria-describedby={problem ? `${id}-why` : undefined}
              value={value}
              placeholder={placeholder}
              spellCheck={false}
              className="min-h-28 font-mono text-xs"
              onChange={(event) => onChange(event.target.value)}
              onFocus={() => register(htmlTarget(), true)}
            />
          </div>
        ) : mode === "kept" ? (
          <div className="relative flex min-w-0 flex-col">
            <KeptText value={value} style={canvas.style} label={chipLabel} />
            <div className="absolute top-full left-0 z-[7] flex w-max max-w-full flex-wrap items-center gap-1 rounded-b-md border-2 border-t-0 border-select bg-background px-1 py-0.5 shadow-sm">
              {notice}
              {htmlToggle}
            </div>
          </div>
        ) : (
          <RichEditor
            labelId={labelId}
            describedBy={describedBy}
            startFrom={startFrom}
            chipLabel={chipLabel}
            value={value}
            placeholder={placeholder}
            readOnly={readOnly}
            onChange={onChange}
            register={register}
            canvas={{
              ...canvas,
              notice: notice || undefined,
              onHtml: showToggle ? toggle : undefined,
            }}
          />
        )}
        {said && (
          <p role="status" className="text-xs text-destructive">
            {said}
          </p>
        )}
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1",
        outerLabelId && mode === "rich" && "relative [&_[role=toolbar]]:pr-16",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-2",
          outerLabelId && (mode === "rich" ? "absolute top-1.5 right-1.5 z-[1]" : "justify-end"),
        )}
      >
        {!outerLabelId && (
          <span id={labelId} className="text-xs font-medium">
            {label}
          </span>
        )}
        {showToggle && (
          <button
            type="button"
            aria-pressed={mode === "html"}
            title={mode === "html" ? "Edit as rich text" : "Edit the HTML"}
            onClick={toggle}
            className={cn(
              "rounded-sm border px-1.5 py-0.5 font-mono text-[0.6875rem] text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70",
              mode === "html" && "border-primary bg-primary/5 text-primary",
            )}
          >
            HTML
          </button>
        )}
      </div>
      {mode === "html" ? (
        <>
          {problem && (
            <p id={`${id}-why`} className="text-xs text-muted-foreground">
              {problem}
            </p>
          )}
          <Textarea
            ref={textarea}
            data-testid="text-html"
            id={`${id}-html`}
            aria-labelledby={labelId}
            aria-describedby={
              [problem ? `${id}-why` : "", describedBy ?? ""].join(" ").trim() || undefined
            }
            value={value}
            placeholder={codePlaceholder}
            readOnly={readOnly}
            spellCheck={false}
            className="min-h-28 font-mono text-xs"
            onChange={(event) => onChange(event.target.value)}
            onFocus={() => register(htmlTarget(), true)}
          />
        </>
      ) : (
        <>
          {notice}
          {mode === "kept" ? (
            <KeptText value={value} label={chipLabel} />
          ) : (
            <RichEditor
              labelId={labelId}
              describedBy={describedBy}
              startFrom={startFrom}
              chipLabel={chipLabel}
              value={value}
              placeholder={placeholder}
              readOnly={readOnly}
              onChange={onChange}
              register={register}
            />
          )}
        </>
      )}
      {said && (
        <p role="status" className="text-xs text-destructive">
          {said}
        </p>
      )}
      {note && <div className="text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}

function RichEditor({
  labelId,
  describedBy,
  startFrom,
  chipLabel,
  value,
  placeholder,
  readOnly,
  onChange,
  register,
  canvas,
}: {
  labelId: string;
  describedBy?: string;
  startFrom?: string;
  chipLabel?: ChipLabel;
  value: string;
  placeholder: string;
  readOnly: boolean;
  onChange: (value: string) => void;
  register: (target: InsertTarget, focused: boolean) => void;
  canvas?: CanvasOptions & {
    /** What's said under the text of formatting it couldn't keep. */
    notice?: ReactNode;
    /** A developer's way to the text's HTML, the bar's last control. */
    onHtml?: () => void;
  };
}) {
  const [linking, setLinking] = useState(false);
  const report = useRef(onChange);
  report.current = onChange;
  const hint = useRef(placeholder);
  hint.current = placeholder;
  const inheritedText = useRef(startFrom);
  inheritedText.current = startFrom;
  const editorRef = useRef<Editor | null>(null);
  /** An edit that goes to the designer with the block's own change (`alignBlock`), not alone. */
  const quiet = useRef(false);
  /** The inherited text waiting to go in, after a focus. */
  const pending = useRef<string>(undefined);
  /** Puts the inherited text in (not an edit: nothing is saved until it changes). */
  const fillInherited = (target: Editor, atEnd: boolean) => {
    const from = pending.current;
    pending.current = undefined;
    if (!from || target.isDestroyed || !target.isEmpty) return;
    // Not an edit, so Undo never goes back past it to an empty field.
    target
      .chain()
      .setMeta("addToHistory", false)
      .setContent(toEditorHtml(from), { emitUpdate: false })
      .run();
    if (atEnd) target.commands.focus("end");
    else target.commands.selectAll();
  };
  const focusedOnce = useRef(false);
  // A value that started without a block is written back that way while it stays one paragraph.
  const [inline] = useState(() => !startsWithBlock(value));
  // After the browser has told the editor of the selection's last move (`selectionchange`
  // comes after the key that made it), so the form links what's selected now.
  const openLink = useRef(() => setTimeout(() => setLinking(true), 0));

  const editor = useEditor(
    {
      extensions: [
        ...richTextExtensions(() => hint.current, chipLabel),
        Extension.create({
          name: "liveryShortcuts",
          addKeyboardShortcuts: () => ({
            // Everything, as the words from the first to the last (not the whole document as
            // one): what's typed over it keeps the marks the first words have, as Ctrl+B gave.
            "Mod-a": ({ editor: current }) => {
              const { doc } = current.state;
              const from = TextSelection.atStart(doc).from;
              const to = TextSelection.atEnd(doc).to;
              current.view.dispatch(
                current.state.tr.setSelection(TextSelection.create(doc, from, to)),
              );
              return true;
            },
            "Mod-k": () => {
              openLink.current();
              return true;
            },
          }),
        }),
      ],
      // What the editor can show of it, in the form it writes (docs/adr/0098).
      content: toEditorHtml(readText(value).kept),
      editable: !readOnly,
      // Opened by a click on its text: the cursor goes where the click was (below); otherwise
      // to the end.
      autofocus: canvas?.autofocus === true ? "end" : canvas?.autofocus === "all" ? "all" : false,
      // On the canvas, made once the text is on the page, its look (`canvas.loading`) shown
      // until then. Made as it renders, the editor is thrown away if the page isn't shown within
      // a millisecond (React holds a loaded Suspense back a while): the page then showed it
      // destroyed, the text gone for a frame and what's under it moved up under the pointer, and
      // made another.
      immediatelyRender: !canvas,
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": "true",
          "aria-labelledby": labelId,
          ...(describedBy && { "aria-describedby": describedBy }),
          ...(readOnly && { "aria-readonly": "true" }),
          class: canvas
            ? "email-html canvas-text min-h-6 cursor-text outline-none"
            : "email-html min-h-28 rounded-md border bg-white px-3 py-2 text-sm text-[#111827] outline-none focus-visible:ring-3 focus-visible:ring-ring/70",
        },
        transformPastedHTML: cleanPastedHtml,
        handleDOMEvents: {
          keydown: (_view, event) => {
            // Moving the cursor edits the inherited text; typing replaces it.
            const moving = /^(Arrow|Home|End|Page)/.test(event.key);
            if (pending.current && editorRef.current) fillInherited(editorRef.current, moving);
            return false;
          },
        },
      },
      onUpdate: ({ editor: changed }) => {
        if (!quiet.current) report.current(storedText(changed.getHTML(), inline));
      },
      onFocus: ({ editor: focused }) => {
        focusedOnce.current = true;
        register(chipTarget(focused), true);
        const from = inheritedText.current;
        if (from && focused.isEmpty) {
          // After the focus (and the click that focused it) has settled, the inherited text goes
          // in, all selected; a key pressed before then puts it in first, the cursor at its end.
          pending.current = from;
          setTimeout(() => fillInherited(focused, false), 0);
        }
      },
      // Made once: a re-render (an autosave's) mustn't hand the editor its options again, which
      // writes its selection back over one the browser hasn't reported yet. What changes is read
      // through refs, and `readOnly` below.
    },
    [],
  );

  editorRef.current = editor;

  function chipTarget(target: Editor): InsertTarget {
    return {
      connected: () => !target.isDestroyed && target.view.dom.isConnected,
      readOnly: () => !target.isEditable,
      insert(token) {
        const chip = { type: "variable", attrs: { source: token } };
        // Never used yet: the variable goes at the end.
        if (!focusedOnce.current) {
          target.view.dispatch(target.state.tr.setSelection(TextSelection.atEnd(target.state.doc)));
        }
        // Focused now, with the caret where the chip goes: a focus left for the next frame lets
        // the picker's closing hand the focus back first, with the browser's caret at the start,
        // where a key pressed straight after would land.
        target.view.focus();
        // At the end of a line, right after a word, it's a word of its own.
        const { $from, empty } = target.state.selection;
        const atEnd = empty && $from.parentOffset === $from.parent.content.size;
        const before = $from.parent.textBetween(0, $from.parentOffset, undefined, " ");
        const spaced = atEnd && before !== "" && !/\s$/.test(before);
        target
          .chain()
          .insertContent(spaced ? [{ type: "text", text: " " }, chip] : chip)
          .run();
      },
    };
  }

  // The picker inserts here until another field is used.
  useEffect(() => {
    if (editor) register(chipTarget(editor), false);
  }, [editor]);

  // Opened by a click on its text: the cursor goes where the click was, before the next click of
  // a double or triple click lands (which then selects the word, or the paragraph).
  const point =
    typeof canvas?.autofocus === "object" && !("link" in canvas.autofocus)
      ? canvas.autofocus
      : undefined;
  useLayoutEffect(() => {
    if (!editor || !point) return undefined;
    let frame = 0;
    const place = () => {
      if (editor.isDestroyed) return;
      // Its view goes into the page as it mounts: until then there's nothing to put a cursor in.
      if (!editor.view.dom.isConnected) {
        frame = requestAnimationFrame(place);
        return;
      }
      // A click that has landed in the text since chose its own place (a double or triple click).
      if (editor.isFocused) return;
      // The person has gone on to another control since the click (the palette, by Tab): the
      // focus is theirs, and the next key is for what they went to, not for this text.
      const active = document.activeElement;
      const own = editor.view.dom.closest("li[data-element]");
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        !own?.contains(active) &&
        active.matches("button, input, select, textarea, a[href], [contenteditable='true']")
      ) {
        return;
      }
      // Read now: clicks that landed while it loaded (a double or triple click) are in it.
      const pos = caretAt(editor.view, point.x, point.y);
      editor.view.focus();
      if (pos === undefined) return;
      const { doc } = editor.state;
      let range = { from: pos, to: pos };
      if ((point.detail ?? 1) >= 3)
        range = { from: doc.resolve(pos).start(), to: doc.resolve(pos).end() };
      else if (point.detail === 2) range = wordAt(doc, pos);
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(doc, range.from, range.to)),
      );
    };
    // After the click that opened it has settled, as the editor's own autofocus does.
    const timer = setTimeout(place, 0);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [editor]);

  // Opened at one of its links ("Ready to send?"): that link's words selected, its form open.
  const opening =
    typeof canvas?.autofocus === "object" && "link" in canvas.autofocus
      ? canvas.autofocus.link
      : undefined;
  useLayoutEffect(() => {
    if (!editor || !opening) return undefined;
    let frame = 0;
    const place = () => {
      if (editor.isDestroyed) return;
      if (!editor.view.dom.isConnected) {
        frame = requestAnimationFrame(place);
        return;
      }
      const range = linkRange(editor, opening.url, opening.text);
      editor.view.focus();
      if (range) {
        editor.view.dispatch(
          editor.state.tr.setSelection(
            TextSelection.create(editor.state.doc, range.from, range.to),
          ),
        );
      }
      setLinking(true);
    };
    const timer = setTimeout(place, 0);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [editor]);

  useEffect(() => {
    // Without an update: nothing was edited.
    if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly, false);
  }, [editor, readOnly]);

  /**
   * The whole text aligned, where the block's alignment is the person's to set: the block's set
   * and its paragraphs' own alignments cleared, one change to undo; elsewhere, its paragraphs'.
   */
  const setBlock = canvas?.align?.set;
  const alignBlock = (side: Side) => {
    if (!editor) return;
    if (!setBlock) {
      if (side === canvas?.align?.value) editor.chain().focus().unsetTextAlign().run();
      else editor.chain().focus().setTextAlign(side).run();
      return;
    }
    quiet.current = true;
    try {
      editor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.doc.descendants((node, pos) => {
            if (node.attrs.textAlign) tr.setNodeAttribute(pos, "textAlign", null);
          });
          return true;
        })
        .run();
    } finally {
      quiet.current = false;
    }
    setBlock(side, storedText(editor.getHTML(), inline));
  };

  // Until its editor is made, the canvas's text stays where it was rather than going blank:
  // nothing under it moves up under the pointer, and the presses of a double or triple click
  // landing then go to the text, and are kept (`CanvasFocus`).
  if (!editor) return canvas?.loading ?? null;
  if (canvas) {
    return (
      <CanvasEditor
        editor={editor}
        readOnly={readOnly}
        linking={linking}
        onLinking={setLinking}
        register={register}
        style={canvas.style}
        details={
          canvas.details && {
            variables: canvas.details,
            onInsert: (variable) => {
              if (editor.isEditable) chipTarget(editor).insert(fieldToken(variable));
            },
          }
        }
        chipLabel={chipLabel}
        notice={canvas.notice}
        onHtml={canvas.onHtml}
        align={canvas.align && { value: canvas.align.value, set: alignBlock }}
        dock={canvas.dock}
      />
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Toolbar
        editor={editor}
        disabled={readOnly}
        linking={linking}
        onLink={() => setLinking((open) => !open)}
      />
      {linking && (
        <LinkForm
          editor={editor}
          register={register}
          onClose={() => {
            setLinking(false);
            editor.commands.focus();
          }}
        />
      )}
      <EditorContent editor={editor} />
    </div>
  );
}

/** The room kept between the formatting bar and the window's edges. */
const GAP = 8;
/** The room between the formatting bar and the block it's docked to. */
const LIFT = 6;
/** The room to spare the bar needs on a side before it moves there from another. */
const SPARE = 12;
/** Where the formatting bar is: above its block, below it, or over it under the sticky header. */
type BarSide = "above" | "below" | "over";

/**
 * A text edited in place on the canvas, in the email's own look, as a chat app's composer: the
 * formatting bar docked to the block's top edge, outside the text (so a click in the text never
 * moves it), and the text; nothing hangs under it but what's said of formatting it couldn't keep
 * (`notice`). The bar is below the block where there's no room above it (under the page's sticky
 * header, past the top of the phone's screen), just under the sticky header while the block is
 * taller than what shows of the canvas, and beside the block's own tools (`dock`) when both are
 * above it. It shows while the text (or the bar) has the focus, and comes before the
 * text in the Tab order, so Shift+Tab from the text reaches it.
 */
function CanvasEditor({
  editor,
  readOnly,
  linking,
  onLinking,
  register,
  style,
  details,
  chipLabel,
  notice,
  onHtml,
  align,
  dock,
}: {
  editor: Editor;
  readOnly: boolean;
  linking: boolean;
  onLinking: (open: boolean | ((was: boolean) => boolean)) => void;
  register: (target: InsertTarget, focused: boolean) => void;
  style: CSSProperties;
  details?: DetailTool;
  /** What a field's chip shows: its menu labels a date's styles with it. */
  chipLabel?: ChipLabel;
  notice?: ReactNode;
  onHtml?: () => void;
  align?: ToolbarAlign;
  dock?: CanvasDock;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const floating = useRef<HTMLDivElement>(null);
  /** Where the bar went: undefined until it's measured, then above the block or below it. */
  const [below, setBelow] = useState<boolean>();
  const docking = useRef(dock);
  docking.current = dock;
  // The bar shows while the focus is in the text or its tools (or its link form is open): once
  // the focus has gone elsewhere, it doesn't cover what's around the block.
  const [focused, setFocused] = useState(() => editor.isFocused);
  const shown = focused || linking;

  useLayoutEffect(() => {
    const box = wrapper.current;
    const bar = floating.current;
    if (!box || !bar) {
      setBelow(undefined);
      return undefined;
    }
    /** Whether the block's tools were last told the bar is above (they move to line up). */
    let above: boolean | undefined;
    /** Where the bar is: the side it stays on while it fits there. */
    let side: BarSide | undefined;
    let settle = 0;
    let watched: HTMLElement | null | undefined;
    // Its own size changes (it wraps), the block's (typing, the window) and its tools'.
    // Placed in the next frame: measuring changes the bar's size, which mustn't happen while
    // the observer is reporting it.
    let later = 0;
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(later);
      later = requestAnimationFrame(update);
    });
    const update = () => {
      if (editor.isDestroyed || !box.isConnected) return;
      const toolsNode = docking.current?.tools();
      if (toolsNode !== watched) {
        if (watched) resized.unobserve(watched);
        if (toolsNode) resized.observe(toolsNode);
        watched = toolsNode;
      }
      // The block's frame: the border drawn around the text, 1px outside the editor.
      const frame = box.getBoundingClientRect();
      const edge = { left: frame.left - 1, top: frame.top - 1, bottom: frame.bottom + 1 };
      // Inside what shows of the canvas: the window, and the phone's screen on Mobile (which
      // clips what's past its edges, so a button there would be under the phone's frame).
      const clip = clippedBy(box);
      const minLeft = Math.max(0, clip?.left ?? 0) + GAP;
      const maxRight = Math.min(window.innerWidth, clip?.right ?? Infinity) - GAP;
      const natural = (() => {
        bar.style.maxWidth = "none";
        return bar.offsetWidth;
      })();
      /**
       * At the block's left edge, or further left as far as it needs to fit on one line before
       * `right`; where it can't, it wraps under the block's left edge.
       */
      const fit = (right: number) => {
        const left = Math.max(
          minLeft,
          right - minLeft >= natural ? Math.min(edge.left, right - natural) : edge.left,
        );
        const maxWidth = Math.max(0, Math.round(right - left));
        bar.style.maxWidth = `${String(maxWidth)}px`;
        return { left, height: bar.offsetHeight };
      };
      // Above, beside the block's own tools (up to them, not over them), unless that's under
      // the page's sticky header, off the top of the window or past the top of the phone's
      // screen.
      const tools = toolsNode?.getBoundingClientRect();
      const beside = fit(tools ? Math.min(maxRight, tools.left - LIFT) : maxRight);
      const ceiling = Math.max(stickyTop(box), 0);
      const floor = window.innerHeight;
      // What shows of the canvas, top to bottom: under the sticky header, inside the phone's
      // screen.
      const shownTop = Math.max(ceiling, clip?.top ?? 0);
      const shownBottom = Math.min(floor, clip?.bottom ?? Infinity);
      // A side it isn't on needs a little room to spare, so at the edge of fitting (scrolling
      // slowly, the tools lining up with it) it doesn't jump there and back.
      const spare = (to: BarSide) => (side === undefined || side === to ? 0 : SPARE);
      const fitsAbove = (top: number) => edge.top - LIFT - beside.height >= top + spare("above");
      const fitsBelow = (bottom: number) =>
        edge.bottom + LIFT + under().height <= bottom - spare("below");
      let measuredUnder: { left: number; height: number } | undefined;
      const under = () => (measuredUnder ??= fit(maxRight));
      // Above where it fits. Else below. Where neither side shows inside the phone's screen (a
      // block that fills it), outside the screen, where the window shows it: below first, so it
      // covers nothing. A block taller than what shows has neither side on screen: the bar then
      // stays just under the sticky header, over the block, for as long as any of it shows.
      const next: BarSide = fitsAbove(shownTop)
        ? "above"
        : fitsBelow(shownBottom) || fitsBelow(floor)
          ? "below"
          : fitsAbove(ceiling)
            ? "above"
            : "over";
      side = next;
      const isBelow = next === "below";
      const placed =
        next === "above" ? fit(tools ? Math.min(maxRight, tools.left - LIFT) : maxRight) : under();
      const top =
        next === "above"
          ? edge.top - LIFT - placed.height
          : next === "below"
            ? Math.max(edge.bottom, shownTop) + LIFT
            : shownTop + LIFT;
      // Scrolled wholly out of sight, the block takes its bar with it: nothing floats over the
      // page's header or the blocks that show instead.
      const inSight = edge.bottom > shownTop && edge.top < Math.min(floor, shownBottom);
      bar.style.visibility = inSight ? "" : "hidden";
      bar.dataset.side = next;
      // Fixed to the window, so the phone's screen doesn't cut it off: where an element around it
      // moves what's fixed (a transform), it's put back by as much.
      bar.style.left = `${String(Math.round(placed.left))}px`;
      bar.style.top = `${String(Math.round(top))}px`;
      const landed = bar.getBoundingClientRect();
      if (
        Math.round(landed.left) !== Math.round(placed.left) ||
        Math.round(landed.top) !== Math.round(top)
      ) {
        bar.style.left = `${String(Math.round(2 * placed.left - landed.left))}px`;
        bar.style.top = `${String(Math.round(2 * top - landed.top))}px`;
      }
      if (toolsNode && above !== (next === "above")) {
        // The tools move to line up with it (or back): placed again once they have, and shown
        // then the first time.
        above = next === "above";
        docking.current?.onAbove(above);
        cancelAnimationFrame(settle);
        settle = requestAnimationFrame(update);
        return;
      }
      setBelow(isBelow);
    };
    update();
    resized.observe(bar);
    resized.observe(box);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(settle);
      cancelAnimationFrame(later);
      resized.disconnect();
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
      docking.current?.onAbove(false);
    };
  }, [editor, shown]);

  // The link form goes under the line of the words it links (above it where there's no room
  // below): beside the text being edited, never over it. Fixed to the window, as the bar is.
  const linkForm = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const form = linkForm.current;
    if (!linking || !shown || !form) return undefined;
    const { from, to } = editor.state.selection;
    const update = () => {
      if (editor.isDestroyed) return;
      const size = editor.state.doc.content.size;
      const start = editor.view.coordsAtPos(Math.min(from, size));
      const end = editor.view.coordsAtPos(Math.min(to, size), -1);
      const line = {
        top: Math.min(start.top, end.top),
        bottom: Math.max(start.bottom, end.bottom),
      };
      const [width, height] = [form.offsetWidth, form.offsetHeight];
      const left = Math.max(GAP, Math.min(start.left, window.innerWidth - width - GAP));
      const under = line.bottom + LIFT;
      const top =
        under + height <= window.innerHeight - GAP
          ? under
          : Math.max(GAP, line.top - LIFT - height);
      form.style.left = `${String(Math.round(left))}px`;
      form.style.top = `${String(Math.round(top))}px`;
      // Where an element around it moves what's fixed (a transform), it's put back by as much.
      const landed = form.getBoundingClientRect();
      if (
        Math.round(landed.left) !== Math.round(left) ||
        Math.round(landed.top) !== Math.round(top)
      ) {
        form.style.left = `${String(Math.round(2 * left - landed.left))}px`;
        form.style.top = `${String(Math.round(2 * top - landed.top))}px`;
      }
      form.style.visibility = "";
    };
    update();
    // Its own size changes (a problem said under the field): placed again in the next frame.
    let later = 0;
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(later);
      later = requestAnimationFrame(update);
    });
    resized.observe(form);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(later);
      resized.disconnect();
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [editor, linking, shown]);

  const closeLink = () => {
    onLinking(false);
    editor.commands.focus();
  };

  // A click on a field's chip: its menu, to put another field in its place or remove it.
  const [clicked, setClicked] = useState<{
    pos: number;
    chip: HTMLElement;
    path: string;
    source: string;
  }>();
  const fields = useRef(details);
  fields.current = details;
  useEffect(() => {
    const dom = editor.view.dom;
    const onClick = (event: Event) => {
      const { pos, chip } = (event as CustomEvent<ChipClick>).detail;
      const node = editor.state.doc.nodeAt(pos);
      const path = chipPath(node);
      if (!fields.current || !editor.isEditable || !path || !(chip instanceof HTMLElement)) return;
      setClicked({ pos, chip, path, source: node!.attrs.source as string });
    };
    dom.addEventListener(CHIP_CLICK, onClick);
    return () => dom.removeEventListener(CHIP_CLICK, onClick);
  }, [editor]);
  // Typing, or moving the cursor, goes on in the text: the menu goes.
  useEffect(() => {
    if (!clicked) return undefined;
    const from = editor.state.selection;
    const onChange = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged || !transaction.selection.eq(from)) setClicked(undefined);
    };
    editor.on("transaction", onChange);
    return () => {
      editor.off("transaction", onChange);
    };
  }, [editor, clicked]);
  /** The clicked chip, replaced by `source` (or, with none, removed), if it's still there. */
  const changeChip = (source?: string) => {
    if (!clicked) return;
    const node = editor.state.doc.nodeAt(clicked.pos);
    if (!node || node.type.name !== "variable" || node.attrs.source !== clicked.source) return;
    const { doc } = editor.state;
    let start = clicked.pos;
    let end = clicked.pos + node.nodeSize;
    // Removed from between two words, one space stays between them, not two: the one before it
    // goes, so the cursor is at the end of the word before, as Ctrl+Backspace leaves it. First in
    // its line, the one after it goes.
    if (!source) {
      const $start = doc.resolve(start);
      const before = $start.parentOffset > 0 ? doc.textBetween(start - 1, start) : "";
      const after = end < $start.end() ? doc.textBetween(end, end + 1) : "";
      if (/^\s$/.test(after) && /^\s$/.test(before)) start -= 1;
      else if (/^\s$/.test(after) && $start.parentOffset === 0) end += 1;
    }
    const tr = source
      ? editor.state.tr.replaceWith(start, end, node.type.create({ source }))
      : editor.state.tr.delete(start, end);
    const caret = tr.mapping.map(end);
    editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, caret)));
    // The menu had the focus: the text takes it back, its cursor where the chip was.
    editor.view.focus();
  };
  return (
    <div
      ref={wrapper}
      className="relative flex min-w-0 flex-col"
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      {shown && (
        <div
          ref={floating}
          data-testid="format-bar"
          data-below={below || undefined}
          className={cn(
            // Under the page's sticky header (z-30), over everything on the canvas.
            "fixed z-[25] w-max rounded-lg shadow-md",
            // Measured first, then shown where it goes.
            below === undefined && "invisible",
          )}
        >
          <Toolbar
            editor={editor}
            disabled={readOnly}
            linking={linking}
            onLink={() => onLinking((open) => !open)}
            details={details}
            onHtml={onHtml}
            align={align}
          />
          {linking && (
            // Under the line of the words it links: placed, then shown.
            <div
              ref={linkForm}
              style={{ visibility: "hidden" }}
              className="fixed w-72 max-w-[calc(100vw-1rem)] rounded-md bg-background shadow-lg"
            >
              <LinkForm editor={editor} register={register} onClose={closeLink} />
            </div>
          )}
        </div>
      )}
      <div style={style}>
        <EditorContent editor={editor} />
      </div>
      {clicked && details && (
        <ChipFieldMenu
          key={clicked.pos}
          chip={clicked.chip}
          current={clicked.path}
          source={clicked.source}
          variables={details.variables}
          exampleOf={(source) => {
            const text = chipLabel?.(source);
            const at = text?.indexOf(CHIP_SAMPLE) ?? -1;
            return text && at !== -1 ? text.slice(at + CHIP_SAMPLE.length) : undefined;
          }}
          onReplace={(variable) => {
            const output = fieldOutput(clicked.source);
            if (output)
              changeChip(outputSource(withField(output, variable, isDateField(variable))));
          }}
          onRestyle={changeChip}
          onRemove={() => changeChip()}
          onClose={() => {
            setClicked(undefined);
            if (!editor.isDestroyed) editor.commands.focus();
          }}
        />
      )}
      {notice && (
        // Under the block, at its left, hung from its outline: nothing covers the text, and the
        // block is no taller for it, so nothing under it moves when it's selected.
        <div className="absolute top-full left-0 z-[7] w-max max-w-full rounded-b-md border-2 border-t-0 border-select bg-background px-1 py-0.5 shadow-sm">
          {notice}
        </div>
      )}
    </div>
  );
}

/** The box of the nearest element around `node` that clips what overflows it, if any. */
function clippedBy(node: HTMLElement): DOMRect | undefined {
  for (let at = node.parentElement; at && at !== document.body; at = at.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(at);
    if (overflowX !== "visible" || overflowY !== "visible") return at.getBoundingClientRect();
  }
  return undefined;
}

/** Where the page's sticky header ends (`--designer-top`), in px from the top of the window. */
function stickyTop(node: HTMLElement): number {
  const raw = getComputedStyle(node).getPropertyValue("--designer-top").trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 0;
  if (raw.endsWith("rem")) {
    return value * Number.parseFloat(getComputedStyle(document.documentElement).fontSize || "16");
  }
  return value;
}

/** The block's alignment, as the bar has it: shown, and set for the whole text (`set`). */
interface ToolbarAlign {
  value: Side;
  set: (side: Side) => void;
}

/** "Insert a detail" in the formatting bar: what it offers, and how a chosen one goes in. */
interface DetailTool {
  variables: readonly string[];
  onInsert: (variable: string) => void;
}

/** One toolbar button: what it does, named, and pressed while it applies to the selection. */
interface Tool {
  label: string;
  shortcut?: string;
  mark: ReactNode;
  pressed?: boolean;
  run: () => void;
}

/** One choice in a toolbar menu (a text style, an alignment): checked while it applies. */
interface Choice {
  label: string;
  /** What the menu's button says it's set to, when not `label` ("Centre" for "Align centre"). */
  shown?: string;
  mark: ReactNode;
  checked: boolean;
  run: () => void;
}

/** What one of the toolbar's controls takes to be a stop in its arrow-key order. */
interface ControlProps {
  ref: (node: HTMLElement | null) => void;
  tabIndex: number;
  onFocus: () => void;
}

/**
 * The paragraphs and headings the selection is in: the first one's own alignment (none where it
 * follows the block's), and whether they're all the text's (`all`: Ctrl+A, or a selection from
 * its first word to its last, or the caret in a text of one paragraph).
 */
function chosenBlocks(state: EditorState): { own: Side | undefined; all: boolean } {
  const { from, to } = state.selection;
  let own: Side | undefined;
  let first = true;
  let total = 0;
  let chosen = 0;
  state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    total++;
    if (pos + node.nodeSize > from && pos <= to) {
      chosen++;
      if (first) {
        first = false;
        const side = node.attrs.textAlign as string | null | undefined;
        own = side === "left" || side === "center" || side === "right" ? side : undefined;
      }
    }
    return false;
  });
  return { own, all: chosen === total };
}

/** A toolbar button's look: a muted line icon, darker on hover, tinted while pressed. */
const TOOL =
  // Under a finger it's pressed from 44px of height; no wider, so no button takes its neighbour's presses.
  "relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 inline-flex size-7 shrink-0 max-sm:w-[26px] cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70 disabled:pointer-events-none disabled:opacity-40";
const PRESSED = "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary";

/**
 * The formatting toolbar (`role=toolbar`), always all there: text style, Bold, Italic,
 * Underline, Strikethrough, Link, Insert a detail (`details`), the lists, alignment, colour, Clear
 * formatting and, for a developer (`onHtml`), the text's HTML. Each applies
 * to the selection, or with nothing selected to what's typed next (a mark) or the paragraph (the
 * rest). One Tab stop, the arrow keys between its controls, Home and End to its ends; text style
 * and alignment are menus. Each button keeps the editor's selection (no focus on mouse down).
 */
function Toolbar({
  editor,
  disabled,
  linking,
  onLink,
  details,
  onHtml,
  align: block,
}: {
  editor: Editor;
  disabled: boolean;
  linking: boolean;
  onLink: () => void;
  details?: DetailTool;
  onHtml?: () => void;
  /** The block's own alignment, where it has one (a text on the canvas). */
  align?: ToolbarAlign;
}) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      h1: current.isActive("heading", { level: 1 }),
      h2: current.isActive("heading", { level: 2 }),
      h3: current.isActive("heading", { level: 3 }),
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      underline: current.isActive("underline"),
      strike: current.isActive("strike"),
      link: current.isActive("link"),
      bullets: current.isActive("bulletList"),
      numbers: current.isActive("orderedList"),
      /** The first chosen paragraph's own alignment, if it has one. */
      textAlign: chosenBlocks(current.state).own,
      color: (current.getAttributes("textStyle").color as string | undefined) ?? "",
      /** The words' own size ("28px"), "" where they have the block's. */
      size: (current.getAttributes("textStyle").fontSize as string | undefined) ?? "",
      /** The size in effect at the caret or the selection's start, in pixels: as it's drawn. */
      shownSize: sizeInEffect(current),
    }),
  });
  const [focusAt, setFocusAt] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);
  const chain = () => editor.chain().focus();
  // What was selected as the colour menu opened: its controls take the focus, and the browser
  // can move the text's selection meanwhile, so the colour goes on the words it was chosen for.
  const colouring = useRef<{ from: number; to: number }>(undefined);
  const colourAt = (focus: boolean) => {
    const range = colouring.current;
    const start = focus ? editor.chain().focus() : editor.chain();
    return range && range.to <= editor.state.doc.content.size
      ? start.setTextSelection(range)
      : start;
  };
  // The same for the size menu, whose number field takes the focus as Custom… opens it.
  const sizing = useRef<{ from: number; to: number }>(undefined);
  const sizeAt = () => {
    const range = sizing.current;
    const start = editor.chain().focus();
    return range && range.to <= editor.state.doc.content.size
      ? start.setTextSelection(range)
      : start;
  };

  const level = state.h1 ? 1 : state.h2 ? 2 : state.h3 ? 3 : undefined;
  const styles: Choice[] = [
    {
      label: "Paragraph",
      mark: <ParagraphIcon />,
      checked: level === undefined,
      run: () => chain().setParagraph().run(),
    },
    ...([1, 2, 3] as const).map((at) => ({
      label: `Heading ${String(at)}`,
      mark: <HeadingIcon level={at} />,
      checked: level === at,
      run: () => chain().setHeading({ level: at }).run(),
    })),
  ];
  // What's in effect: the paragraph's own alignment, else the block's.
  const blockSide = block?.value ?? "left";
  const align = state.textAlign ?? blockSide;
  // British words for the sides: the value stays CSS's "center".
  const sideWords = { left: "Left", center: "Centre", right: "Right" } as const;
  const alignments: Choice[] = (["left", "center", "right"] as const).map((side) => ({
    label: `Align ${sideWords[side].toLowerCase()}`,
    shown: sideWords[side],
    mark: <AlignIcon align={side} />,
    checked: align === side,
    run: () => {
      // The whole text: the block's alignment, its paragraphs' own cleared.
      if (block && chosenBlocks(editor.state).all) block.set(side);
      // Its chosen paragraphs: their own, unless that's the block's.
      else if (side === blockSide) chain().unsetTextAlign().run();
      else chain().setTextAlign(side).run();
    },
  }));
  const marks: Tool[] = [
    {
      label: "Bold",
      shortcut: "Ctrl+B",
      mark: <BoldIcon />,
      pressed: state.bold,
      run: () => chain().toggleBold().run(),
    },
    {
      label: "Italic",
      shortcut: "Ctrl+I",
      mark: <ItalicIcon />,
      pressed: state.italic,
      run: () => chain().toggleItalic().run(),
    },
    {
      label: "Underline",
      shortcut: "Ctrl+U",
      mark: <UnderlineIcon />,
      pressed: state.underline,
      run: () => chain().toggleUnderline().run(),
    },
    {
      label: "Strikethrough",
      shortcut: "Ctrl+Shift+S",
      mark: <StrikethroughIcon />,
      pressed: state.strike,
      run: () => chain().toggleStrike().run(),
    },
  ];
  const link: Tool = {
    label: "Link",
    shortcut: "Ctrl+K",
    mark: <LinkIcon />,
    pressed: state.link || linking,
    run: onLink,
  };
  const lists: Tool[] = [
    {
      label: "Bulleted list",
      mark: <BulletListIcon />,
      pressed: state.bullets,
      run: () => chain().toggleBulletList().run(),
    },
    {
      label: "Numbered list",
      mark: <NumberedListIcon />,
      pressed: state.numbers,
      run: () => chain().toggleOrderedList().run(),
    },
  ];
  const clear: Tool = {
    label: "Clear formatting",
    mark: <ClearFormattingIcon />,
    run: () => chain().unsetAllMarks().clearNodes().unsetTextAlign().run(),
  };
  // Text style, 4 marks, Link, Insert a detail (with details), 2 lists, alignment, colour, No
  // colour (with one), size, Clear, HTML (for a developer).
  const count =
    1 +
    marks.length +
    1 +
    (details ? 1 : 0) +
    lists.length +
    1 +
    1 +
    (state.color ? 1 : 0) +
    1 +
    1 +
    (onHtml ? 1 : 0);

  function onKeyDown(event: KeyboardEvent) {
    // The arrow keys in an open menu (or the colours) move along it, not the toolbar.
    if ((event.target as HTMLElement).closest('[role="menu"], [popover]')) return;
    const keys: Record<string, number> = {
      ArrowRight: focusAt + 1,
      ArrowLeft: focusAt - 1,
      Home: 0,
      End: count - 1,
    };
    const next = keys[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const wrapped = (next + count) % count;
    setFocusAt(wrapped);
    refs.current[wrapped]?.focus();
  }

  let index = 0;
  const control = (): ControlProps => {
    const at = index++;
    return {
      ref: (node) => {
        refs.current[at] = node;
      },
      tabIndex: at === focusAt ? 0 : -1,
      onFocus: () => setFocusAt(at),
    };
  };
  const button = (tool: Tool) => (
    <button
      key={tool.label}
      type="button"
      {...control()}
      aria-label={tool.label}
      aria-pressed={tool.pressed ?? undefined}
      aria-keyshortcuts={tool.shortcut?.replace("Ctrl", "Control")}
      title={tool.shortcut ? `${tool.label} (${tool.shortcut})` : tool.label}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={tool.run}
      className={cn(TOOL, tool.pressed && PRESSED)}
    >
      {tool.mark}
    </button>
  );
  const colour = state.color && /^#[0-9a-f]{6}$/i.test(state.color) ? state.color : "#111827";
  return (
    <div
      role="toolbar"
      aria-label="Text formatting"
      onKeyDown={onKeyDown}
      className="rounded-lg border bg-background p-1"
    >
      {/* Each group has its divider on its left, cut off where the group starts a row (in a
          narrow block, where the bar wraps); the focus rings keep their room. Cut off at the
          sides only: above and below, a button is pressed from past the bar's edge under a
          finger (TOOL). */}
      <div className="-m-[3px] overflow-x-clip p-[3px]">
        {/* Under a finger the rows sit apart enough that one row's taps never reach the next. */}
        <div className="-ml-[6px] flex flex-wrap items-center gap-y-1 pointer-coarse:gap-y-4">
          <div role="presentation" className={GROUP}>
            <ToolMenu
              label="Text style"
              choices={styles}
              mark={styles.find((choice) => choice.checked)?.mark ?? <ParagraphIcon />}
              disabled={disabled}
              control={control()}
            />
          </div>
          <div role="presentation" className={GROUP}>
            {marks.map(button)}
          </div>
          <div role="presentation" className={GROUP}>
            {button(link)}
            {details && (
              <VariablePicker
                variables={details.variables}
                onInsert={details.onInsert}
                disabled={disabled}
                control={control()}
                className={TOOL}
              />
            )}
          </div>
          <div role="presentation" className={GROUP}>
            {lists.map(button)}
          </div>
          <div role="presentation" className={GROUP}>
            <ToolMenu
              label="Alignment"
              choices={alignments}
              mark={<AlignIcon align={align} />}
              disabled={disabled}
              control={control()}
            />
            <ColourMenu
              colour={colour}
              own={state.color}
              disabled={disabled}
              control={control()}
              onOpen={() => {
                const { from, to } = editor.state.selection;
                colouring.current = { from, to };
              }}
              onPick={(next) => colourAt(true).setColor(next).run()}
              onPicking={(next) => colourAt(false).setColor(next).run()}
            />
            {state.color && (
              <button
                type="button"
                {...control()}
                aria-label="Remove the selected text's colour"
                title="Remove the selected text's colour"
                disabled={disabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => chain().unsetColor().run()}
                className={cn(TOOL, "w-auto px-1.5 text-[0.6875rem]")}
              >
                No colour
              </button>
            )}
            <SizeMenu
              own={state.size}
              shown={state.shownSize}
              disabled={disabled}
              control={control()}
              onOpen={() => {
                const { from, to } = editor.state.selection;
                sizing.current = { from, to };
              }}
              onPick={(size) =>
                size === undefined
                  ? sizeAt().unsetFontSize().run()
                  : sizeAt()
                      .setFontSize(`${String(size)}px`)
                      .run()
              }
            />
            {/* With the look it clears, so on a narrow block it never wraps onto a row alone. */}
            {button(clear)}
          </div>
          {onHtml && (
            <div role="presentation" className={GROUP}>
              <button
                type="button"
                {...control()}
                aria-pressed={false}
                title="Edit the HTML"
                disabled={disabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onHtml}
                className={cn(TOOL, "w-auto px-1.5 font-mono text-[0.6875rem]")}
              >
                HTML
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** A group of the toolbar's controls, a thin divider on its left. */
const GROUP =
  "relative flex shrink-0 items-center pl-[6px] before:absolute before:top-1/2 before:left-[2px] before:h-5 before:w-px before:-translate-y-1/2 before:bg-border";

/**
 * A toolbar control that opens a menu of choices (text style, alignment), showing the one that
 * applies. Enter, Space or the up and down arrows open it at the checked choice; the arrows move
 * along it, Enter picks one and Escape closes it, the focus back on the control.
 */
function ToolMenu({
  label,
  choices,
  mark,
  disabled,
  control,
}: {
  label: string;
  choices: Choice[];
  mark: ReactNode;
  disabled: boolean;
  control: ControlProps;
}) {
  const { open, close, triggerProps, panelProps } = usePopover({ clearOfText: true });
  const current = choices.find((choice) => choice.checked);
  const underButton = (button: HTMLElement) => {
    const panel = panelProps.ref.current;
    if (!panel || panel.matches(":popover-open")) return;
    const box = button.getBoundingClientRect();
    panel.style.left = `${String(Math.max(8, box.left))}px`;
    panel.style.top = `${String(box.bottom + 6)}px`;
  };
  useEffect(() => {
    if (!open) return;
    const panel = panelProps.ref.current;
    (
      panel?.querySelector<HTMLElement>('[aria-checked="true"]') ??
      panel?.querySelector<HTMLElement>('[role="menuitemradio"]')
    )?.focus();
  }, [open]);
  return (
    <>
      <button
        type="button"
        {...triggerProps}
        ref={(node) => {
          triggerProps.ref.current = node;
          control.ref(node);
        }}
        tabIndex={control.tabIndex}
        onFocus={control.onFocus}
        aria-haspopup="menu"
        aria-label={current ? `${label}: ${current.shown ?? current.label}` : label}
        title={label}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        // Under the button from the moment it shows (the popover places it again, once open).
        onClick={(event) => underButton(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          underButton(event.currentTarget);
          panelProps.ref.current?.showPopover();
        }}
        className={cn(TOOL, "w-auto gap-px pr-0 pl-1", open && "bg-muted text-foreground")}
      >
        {mark}
        <ChevronDownIcon className="size-2.5 opacity-70" />
      </button>
      <div
        {...panelProps}
        role="menu"
        aria-label={label}
        onKeyDown={onMenuKeys}
        className={cn(POPOVER_PANEL, "min-w-44")}
      >
        {choices.map((choice) => (
          <button
            key={choice.label}
            type="button"
            role="menuitemradio"
            aria-checked={choice.checked}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              close();
              choice.run();
            }}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none pointer-coarse:py-3 hover:bg-muted focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
          >
            <span className="text-muted-foreground">{choice.mark}</span>
            <span className="flex-1">{choice.label}</span>
            <CheckIcon className={cn("size-3.5 text-primary", !choice.checked && "invisible")} />
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * The colour of the selected text: the Brand's colours first (as a colour field in Properties
 * has them), then any other from the system's picker. A text's colour is its own, so a Brand
 * colour is put in as the colour it is now.
 */
function ColourMenu({
  colour,
  own,
  disabled,
  control,
  onOpen,
  onPick,
  onPicking,
}: {
  /** The menu opening, before its first control takes the focus. */
  onOpen: () => void;
  /** The colour the system's picker starts from: the selection's own, else a dark one. */
  colour: string;
  /** The selection's own colour, "" when it has none (it's the text's). */
  own: string;
  disabled: boolean;
  control: ControlProps;
  /** A colour chosen: applied, the cursor back in the text. */
  onPick: (colour: string) => void;
  /** A colour as the system's picker moves over it: applied, the picker still open. */
  onPicking: (colour: string) => void;
}) {
  const theme = useContext(DesignerViewContext)?.theme;
  const { open, close, triggerProps, panelProps } = usePopover({ clearOfText: true });
  const [code, setCode] = useState("");
  const [codeWrong, setCodeWrong] = useState(false);
  const themed = theme
    ? THEME_COLOURS.flatMap((name) => {
        const value = themeColourValue(name, theme);
        return value && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? [{ name, value }] : [];
      })
    : [];
  useEffect(() => {
    if (!open) return;
    onOpen();
    panelProps.ref.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [open]);
  return (
    <>
      <button
        type="button"
        {...triggerProps}
        ref={(node) => {
          triggerProps.ref.current = node;
          control.ref(node);
        }}
        tabIndex={control.tabIndex}
        onFocus={control.onFocus}
        aria-haspopup="dialog"
        aria-label="Colour of the selected text"
        title="Colour of the selected text"
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        className={cn(TOOL, open && "bg-muted text-foreground")}
      >
        <TextColourIcon colour={colour} />
      </button>
      <div
        {...panelProps}
        role="group"
        aria-label="Text colour"
        className={cn(POPOVER_PANEL, "w-60 min-w-0 flex-col gap-2.5 p-2.5 [&:popover-open]:flex")}
      >
        {themed.length > 0 && (
          <div role="group" aria-label="From your Brand" className="flex flex-col gap-1.5">
            <span aria-hidden className="text-[0.6875rem] font-medium text-muted-foreground">
              From your Brand
            </span>
            <div className="flex flex-wrap gap-1.5">
              {themed.map(({ name, value }) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={value.toLowerCase() === own.toLowerCase()}
                  title={value}
                  onClick={() => {
                    close();
                    onPick(value);
                  }}
                  className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md border bg-background pr-2.5 pl-1 text-xs outline-none pointer-coarse:h-11 hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/70 aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"
                >
                  <span
                    aria-hidden
                    className="size-5 rounded-full border border-foreground/15 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)]"
                    style={{ background: value }}
                  />
                  {THEME_COLOUR_NAMES[name]}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="flex w-fit cursor-pointer items-center gap-2 text-xs">
          <span
            className="relative size-7 shrink-0 overflow-hidden rounded-md border border-foreground/15 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)] focus-within:ring-3 focus-within:ring-ring/70"
            style={{ background: own || "transparent" }}
          >
            <input
              type="color"
              aria-label="Another colour"
              value={colour}
              onChange={(event) => onPicking(event.target.value)}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </span>
          Another colour
        </label>
        {/* Its code typed, as a block's own colour is in Properties: Enter applies it. */}
        <Input
          aria-label="Colour code"
          placeholder="#1a73e8"
          value={code}
          spellCheck={false}
          aria-invalid={codeWrong || undefined}
          className="h-8 font-mono text-xs"
          onChange={(event) => {
            setCode(event.target.value);
            setCodeWrong(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            const typed = code.trim();
            const hex = typed.startsWith("#") ? typed : `#${typed}`;
            if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) {
              setCodeWrong(true);
              return;
            }
            setCode("");
            close();
            onPick(hex.toLowerCase());
          }}
        />
        {codeWrong && (
          <p className="text-xs text-destructive">A colour code: # and 6 letters or digits</p>
        )}
      </div>
    </>
  );
}

/**
 * The size of the words at the caret (or the selection's start), in whole pixels, as they're
 * drawn: their own, a heading's or the block's. 0 while the editor isn't on the page.
 */
function sizeInEffect(editor: Editor): number {
  try {
    const { node } = editor.view.domAtPos(editor.state.selection.from);
    const element = node instanceof Element ? node : node.parentElement;
    if (!element) return 0;
    return Math.round(Number.parseFloat(getComputedStyle(element).fontSize) || 0);
  } catch {
    return 0;
  }
}

/**
 * The size of the selected words (docs/adr/0101), beside their colour: the block's size, a size
 * by name as a Text's own Text size has them, or one of their own in pixels (Custom…). Its
 * button shows the size in effect at the caret. With nothing selected it sizes what's typed next.
 */
const SIZE_TIP =
  "Sizes only the selected words. The line they're on grows to hold them, in every mail app. The whole text's size is Text size, in its settings.";

/**
 * The size button's name, in the words Text size uses: the words' own size by name, or the
 * block's, named when Text size has a name for it. Only a Custom… size is a number of pixels.
 */
function sizeWords(own: number | undefined, shown: number): string {
  if (own === undefined) {
    const block = shown ? sizeName(shown) : undefined;
    return block ? `Block's size (${block})` : "Block's size";
  }
  return sizeName(own) ?? `Custom, ${String(own)} pixels`;
}

/** The name Text size gives `pixels`, if it has one. */
function sizeName(pixels: number): string | undefined {
  return TEXT_SIZES.find(([, size]) => size === pixels)?.[0];
}

function SizeMenu({
  own,
  shown,
  disabled,
  control,
  onOpen,
  onPick,
}: {
  /** The words' own size ("28px"), "" where they have the block's. */
  own: string;
  /** The size in effect where the caret is, in pixels (0: not known yet). */
  shown: number;
  disabled: boolean;
  control: ControlProps;
  /** The menu opening, before its first control takes the focus. */
  onOpen: () => void;
  /** A size chosen in pixels, or undefined for the block's: applied, the cursor back in the text. */
  onPick: (size: number | undefined) => void;
}) {
  const { open, close, triggerProps, panelProps } = usePopover({ clearOfText: true });
  const ownSize = textSize(own);
  const named = TEXT_SIZES.find(([, pixels]) => pixels === ownSize);
  const [custom, setCustom] = useState(false);
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);
  const shownSize = ownSize ?? shown;
  useEffect(() => {
    if (!open) {
      setCustom(false);
      setWrong(false);
      return;
    }
    onOpen();
    const panel = panelProps.ref.current;
    (
      panel?.querySelector<HTMLElement>('[aria-checked="true"]') ??
      panel?.querySelector<HTMLElement>('[role="menuitemradio"]')
    )?.focus();
  }, [open]);
  const pick = (size: number | undefined) => {
    close();
    onPick(size);
  };
  const apply = () => {
    const size = Number(typed.trim());
    if (!Number.isInteger(size) || size < MIN_TEXT_SIZE || size > MAX_TEXT_SIZE) {
      setWrong(true);
      return;
    }
    pick(size);
  };
  const item =
    "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none pointer-coarse:py-3 hover:bg-muted focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]";
  return (
    <>
      <button
        type="button"
        {...triggerProps}
        ref={(node) => {
          triggerProps.ref.current = node;
          control.ref(node);
        }}
        tabIndex={control.tabIndex}
        onFocus={control.onFocus}
        aria-haspopup="menu"
        aria-label={`Size of the selected text: ${sizeWords(ownSize, shownSize)}`}
        title="Size of the selected text"
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        className={cn(
          TOOL,
          // On a phone, where every tool is narrower, the size alone.
          "w-auto gap-0.5 pr-0.5 pl-1.5 text-xs font-medium tabular-nums max-sm:px-0",
          ownSize !== undefined && "text-foreground",
          open && "bg-muted text-foreground",
        )}
      >
        <span aria-hidden className="min-w-[2ch] text-center">
          {shownSize || "–"}
        </span>
        <ChevronDownIcon className="size-2.5 opacity-70 max-sm:hidden" />
      </button>
      <div
        {...panelProps}
        role={custom ? "group" : "menu"}
        aria-label="Text size"
        onKeyDown={custom ? undefined : onMenuKeys}
        className={cn(POPOVER_PANEL, "min-w-52")}
      >
        {custom ? (
          <form
            className="flex flex-col gap-2 p-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              apply();
            }}
          >
            <label className="flex items-center gap-2 text-xs">
              <span className="inline-flex flex-1 items-center">
                Size of the selected text
                <InfoTip about="Size of the selected text" className="ml-1">
                  {SIZE_TIP}
                </InfoTip>
              </span>
              <span className="relative w-20">
                <Input
                  autoFocus
                  inputMode="numeric"
                  aria-label="Size in pixels"
                  placeholder={shownSize ? String(shownSize) : undefined}
                  value={typed}
                  aria-invalid={wrong || undefined}
                  className="h-8 pr-7 text-sm tabular-nums"
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setWrong(false);
                  }}
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[0.6875rem] text-muted-foreground"
                >
                  px
                </span>
              </span>
            </label>
            {wrong && (
              <p role="alert" className="text-xs text-destructive">
                A whole number from {MIN_TEXT_SIZE} to {MAX_TEXT_SIZE}
              </p>
            )}
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCustom(false)}
                className="cursor-pointer rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
              >
                Back
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-md bg-ink px-2.5 py-1 text-xs font-medium text-ink-foreground hover:bg-ink/90"
              >
                Apply
              </button>
            </div>
          </form>
        ) : (
          <>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={ownSize === undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(undefined)}
              className={item}
            >
              <span className="flex-1">Block's size</span>
              <CheckIcon
                className={cn("size-3.5 text-primary", ownSize !== undefined && "invisible")}
              />
            </button>
            <div role="separator" className="-mx-1 my-1 h-px bg-border" />
            {TEXT_SIZES.map(([label, pixels]) => (
              <button
                key={label}
                type="button"
                role="menuitemradio"
                aria-checked={ownSize === pixels}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(pixels)}
                className={item}
              >
                <span className="flex-1">{label}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{pixels} px</span>
                <CheckIcon
                  className={cn("size-3.5 text-primary", ownSize !== pixels && "invisible")}
                />
              </button>
            ))}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={ownSize !== undefined && named === undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setTyped(ownSize === undefined ? "" : String(ownSize));
                setCustom(true);
              }}
              className={item}
            >
              <span className="flex-1">Custom…</span>
              {ownSize !== undefined && named === undefined && (
                <span className="text-xs text-muted-foreground tabular-nums">{ownSize} px</span>
              )}
              <CheckIcon
                className={cn(
                  "size-3.5 text-primary",
                  (ownSize === undefined || named !== undefined) && "invisible",
                )}
              />
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** Adds, changes or removes the link at the selection. */
function LinkForm({
  editor,
  register,
  onClose,
}: {
  editor: Editor;
  register: (target: InsertTarget, focused: boolean) => void;
  onClose: () => void;
}) {
  const id = useId();
  const existing = (editor.getAttributes("link").href as string | undefined) ?? "";
  // What was selected when the form opened: the field takes the focus, and the selection with it.
  const [range] = useState(() => ({
    from: editor.state.selection.from,
    to: editor.state.selection.to,
  }));
  const [url, setUrl] = useState(existing);
  const [tried, setTried] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // What's typed with its https:// (`asLink`): the link as it's stored.
  const trimmed = asLink(url);
  const error = !tried
    ? undefined
    : trimmed === ""
      ? "Type where the link goes."
      : linkProblem(url) !== undefined || !LINK_URL.test(trimmed)
        ? linkProblem(url) === undefined && /\s/.test(trimmed) && !trimmed.startsWith("{{")
          ? "A link can't have spaces in it."
          : NOT_A_LINK
        : undefined;

  useEffect(() => input.current?.focus(), []);

  function apply() {
    setTried(true);
    if (linkProblem(url) !== undefined || !LINK_URL.test(trimmed)) return;
    editor.commands.setTextSelection(range);
    if (range.from === range.to && !editor.isActive("link")) {
      // Nothing selected: the link is its own URL.
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: trimmed,
          marks: [{ type: "link", attrs: { href: trimmed } }],
        })
        .run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href: trimmed }).run();
      // Typing goes on after the link, not over it.
      editor.commands.setTextSelection(editor.state.selection.to);
    }
    onClose();
  }

  return (
    <div
      role="group"
      aria-label="Link"
      className="flex flex-col gap-1.5 rounded-md border bg-muted/30 p-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <label htmlFor={id} className="text-xs font-medium">
        Link to
      </label>
      <Input
        ref={input}
        id={id}
        value={url}
        spellCheck={false}
        placeholder="https://"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-problem` : undefined}
        className="h-8 text-sm"
        onChange={(event) => setUrl(event.target.value)}
        onFocus={(event) => {
          const field = event.currentTarget;
          register(
            {
              connected: () => field.isConnected,
              readOnly: () => false,
              insert(token) {
                const start = field.selectionStart ?? field.value.length;
                const end = field.selectionEnd ?? field.value.length;
                setUrl(field.value.slice(0, start) + token + field.value.slice(end));
                requestAnimationFrame(() => {
                  field.focus();
                  field.setSelectionRange(start + token.length, start + token.length);
                });
              },
            },
            true,
          );
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            apply();
          }
        }}
      />
      {error && (
        <p id={`${id}-problem`} className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        <button type="button" onClick={apply} className={FORM_BUTTON}>
          {existing ? "Update link" : "Add link"}
        </button>
        {existing && (
          <button
            type="button"
            onClick={() => {
              editor.chain().focus().extendMarkRange("link").unsetLink().run();
              onClose();
            }}
            className={FORM_BUTTON}
          >
            Remove link
          </button>
        )}
        <button type="button" onClick={onClose} className={FORM_BUTTON}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const FORM_BUTTON =
  "rounded-sm border bg-background px-2 py-1 text-xs font-medium outline-none pointer-coarse:min-h-11 pointer-coarse:px-3 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70";

/** A one-line field's document: one paragraph of text and variable chips. */
const LineDoc = Node.create({ name: "doc", topNode: true, content: "paragraph" });
const LineParagraph = Node.create({
  name: "paragraph",
  content: "inline*",
  parseHTML: () => [{ tag: "p" }],
  renderHTML: () => ["p", 0],
});
const LineText = Node.create({ name: "text", group: "inline" });

/** A variable's Liquid in a line of text: `{{ firstName }}`. */
const LINE_OUTPUT = /\{\{[^{}]*\}\}/g;

/** One line of text with Liquid as the one-line editor's document: text, and a chip per variable. */
export function lineDoc(value: string): Record<string, unknown> {
  const content: Record<string, unknown>[] = [];
  let at = 0;
  for (const match of value.matchAll(LINE_OUTPUT)) {
    if (match.index > at) content.push({ type: "text", text: value.slice(at, match.index) });
    content.push({ type: "variable", attrs: { source: match[0] } });
    at = match.index + match[0].length;
  }
  if (at < value.length) content.push({ type: "text", text: value.slice(at) });
  return { type: "doc", content: [{ type: "paragraph", content }] };
}

/** How far beside a chip a click still counts as next to it, in px. */
const CHIP_SNAP = 3;

/** The one-line editor's text, its chips back to their Liquid exactly. */
function lineValue(editor: Editor): string {
  let text = "";
  editor.state.doc.descendants((node) => {
    if (node.type.name === "variable") text += node.attrs.source as string;
    else if (node.isText) text += node.text ?? "";
    return true;
  });
  // A space typed at the end of a line comes in as a no-break space: a subject means a space.
  return text.replaceAll("\u00a0", " ");
}

/** The picker's target in a one-line field: a chip at its cursor. */
function lineTarget(target: Editor): InsertTarget {
  return {
    connected: () => !target.isDestroyed && target.view.dom.isConnected,
    readOnly: () => !target.isEditable,
    insert(token) {
      target
        .chain()
        .focus()
        .insertContent({ type: "variable", attrs: { source: token } })
        .run();
    },
  };
}
/**
 * A one-line field (a subject, the preview text) with its variables as the same chips as the body
 * ("First name · Ada"), and "Show code" for its Liquid as typed. The stored value is the text
 * itself: nothing in it is HTML. With `startFrom`, a focus with nothing of its own puts the
 * inherited line in, all selected, as the body does.
 */
export function ChipLineField({
  id,
  labelId,
  describedBy,
  value,
  placeholder,
  readOnly,
  startFrom,
  chipLabel,
  onChange,
  register,
}: {
  id: string;
  labelId: string;
  describedBy?: string;
  value: string;
  placeholder: string;
  readOnly: boolean;
  startFrom?: string;
  chipLabel?: ChipLabel;
  onChange: (value: string) => void;
  register: (target: InsertTarget, focused: boolean) => void;
}) {
  const [code, setCode] = useState(false);
  const developer = useDeveloperDetails();
  const input = useRef<HTMLInputElement>(null);
  const report = useRef(onChange);
  report.current = onChange;
  const hint = useRef(placeholder);
  hint.current = placeholder;
  const inheritedText = useRef(startFrom);
  inheritedText.current = startFrom;
  const shown = useRef(value);
  /** Where the last press in the field was, so a click on the inherited text puts the cursor there. */
  const pressed = useRef<{ left: number; top: number; at: number }>(undefined);

  const editor = useEditor(
    {
      extensions: [
        LineDoc,
        LineParagraph,
        LineText,
        chipLabel ? variableNode(chipLabel) : Variable,
        ChipGuard,
        // Mod+Z, Mod+Shift+Z and Mod+Y, as in the body.
        UndoRedo,
        Placeholder.configure({ placeholder: () => hint.current }),
        Extension.create({
          name: "oneLine",
          // Home and End go to the line's ends: beside a chip the browser stopped short of them.
          addKeyboardShortcuts() {
            const line = this.editor;
            const to = (end: boolean, extend: boolean) => () => {
              const { state } = line;
              const at = end ? state.doc.content.size - 1 : 1;
              const anchor = extend ? state.selection.anchor : at;
              line.view.dispatch(
                state.tr.setSelection(TextSelection.create(state.doc, anchor, at)).scrollIntoView(),
              );
              return true;
            };
            return {
              Enter: () => true,
              "Shift-Enter": () => true,
              Home: to(false, false),
              End: to(true, false),
              "Shift-Home": to(false, true),
              "Shift-End": to(true, true),
            };
          },
        }),
      ],
      content: lineDoc(value),
      editable: !readOnly,
      editorProps: {
        attributes: {
          id,
          role: "textbox",
          "aria-multiline": "false",
          "aria-labelledby": labelId,
          ...(describedBy && { "aria-describedby": describedBy }),
          ...(readOnly && { "aria-readonly": "true" }),
          class:
            "line-field flex h-9 w-full min-w-0 items-center overflow-x-auto rounded-md border border-field bg-background px-3 text-sm whitespace-pre shadow-xs pointer-coarse:h-11 pointer-coarse:text-base transition-[border-color,box-shadow] outline-none hover:border-foreground/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/15 [&_p]:whitespace-nowrap",
        },
        transformPastedText: (text) => text.replace(/\s*\n\s*/g, " "),
        transformPastedHTML: (html) => html.replace(/<br\s*\/?>|<\/p>\s*<p[^>]*>/gi, " "),
        handleDOMEvents: {
          mousedown: (_view, event) => {
            pressed.current = { left: event.clientX, top: event.clientY, at: event.timeStamp };
            return false;
          },
        },
      },
      onUpdate: ({ editor: changed }) => {
        shown.current = lineValue(changed);
        report.current(shown.current);
      },
      onFocus: ({ editor: focused, event }) => {
        register(lineTarget(focused), true);
        const from = inheritedText.current;
        if (from && focused.isEmpty) {
          // A click lands where it was on the text the placeholder showed; Tab selects it all.
          const press = pressed.current;
          const clicked = press !== undefined && event.timeStamp - press.at < 1000;
          pressed.current = undefined;
          setTimeout(() => {
            if (focused.isDestroyed || !focused.isEmpty) return;
            // Not an edit, so Undo never goes back past it to an empty field.
            focused
              .chain()
              .setMeta("addToHistory", false)
              .setContent(lineDoc(from), { emitUpdate: false })
              .run();
            shown.current = from;
            report.current(from);
            const at = clicked ? focused.view.posAtCoords(press) : null;
            if (at) {
              focused.view.dispatch(
                focused.state.tr.setSelection(TextSelection.create(focused.state.doc, at.pos)),
              );
            } else focused.commands.selectAll();
          }, 0);
        }
      },
      onBlur: ({ editor: blurred }) => {
        const from = inheritedText.current;
        if (from !== undefined && lineValue(blurred) === from) {
          blurred.commands.clearContent(false);
          shown.current = "";
          report.current("");
        }
      },
    },
    [],
  );

  useEffect(() => {
    if (editor) register(lineTarget(editor), false);
  }, [editor]);
  useEffect(() => {
    if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly, false);
  }, [editor, readOnly]);
  // A value set from outside (a clear, an undo, the code view): the editor shows it.
  useEffect(() => {
    if (!editor || value === shown.current) return;
    shown.current = value;
    editor.commands.setContent(lineDoc(value), { emitUpdate: false });
  }, [editor, value]);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      {code ? (
        <Input
          ref={input}
          id={id}
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          spellCheck={false}
          className="font-mono text-xs"
          value={value}
          placeholder={placeholder}
          readOnly={readOnly}
          onChange={(event) => onChange(event.target.value)}
          onFocus={(event) => {
            const field = event.currentTarget;
            register(
              {
                connected: () => field.isConnected,
                readOnly: () => field.readOnly,
                insert(token) {
                  const start = field.selectionStart ?? field.value.length;
                  const end = field.selectionEnd ?? field.value.length;
                  onChange(field.value.slice(0, start) + token + field.value.slice(end));
                },
              },
              true,
            );
          }}
        />
      ) : (
        editor && <EditorContent editor={editor} />
      )}
      {(developer || code) && (
        <button
          type="button"
          aria-pressed={code}
          onClick={() => setCode((open) => !open)}
          className="h-4 w-fit text-[0.6875rem] leading-4 text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/70"
        >
          {code ? "Hide code" : "Show code"}
        </button>
      )}
    </div>
  );
}
