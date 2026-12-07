/**
 * Locked Elements (docs/adr/0067): Elements of a common Template its Account's Admins Locked
 * ("Workspaces can't change this"), such as the legal footer. A Workspace's write that changes,
 * moves or removes one, or anything it holds, or its text, is refused; and every publish or
 * preview of a copy, `common` or `own`, takes them from the Account's newest published revision,
 * with their text, so an own version keeps the Account's footer whatever its drafts say.
 */
import type { Draft, DraftTemplate } from "@livery/compile";
import {
  BodyDesign,
  canonicalJson,
  childLists,
  DEFAULT_LOCALE,
  elementOfSlot,
  elementSlotOf,
  walkElements,
  type CommonContent,
  type Element,
} from "@livery/contract";
import { and, eq, isNotNull } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { accounts, commonTemplates, templates } from "./db/schema.ts";

/** A common revision's Locked Elements, as a copy of it keeps them. */
export interface LockedElements {
  /** The Account's name, for the refusals: "locked by Elevated Living". */
  account: string;
  /**
   * The outermost Locked Elements in the revision's design, in design order, each with the list
   * it's in (`""` the top level, else `{parentId}/{column}`) and the IDs of the list's Elements
   * before and after it, to put it back in place.
   */
  blocks: LockedBlock[];
  /** Every Element ID in a Locked Element, the Locked ones included. */
  ids: ReadonlySet<string>;
  /**
   * Their Element Slots, each with its text in the revision by locale: en-US, and each other
   * language the Account wrote it in. No locale at all for a Slot without text.
   */
  texts: ReadonlyMap<string, Readonly<Record<string, string>>>;
}

interface LockedBlock {
  element: Element;
  list: string;
  before: readonly string[];
  after: readonly string[];
}

/** Where every Element of `elements` is: its list, as `LockedBlock.list`, and its list. */
function placesOf(elements: readonly Element[]): Map<string, { list: string; siblings: string[] }> {
  const found = new Map<string, { list: string; siblings: string[] }>();
  const visit = (items: readonly Element[], list: string) => {
    const siblings = items.map((item) => item.id);
    for (const item of items) {
      found.set(item.id, { list, siblings });
      childLists(item).forEach((children, column) => visit(children, `${item.id}/${column}`));
    }
  };
  visit(elements, "");
  return found;
}

/** Every Element by ID. */
function elementsById(design: BodyDesign): Map<string, Element> {
  const found = new Map<string, Element>();
  walkElements(design.elements, (element) => found.set(element.id, element));
  return found;
}

/** The revision's Locked Elements, or undefined when it Locks none (or none it still has). */
export function lockedElementsOf(
  content: Pick<CommonContent, "design" | "texts" | "locked" | "translations">,
  account: string,
): LockedElements | undefined {
  const wanted = new Set(content.locked ?? []);
  if (wanted.size === 0) return undefined;
  const places = placesOf(content.design.elements);
  const blocks: LockedBlock[] = [];
  const ids = new Set<string>();
  const texts = new Map<string, Record<string, string>>();
  const languages = { [DEFAULT_LOCALE]: content, ...content.translations };
  const textOf = (slot: string) =>
    Object.fromEntries(
      Object.entries(languages).flatMap(([locale, language]) => {
        const text = language.texts[slot];
        return text ? [[locale, text]] : [];
      }),
    );
  const visit = (items: readonly Element[]) => {
    for (const item of items) {
      if (!wanted.has(item.id)) {
        for (const list of childLists(item)) visit(list);
        continue;
      }
      const { list, siblings } = places.get(item.id)!;
      const at = siblings.indexOf(item.id);
      blocks.push({
        element: item,
        list,
        before: siblings.slice(0, at),
        after: siblings.slice(at + 1),
      });
      walkElements([item], (inside) => {
        ids.add(inside.id);
        const slot = elementSlotOf(inside);
        if (slot) texts.set(slot, textOf(slot));
      });
    }
  };
  visit(content.design.elements);
  return blocks.length === 0 ? undefined : { account, blocks, ids, texts };
}

/** The outermost Locked Elements' IDs, in design order: what `CommonCopy.locked` lists. */
export function lockedIds(locked: LockedElements | undefined): string[] {
  return locked?.blocks.map((block) => block.element.id) ?? [];
}

/** The newest published revision's Locked Elements of each copy in the Workspace, by key. */
export async function lockedElementsByTemplate(
  tx: WorkspaceTx,
  workspaceId: string,
  key?: string,
): Promise<Map<string, LockedElements>> {
  const rows = await tx
    .select({ key: templates.key, published: commonTemplates.published, account: accounts.name })
    .from(templates)
    .innerJoin(commonTemplates, eq(commonTemplates.id, templates.commonTemplateId))
    .innerJoin(accounts, eq(accounts.id, commonTemplates.accountId))
    .where(
      and(
        eq(templates.workspaceId, workspaceId),
        isNotNull(templates.commonTemplateId),
        key === undefined ? undefined : eq(templates.key, key),
      ),
    );
  const found = new Map<string, LockedElements>();
  for (const row of rows) {
    const locked = row.published && lockedElementsOf(row.published, row.account);
    if (locked) found.set(row.key, locked);
  }
  return found;
}

/** One copy's Locked Elements, or undefined for a Template that has none. */
export async function lockedElementsIn(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<LockedElements | undefined> {
  return (await lockedElementsByTemplate(tx, workspaceId, key)).get(key);
}

function lockedMessage(locked: LockedElements, id: string): string {
  return `Block ${id} is locked by ${locked.account}: workspaces can't change, move or delete it, or its text.`;
}

/**
 * Why a design write from `before` (the design the Template has now; null for none) to `after`
 * (null: the design removed) is refused, or undefined. Each Locked
 * Element must stay as it was, or be exactly the revision's, in the list it was in (or the
 * revision's): the Elements around it may move, be added or go.
 */
export function lockedDesignRefusal(
  locked: LockedElements | undefined,
  before: BodyDesign | null,
  after: BodyDesign | null,
): string | undefined {
  if (!locked) return undefined;
  const was = before ? elementsById(before) : new Map<string, Element>();
  const now = after ? elementsById(after) : new Map<string, Element>();
  const wasPlaces = before ? placesOf(before.elements) : new Map();
  const nowPlaces = after ? placesOf(after.elements) : new Map();
  for (const block of locked.blocks) {
    const id = block.element.id;
    const old = was.get(id);
    const next = now.get(id);
    if (!next) {
      if (old) return lockedMessage(locked, id);
      continue;
    }
    const shape = canonicalJson(next);
    if (shape !== canonicalJson(block.element) && (!old || shape !== canonicalJson(old))) {
      return lockedMessage(locked, id);
    }
    const list = nowPlaces.get(id)?.list;
    if (list !== block.list && list !== wasPlaces.get(id)?.list) return lockedMessage(locked, id);
  }
  return undefined;
}

/** Why a write of one Slot's text (in any locale) is refused, or undefined. */
export function lockedSlotRefusal(
  locked: LockedElements | undefined,
  slot: string,
): string | undefined {
  const element = elementOfSlot(slot);
  if (!locked || element === undefined || !locked.ids.has(element)) return undefined;
  return lockedMessage(locked, element);
}

/**
 * `own` with the Locked Elements put back as the revision has them: each where `own` has it,
 * else in the revision's list (or the top level) beside the Elements it's beside there. An
 * Element of a Locked one that `own` has elsewhere goes.
 */
export function keepLockedElements(own: BodyDesign, locked: LockedElements): BodyDesign {
  const tops = new Map(locked.blocks.map((block) => [block.element.id, block.element]));
  const placed = new Set<string>();
  const rebuild = (items: readonly Element[]): Element[] =>
    items.flatMap((item): Element[] => {
      const kept = tops.get(item.id);
      if (kept) {
        placed.add(item.id);
        return [kept];
      }
      if (locked.ids.has(item.id)) return [];
      return [withChildLists(item, childLists(item).map(rebuild))];
    });
  const elements = rebuild(own.elements);
  const missing = locked.blocks.filter((block) => !placed.has(block.element.id));
  const inPlace = putBack(elements, missing, true);
  const design = { ...own, elements: inPlace };
  if (missing.length === 0 || BodyDesign.safeParse(design).success) return design;
  // The revision's list can't take it here (say, a section now in a section): the top level.
  return { ...own, elements: putBack(elements, missing, false) };
}

/** `element` with its lists of Elements replaced by `lists`, in order. */
function withChildLists(element: Element, lists: Element[][]): Element {
  if (element.type === "columns") return { ...element, children: lists };
  if (lists.length === 0) return element;
  return { ...element, children: lists[0]! } as Element;
}

/** `elements` with each of `blocks` added in its list (`inLists`) or the top level. */
function putBack(
  elements: readonly Element[],
  blocks: readonly LockedBlock[],
  inLists: boolean,
): Element[] {
  let result = [...elements];
  for (const block of blocks) {
    const list = inLists ? block.list : "";
    const inserted = insertInList(result, list, block);
    result = inserted ?? insertInList(result, "", block)!;
  }
  return result;
}

/** Adds `block` to `list` beside its neighbours, or undefined when there's no such list. */
function insertInList(
  elements: readonly Element[],
  list: string,
  block: LockedBlock,
): Element[] | undefined {
  const place = (items: readonly Element[]): Element[] => {
    const ids = items.map((item) => item.id);
    const before = block.before.findLast((id) => ids.includes(id));
    const after = block.after.find((id) => ids.includes(id));
    const index =
      before !== undefined
        ? ids.indexOf(before) + 1
        : after !== undefined
          ? ids.indexOf(after)
          : items.length;
    return [...items.slice(0, index), block.element, ...items.slice(index)];
  };
  if (list === "") return place(elements);
  const [parent, column] = list.split("/") as [string, string];
  let found = false;
  const visit = (items: readonly Element[]): Element[] =>
    items.map((item) => {
      const lists = childLists(item);
      if (item.id === parent && lists[Number(column)]) {
        found = true;
        return withChildLists(
          item,
          lists.map((children, at) => (at === Number(column) ? place(children) : children)),
        );
      }
      return lists.length === 0 ? item : withChildLists(item, lists.map(visit));
    });
  const result = visit(elements);
  return found ? result : undefined;
}

/**
 * A copy with its Locked Elements, and their text, as the revision's: in each language the
 * Account wrote it in, and in no other, whatever the copy had there in any locale.
 */
function lockedTemplate(template: DraftTemplate, locked: LockedElements): DraftTemplate {
  const slots = { ...template.slots };
  for (const [slot, text] of locked.texts) {
    if (Object.keys(text).length === 0) delete slots[slot];
    else slots[slot] = { ...text };
  }
  return {
    ...template,
    slots,
    ...(template.design && { design: keepLockedElements(template.design, locked) }),
    // Their warnings are the Account's, whose own check covers them.
    lockedByOthers: locked.ids,
  };
}

/**
 * The drafts to compile (a publish's, a preview's, a check's), with every copy's Locked Elements
 * taken from its common Template's newest published revision.
 */
export async function withLockedElements(
  tx: WorkspaceTx,
  workspaceId: string,
  draft: Draft,
): Promise<Draft> {
  const byKey = await lockedElementsByTemplate(tx, workspaceId);
  if (byKey.size === 0) return draft;
  return {
    ...draft,
    templates: draft.templates.map((template) => {
      const locked = byKey.get(template.key);
      return locked ? lockedTemplate(template, locked) : template;
    }),
  };
}
