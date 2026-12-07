/**
 * Saved sections (docs/adr/0066): a named set of Elements, with their text, saved once in a
 * Workspace and put into any of its emails, as a copy or synced. A copy is the Elements
 * themselves, with new IDs and their text as the email's own Element Slots. Synced, the design
 * holds a synced Element (`{ type: "synced", sectionId }`) that compile replaces with the
 * section's Elements, so a change to the section reaches every email holding it at their next
 * publish. The section is a draft, `sections/{id}` in the drafts, like every other.
 */
import { createRoute, z } from "@hono/zod-openapi";
import {
  BodyDesign,
  ELEMENT_SLOT_NAME,
  SavedSectionId,
  childLists,
  elementSlots,
  walkElements,
  type Element,
} from "./body-design.ts";
import { ErrorBody } from "./errors.ts";
import { Locale } from "./slot.ts";
import { DisplayName, TemplateKey } from "./template.ts";

/** How many Saved sections one Workspace keeps. */
export const MAX_SAVED_SECTIONS = 100;

/** Element Slot → locale → its text (Liquid), for the Elements of a section. */
export const SectionTexts = z
  .record(
    z.string().regex(ELEMENT_SLOT_NAME, "Name an Element Slot of the section, like el_a1b2c3.text"),
    z.record(Locale, z.string().max(100_000)),
  )
  .openapi("SectionTexts");
export type SectionTexts = z.infer<typeof SectionTexts>;

/**
 * What a section holds: its Elements, as a design of their own (any Elements but synced ones),
 * and the text of their Element Slots.
 */
export const SectionContent = z
  .strictObject({
    design: BodyDesign,
    texts: SectionTexts,
  })
  .superRefine(({ design, texts }, context) => {
    if (design.elements.length === 0) {
      context.addIssue({ code: "custom", message: "A section holds at least one block" });
    }
    walkElements(design.elements, (element) => {
      if (element.type === "synced") {
        context.addIssue({
          code: "custom",
          message: "A section can't hold a synced section: add it as a copy",
        });
      }
    });
    const slots = new Set(elementSlots(design));
    for (const slot of Object.keys(texts)) {
      if (!slots.has(slot)) {
        context.addIssue({
          code: "custom",
          message: `"${slot}" isn't the text of one of the section's Elements`,
        });
      }
    }
  })
  .openapi("SectionContent");
export type SectionContent = z.infer<typeof SectionContent>;

/** An email that holds a section synced: in its drafts, live, or both. */
export const SectionUser = z
  .object({
    template: TemplateKey,
    /** What the editor calls the email; null for one named only by its key. */
    name: z.string().nullable(),
  })
  .openapi("SectionUser");

export const SavedSection = z
  .object({
    id: SavedSectionId,
    name: z.string(),
    content: SectionContent,
    /**
     * The emails holding it synced, by key: in their drafts or live. Publishing the section
     * publishes them with it.
     */
    usedIn: z.array(SectionUser),
    /** The section's content isn't what's live, or it isn't live at all. */
    unpublishedChanges: z.boolean(),
    /** ISO 8601. */
    updatedAt: z.string(),
  })
  .openapi("SavedSection");
export type SavedSection = z.infer<typeof SavedSection>;

export const SavedSectionInput = z
  .strictObject({ name: DisplayName, content: SectionContent })
  .openapi("SavedSectionInput");

export const SavedSectionUpdate = z
  .strictObject({ name: DisplayName.optional(), content: SectionContent.optional() })
  .openapi("SavedSectionUpdate");

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const idParam = z.object({ id: SavedSectionId });
const notFound = json("No such section in this Workspace.", ErrorBody);

export const listSavedSections = createRoute({
  method: "get",
  path: "/v1/sections",
  summary: "The Workspace's Saved sections, by name, with the emails holding each synced",
  responses: {
    200: json("Every Saved section.", z.object({ sections: z.array(SavedSection) })),
  },
});

export const createSavedSection = createRoute({
  method: "post",
  path: "/v1/sections",
  summary: "Save a run of Elements, with their text, as a section (a draft)",
  request: {
    body: { required: true, content: { "application/json": { schema: SavedSectionInput } } },
  },
  responses: {
    201: json("The new section.", SavedSection),
    400: json("The content isn't valid.", ErrorBody),
    409: json(`\`too_many\`: the Workspace has ${String(MAX_SAVED_SECTIONS)} sections.`, ErrorBody),
  },
});

export const getSavedSection = createRoute({
  method: "get",
  path: "/v1/sections/{id}",
  summary: "One Saved section",
  request: { params: idParam },
  responses: { 200: json("The section.", SavedSection), 404: notFound },
});

export const updateSavedSection = createRoute({
  method: "put",
  path: "/v1/sections/{id}",
  summary:
    "Rename a Saved section, or change its Elements and their text: a draft every email holding it synced shows, live at the section's publish",
  request: {
    params: idParam,
    body: { required: true, content: { "application/json": { schema: SavedSectionUpdate } } },
  },
  responses: {
    200: json("The section as stored.", SavedSection),
    400: json("The content isn't valid.", ErrorBody),
    404: notFound,
  },
});

export const deleteSavedSection = createRoute({
  method: "delete",
  path: "/v1/sections/{id}",
  summary:
    "Delete a Saved section. Each email whose draft holds it synced gets a copy of its Elements in its place, so no email changes; live emails keep it until they publish again.",
  request: { params: idParam },
  responses: { 204: { description: "Deleted." }, 404: notFound },
});

/**
 * An Account's Saved sections (docs/adr/0079), made in its common emails by its Owners and Admins:
 * the same shape as a Workspace's, `usedIn` naming the common emails whose drafts hold one
 * synced. A common email's publish puts a synced one's Elements into its revision, Locked, so
 * Workspaces get it as content from the Account.
 */
const ACCOUNT_SECTIONS = "/v1/accounts/{accountId}/sections";
const accountParam = z.object({ accountId: z.string() });
const accountNotFound = json("No such Account, or no such section in it.", ErrorBody);

export const listAccountSections = createRoute({
  method: "get",
  path: ACCOUNT_SECTIONS,
  summary: "The Account's Saved sections, for its common emails, by name",
  request: { params: accountParam },
  responses: {
    200: json("Every Account section.", z.object({ sections: z.array(SavedSection) })),
    404: accountNotFound,
  },
});

export const createAccountSection = createRoute({
  method: "post",
  path: ACCOUNT_SECTIONS,
  summary: "Save a run of a common email's Elements, with their text, as an Account section",
  request: {
    params: accountParam,
    body: { required: true, content: { "application/json": { schema: SavedSectionInput } } },
  },
  responses: {
    201: json("The new section.", SavedSection),
    400: json("The content isn't valid.", ErrorBody),
    404: accountNotFound,
    409: json(`\`too_many\`: the Account has ${String(MAX_SAVED_SECTIONS)} sections.`, ErrorBody),
  },
});

export const updateAccountSection = createRoute({
  method: "put",
  path: `${ACCOUNT_SECTIONS}/{id}`,
  summary:
    "Rename an Account section, or change its Elements and their text: every common email holding it synced has the change waiting for its next publish",
  request: {
    params: accountParam.extend({ id: SavedSectionId }),
    body: { required: true, content: { "application/json": { schema: SavedSectionUpdate } } },
  },
  responses: {
    200: json("The section as stored.", SavedSection),
    400: json("The content isn't valid.", ErrorBody),
    404: accountNotFound,
  },
});

export const deleteAccountSection = createRoute({
  method: "delete",
  path: `${ACCOUNT_SECTIONS}/{id}`,
  summary:
    "Delete an Account section. Each common email whose draft holds it synced gets a copy of its Elements in its place, so no email changes",
  request: { params: accountParam.extend({ id: SavedSectionId }) },
  responses: { 204: { description: "Deleted." }, 404: accountNotFound },
});

/** The Account section routes, which a signed-in person calls without naming a Workspace. */
export const ACCOUNT_SECTION_ROUTES = [
  listAccountSections,
  createAccountSection,
  updateAccountSection,
  deleteAccountSection,
] as const;

/**
 * A copy of a section's Elements with a new ID each (`newId`), and their text under the new
 * IDs: what an email holds in place of the section, as its own.
 */
export function copyOfSection(
  content: SectionContent,
  newId: () => string,
): { elements: Element[]; texts: SectionTexts } {
  const ids = new Map<string, string>();
  walkElements(content.design.elements, (element) => ids.set(element.id, newId()));
  const renamed = (element: Element): Element => {
    const id = ids.get(element.id) ?? element.id;
    if (element.type === "columns") {
      return { ...element, id, children: element.children.map((column) => column.map(renamed)) };
    }
    if (childLists(element).length > 0) {
      const { children } = element as Element & { children: Element[] };
      return { ...element, id, children: children.map(renamed) } as Element;
    }
    return { ...element, id };
  };
  const texts: SectionTexts = {};
  for (const [slot, locales] of Object.entries(content.texts)) {
    const dot = slot.indexOf(".");
    const owner = ids.get(slot.slice(0, dot));
    if (owner) texts[`${owner}${slot.slice(dot)}`] = { ...locales };
  }
  return { elements: content.design.elements.map(renamed), texts };
}
