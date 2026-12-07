import { createRoute, z } from "@hono/zod-openapi";
import { ELEMENT_TYPES } from "./element-type.ts";
import { AgentPublishRefused, ErrorBody } from "./errors.ts";
import { PublishSelection } from "./publish-selection.ts";

/**
 * A Member who published or rolled back. `keyId` is the developer key they used, such as an agent's;
 * null when they were signed in.
 */
export const MemberAuthor = z
  .object({
    type: z.literal("member"),
    /** The member's ID. */
    id: z.string(),
    keyId: z.string().nullable(),
  })
  .openapi("MemberAuthor");

/**
 * Who published a Version: a Member (a Manager, or an agent with their developer key), and the
 * connected assistant's name when one did (`keyId` its grant).
 */
export const VersionAuthor = MemberAuthor.extend({
  assistantName: z.string().nullable(),
}).openapi("VersionAuthor");

/**
 * Which drafts a publish promotes: every one (a Member's publish), or the chosen parts of them
 * (a Selected publish, `PublishSelection`).
 */
export type PublishScope =
  | "all"
  | {
      only: {
        templates: string[];
        theme: boolean;
        layout: boolean;
        details: boolean;
        detailFields?: string[];
        sections?: string[];
      };
      /** The `draftsDigest` of the chosen parts as reviewed (docs/adr/0074). */
      expected?: string;
    };

/**
 * One path's value before and after: null when the path didn't exist on that side. Values are
 * as stored: Liquid or MJML text, a Theme value, JSON for a Template definition
 * (`{"schema","sample"}`) or a Body design.
 */
export const DiffValue = z
  .object({ before: z.string().nullable(), after: z.string().nullable() })
  .openapi("DiffValue");

/**
 * The Body design of one Template, Element by Element (by ID, in design order): added,
 * removed, moved (to another list, or out of order with the Elements that stayed in theirs) or
 * changed (style, URL, condition, number of columns). An Element's text is in its Element
 * Slots, which are paths of their own (`templates/{key}/slots/el_a1.text/en-US`).
 */
export const BodyDesignDiff = z
  .object({
    /** The design's draft path. */
    path: z.string(),
    template: z.string(),
    added: z.array(z.string()),
    removed: z.array(z.string()),
    moved: z.array(z.string()),
    changed: z.array(z.string()),
  })
  .openapi("BodyDesignDiff");

/**
 * An Element a diff names (in a design's lists, or by one of its Element Slots' paths), so it
 * can be named in words, as the designer names it: its type, and its en-US text (its Element
 * Slot's HTML). From after the change, or from before it for an Element that was removed.
 */
export const DiffElement = z
  .object({ type: z.enum(ELEMENT_TYPES), text: z.string().optional() })
  .openapi("DiffElement");
export type DiffElement = z.infer<typeof DiffElement>;

/**
 * What changed in the drafts since the previous Version, as draft paths that mirror the API's
 * draft routes: `layout`, `theme/{field}`, `templates/{key}` (the definition),
 * `templates/{key}/slots/{slot}/{locale}` and `templates/{key}/body-design`. Each list is sorted;
 * `values` has every listed path's value before and after.
 */
export const VersionDiff = z
  .object({
    added: z.array(z.string()),
    changed: z.array(z.string()),
    removed: z.array(z.string()),
    values: z.record(z.string(), DiffValue),
    /**
     * The Body design section: for each `templates/{key}/body-design` path that was added,
     * changed or removed, its Elements by ID. Absent from Versions published before it existed.
     */
    designs: z.array(BodyDesignDiff).optional(),
    /**
     * Each Element `designs` lists or an Element Slot path names, by ID. Absent from Versions
     * published before it existed.
     */
    elements: z.record(z.string(), DiffElement).optional(),
    /**
     * For each `templates/{key}/body-design` path added, the en-US body Slot the Template used
     * before: what the design replaces. Absent from Versions published before it existed.
     */
    classicBody: z.record(z.string(), z.string()).optional(),
  })
  .openapi("VersionDiff");

/**
 * The publish checks, each run on every Template × locale with the Template's sample payload:
 *
 * - `liquid`: Slot Liquid parses and uses only allowlisted tags and filters;
 * - `slots`: every Slot has an en-US value, and every Template an en-US subject and a body (a
 *   Slot the Layout places); a Slot the Layout doesn't place is a warning;
 * - `variables`: a Slot reads a variable the Template's schema doesn't declare (a warning);
 * - `data` (preview and test sends only): the payload given doesn't match the Template's schema
 *   (a warning);
 * - `render`: the subject, HTML and text render with strict variables;
 * - `mjml`: the Layout compiles without MJML errors;
 * - `size`: a warning for HTML over Gmail's clipping size (about 102 KB), which Gmail cuts off,
 *   and for an email close to it (over 85,000 bytes) (ADR 0094);
 * - `urls`: image and link URLs are absolute https (links may also be mailto: or tel:);
 * - `alt_text`: every image has alt text (a warning);
 * - `sender`: the resolved sender address and reply-to are email addresses, and the
 *   sender name is one line;
 * - `design`: a Body design compiles into the Layout: it is valid and within its limits, has no
 *   columns in columns, its conditions compare a variable with a literal, and the Layout prints
 *   `{{ slot.body }}` where a design can take its place;
 * - `html_support`: an `html` Element's HTML uses what mail apps drop (a `<style>`, CSS
 *   `position`, flex or grid, `<svg>`, forms, `<video>`), a warning;
 * - `transparent_image`: an image or logo Element shows an uploaded image with see-through
 *   parts and has no background colour behind it (its own, or its section's or columns'), so in
 *   dark mode its dark parts can disappear (a warning). Only images Livery hosts are read
 *   (docs/adr/0050);
 * - `links`: a link in a Body design (a button's, an image's, a social icon's, or one in a text
 *   or HTML block) that's fixed text, not Liquid, is fetched from the public internet: one that
 *   answers 404 or 410 is an error; one whose site answers with a server error, can't be found,
 *   doesn't answer in time, redirects more than 3 times or is a private address is a warning
 *   (docs/adr/0058). Only an API that checks links runs it;
 * - `subject_length`: the subject is over 60 characters, so inboxes cut it (a warning);
 * - `preview_text`: the email sets no preview text, so inboxes show its first words (a warning);
 * - `spam_words`: the subject is in capital letters, or the subject or a block's text has what
 *   spam filters look for ("!!!", "FREE", "100% guaranteed"...), a warning.
 *
 * For a Body design, `alt_text` (an image Element with no alt text) and `variables` (a URL,
 * condition or Element Slot reading what the schema doesn't declare) are errors, except
 * `variables` in a design no email shows (docs/adr/0042).
 */
export const CHECK_NAMES = [
  "liquid",
  "slots",
  "variables",
  "data",
  "render",
  "mjml",
  "size",
  "urls",
  "alt_text",
  "sender",
  "design",
  "html_support",
  "transparent_image",
  "links",
  "subject_length",
  "preview_text",
  "spam_words",
  "starter_text",
] as const;

/** One publish check result. Errors block the publish; warnings are kept on the Version. */
export const VersionCheck = z
  .object({
    check: z.enum(CHECK_NAMES),
    level: z.enum(["error", "warning"]),
    /** The Template it was found in. */
    template: z.string().optional(),
    /** The locale whose email it was found in. */
    locale: z.string().optional(),
    /** The Body design's Element (block) it is about, when it is about one: its ID. */
    element: z.string().optional(),
    /**
     * True for an address that could harm whoever opens the email (a link that runs a script, an
     * image that isn't loaded securely, an address that ends its own CSS): nothing holding one
     * is sent, not even a test (docs/adr/0092).
     */
    unsafe: z.boolean().optional(),
    message: z.string(),
  })
  .openapi("VersionCheck");

/**
 * Why nothing was published. `code` is `checks_failed` when publish checks found errors, or a
 * more specific code (`liquid_not_allowed`, `liquid_syntax`, `missing_default_locale`,
 * `compile_failed`) when some drafts couldn't be compiled at all. `checks` lists every result,
 * errors and warnings, from every Template that could be checked.
 */
export const PublishFailure = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      checks: z.array(VersionCheck),
    }),
  })
  .openapi("PublishFailure");

/** An immutable record of a publish. Rollbacks are Versions too: history is never rewritten. */
export const Version = z
  .object({
    number: z.number().int().positive(),
    author: VersionAuthor,
    /** ISO 8601 timestamp of the publish. */
    createdAt: z.iso.datetime({ offset: true }),
    diff: VersionDiff,
    checks: z.array(VersionCheck),
    /** For a rollback, the earlier Version whose content this Version republished. */
    rollbackTo: z.number().int().positive().nullable(),
  })
  .openapi("Version");

const numberParam = z.object({
  number: z.coerce.number().int().positive().openapi({ example: 3 }),
});

export const listVersions = createRoute({
  method: "get",
  path: "/v1/versions",
  summary: "The Workspace's Version history, newest first",
  responses: {
    200: {
      description: "Every Version.",
      content: { "application/json": { schema: z.object({ versions: z.array(Version) }) } },
    },
  },
});

export const getVersion = createRoute({
  method: "get",
  path: "/v1/versions/{number}",
  summary: "One Version",
  request: { params: numberParam },
  responses: {
    200: { description: "The Version.", content: { "application/json": { schema: Version } } },
    404: {
      description: "No such Version in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const rollbackVersion = createRoute({
  method: "post",
  path: "/v1/versions/{number}/rollback",
  summary: "Publish an earlier Version's content again, as a new Version",
  request: {
    params: numberParam,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: z
            .strictObject({
              /**
               * Also set the drafts (Theme fields, Slots, Body designs and the Layout) back to that
               * Version's, so the next publish doesn't bring the rolled-back change back. Template
               * definitions stay.
               */
              resetDrafts: z.boolean().optional(),
              /**
               * Go back on these parts only (a Selected rollback, docs/adr/0053): their paths
               * from that Version over the newest, checked and compiled as a new Version; every
               * other part stays as it is live. With `resetDrafts`, only their drafts go back.
               * "Go back" on one email is `{ templates: [key] }`.
               */
              only: PublishSelection.optional(),
            })
            .openapi("RollbackInput"),
        },
      },
    },
  },
  responses: {
    201: {
      description: "The new Version, now published.",
      content: { "application/json": { schema: Version } },
    },
    403: {
      description:
        "Not a Manager, or a developer key the Workspace doesn't let publish this change.",
      content: { "application/json": { schema: AgentPublishRefused } },
    },
    404: {
      description: "No such Version in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
    409: {
      description:
        "`already_published`: that Version (or, with `only`, those parts of it) is what's live; `not_in_version`: a Template in `only` isn't in that Version.",
      content: { "application/json": { schema: ErrorBody } },
    },
    422: {
      description:
        "With `only`: those parts of that Version, over what's live now, fail the publish checks. Nothing was published.",
      content: { "application/json": { schema: PublishFailure } },
    },
  },
});

export type PublishFailure = z.infer<typeof PublishFailure>;
export type MemberAuthor = z.infer<typeof MemberAuthor>;
export type VersionAuthor = z.infer<typeof VersionAuthor>;
export type DiffValue = z.infer<typeof DiffValue>;
export type VersionDiff = z.infer<typeof VersionDiff>;
export type BodyDesignDiff = z.infer<typeof BodyDesignDiff>;
export type VersionCheck = z.infer<typeof VersionCheck>;
export type Version = z.infer<typeof Version>;
