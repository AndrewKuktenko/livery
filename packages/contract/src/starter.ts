/**
 * Starters (spec #50, "Emails created in the editor"): the designs "New email" starts from. The
 * built-in ones ship with Livery (`BUILT_IN_STARTERS` in `@livery/compile`); a Workspace saves
 * its own from an email ("Save as template"). Creating an email from one copies it: the Starter
 * and the email never change each other afterwards.
 */
import { createRoute, z } from "@hono/zod-openapi";
import type { BodyDesign } from "./body-design.ts";
import { ErrorBody } from "./errors.ts";
import { InboxPreview } from "./preview.ts";
import { DisplayName, StarterId, TemplateKey } from "./template.ts";

/**
 * What an email made from a Starter starts with: its subject and preview text, its design and
 * the en-US text of each of its Element Slots (`el_title.text`), and its personal details (a
 * schema and a sample, both empty for the built-in Starters).
 */
export interface StarterContent {
  subject: string;
  preheader: string;
  design: BodyDesign;
  /** Element Slot name → its en-US text. */
  texts: Readonly<Record<string, string>>;
  schema: Record<string, unknown>;
  sample: Record<string, unknown>;
}

/** A Starter as the gallery lists it. */
export const Starter = z
  .object({
    id: StarterId,
    name: z.string(),
    /** One line on what it's for; empty for a saved Starter. */
    description: z.string(),
    /** True for a saved Starter (the Workspace's or its Account's), false for a built-in one. */
    saved: z.boolean(),
    /**
     * The Account's name, for one of its common templates: a Starter in every Workspace's
     * gallery, which only the Account's Owners and Admins save and remove (docs/adr/0060).
     */
    account: z.string().optional(),
  })
  .openapi("Starter");

const idParam = z.object({ id: StarterId });

export const listStarters = createRoute({
  method: "get",
  path: "/v1/starters",
  summary: "The Starters New email offers: the built-in ones, then the Workspace's saved ones",
  responses: {
    200: {
      description:
        "Blank and the built-in Starters in gallery order, then the saved ones, newest first.",
      content: { "application/json": { schema: z.object({ starters: z.array(Starter) }) } },
    },
  },
});

export const previewStarter = createRoute({
  method: "get",
  path: "/v1/starters/{id}/preview",
  summary: "A Starter as an email in the Workspace's Theme, for the gallery's thumbnails",
  request: { params: idParam },
  responses: {
    200: {
      description: "The rendered email, with the Starter's sample data.",
      content: {
        "application/json": {
          schema: z
            .object({
              subject: z.string(),
              html: z.string(),
              /** What a phone's inbox shows of it, for the Theme page's Inbox view. */
              inbox: InboxPreview,
            })
            .openapi("StarterPreview"),
        },
      },
    },
    404: {
      description: "No such Starter here.",
      content: { "application/json": { schema: ErrorBody } },
    },
    422: {
      description: "The Starter doesn't compile with this Workspace's Layout and Theme.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const SaveStarterInput = z
  .strictObject({
    name: DisplayName,
    /** The email whose design, text and personal details the Starter keeps. */
    template: TemplateKey,
    /**
     * Save it as a common template, in the gallery of every Workspace of the Account ("Save as
     * template for all workspaces"): the Account's Owners and Admins only (403 otherwise).
     */
    forAllWorkspaces: z.boolean().default(false),
  })
  .openapi("SaveStarterInput");

export const saveStarter = createRoute({
  method: "post",
  path: "/v1/starters",
  summary: "Save an email's design as a Starter of this Workspace (Save as template)",
  request: {
    body: { required: true, content: { "application/json": { schema: SaveStarterInput } } },
  },
  responses: {
    201: {
      description: "The saved Starter.",
      content: { "application/json": { schema: Starter } },
    },
    403: {
      description: "`forAllWorkspaces` from someone who isn't an Owner or Admin of the Account.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such Template in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
    409: {
      description: "`no_design`: the Template has no design of its own to save.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const deleteStarter = createRoute({
  method: "delete",
  path: "/v1/starters/{id}",
  summary: "Remove a saved Starter from the gallery (built-in ones stay)",
  request: { params: idParam },
  responses: {
    204: { description: "Removed. Emails made from it keep their copy." },
    404: {
      description: "No saved Starter with this ID here.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export type Starter = z.infer<typeof Starter>;
export type SaveStarterInput = z.infer<typeof SaveStarterInput>;
