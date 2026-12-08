/**
 * Common Templates (docs/adr/0060): an Account's emails, designed once in the Account area and
 * published to all of its Workspaces or the ones ticked. Each Workspace gets a copy, a Template
 * of its own key that uses the Account's published revision with its own Theme and Workspace
 * details (`common`), until someone there changes it (`own`). Common templates (Account
 * Starters) put a design in every Workspace's New email gallery. The Account routes take a
 * signed-in Owner or Admin of the Account; anyone else is told there's no such Account.
 */
import { createRoute, z } from "@hono/zod-openapi";
import { BodyDesign, ElementId } from "./body-design.ts";
import { ErrorBody } from "./errors.ts";
import { isLanguage } from "./locale.ts";
import { InboxPreview } from "./preview.ts";
import { Locale } from "./slot.ts";
import { VersionCheck } from "./version.ts";
import { Starter } from "./starter.ts";
import { RateLimited, TestSend } from "./test-sends.ts";
import { DisplayName, StarterId, Template, TemplateKey, VariablesInUse } from "./template.ts";

/**
 * Which Workspaces get a common Template: all of them (`all`, new ones included as they're made),
 * or only those listed.
 */
export const CommonTargets = z
  .strictObject({
    all: z.boolean(),
    /** With `all` false: the Workspaces that get it, by ID. Ignored with `all`. */
    workspaces: z.array(z.uuid()).max(1000).default([]),
  })
  .openapi("CommonTargets");

export type CommonTargets = z.infer<typeof CommonTargets>;

/**
 * Choosing a common Template's targets. `remove` says what happens to the copy of each Workspace
 * taken off: false (the default) leaves it there as the Workspace's own email, live as it is;
 * true removes it where the Workspace still uses the Account's email unchanged. A Workspace's own
 * version always stays (docs/adr/0085).
 */
export const CommonTargetsChange = CommonTargets.extend({
  remove: z.boolean().default(false),
}).openapi("CommonTargetsChange");

/**
 * A common Template's text in one language besides English: the subject, the preview text and
 * each Element Slot's, where the Account wrote one. What it lacks is sent in English.
 */
export const CommonTranslation = z
  .object({
    subject: z.string().optional(),
    preheader: z.string().optional(),
    texts: z.record(z.string(), z.string()),
  })
  .openapi("CommonTranslation");

export type CommonTranslation = z.infer<typeof CommonTranslation>;

/**
 * What a common Template holds, as drafted and as published: its subject and preview text, its
 * design, the en-US text of each Element Slot, and its personal details (schema and sample):
 * a Starter's content (`StarterContent`), with the Locked Elements and its other languages.
 */
export const CommonContent = z
  .object({
    subject: z.string(),
    preheader: z.string(),
    design: BodyDesign,
    texts: z.record(z.string(), z.string()),
    /**
     * Its text in each other language the Account wrote it in, by locale: never en-US, which
     * `subject`, `preheader` and `texts` are, and never a locale with no text. Absent for an
     * email in English alone, so such an email is stored as it always was.
     */
    translations: z.record(Locale, CommonTranslation).optional(),
    schema: z.record(z.string(), z.unknown()),
    sample: z.record(z.string(), z.unknown()),
    /**
     * The Locked Elements, by ID ("Workspaces can't change this", docs/adr/0067): no Workspace's
     * write changes, moves or removes one, or what it holds, and every copy's publish takes
     * them, with their text, from the newest published revision. Absent: none.
     */
    locked: z.array(ElementId).optional(),
  })
  .openapi("CommonContent");

export const CommonTemplate = z
  .object({
    id: z.uuid(),
    /** The key every Workspace's copy has, from the name: what an app sends it by. */
    key: TemplateKey,
    name: z.string(),
    /** The newest published revision; 0 before the first publish. */
    revision: z.number().int().nonnegative(),
    publishedAt: z.string().nullable(),
    /** The draft differs from the newest published revision (or nothing is published yet). */
    unpublishedChanges: z.boolean(),
    targets: CommonTargets,
  })
  .openapi("CommonTemplate");

/** One change its Publish sends, in a manager's words: a block, the subject or the preview text. */
export const CommonChange = z
  .object({
    kind: z.enum(["added", "changed", "removed", "locked", "unlocked"]),
    what: z.string(),
  })
  .openapi("CommonChange");

export const CommonTemplateWithDraft = CommonTemplate.extend({
  draft: CommonContent,
  /** What its Publish would send, from the newest revision: its review's change list. */
  changes: z.array(CommonChange),
}).openapi("CommonTemplateWithDraft");

/**
 * How one target Workspace stands with a common Template, for the Admin: `waiting` (nothing
 * published to it yet), `updating` (the newest revision is on its way), `using` (its copy uses
 * the Account's email), `own` (its own version, `revision` the one it's based on), `retrying`
 * (an attempt failed, `error` says why, and Livery tries again on its own) or `failed` (it gave
 * up, or retrying can't help: Try again sends it again), or `taken` (it has an email of its own
 * under the same key, which it keeps: no copy goes there, and `error` names that email).
 *
 * A Workspace the email was taken back from (docs/adr/0085) is listed too until the removal is
 * published there: `removing` (on its way, or being tried again; `error` says why the last try
 * failed) or `remove_failed` (it gave up, and the email is still live there: Try again publishes
 * the removal again).
 */
export const COMMON_WORKSPACE_STATES = [
  "waiting",
  "updating",
  "using",
  "own",
  "retrying",
  "failed",
  "removing",
  "remove_failed",
  "taken",
] as const;

export const CommonTemplateWorkspace = z
  .object({
    workspaceId: z.uuid(),
    name: z.string(),
    state: z.enum(COMMON_WORKSPACE_STATES),
    /** The revision its copy uses or is based on; null without a copy. */
    revision: z.number().int().nonnegative().nullable(),
    error: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
  })
  .openapi("CommonTemplateWorkspace");

export type CommonTemplate = z.infer<typeof CommonTemplate>;
export type CommonTemplateWithDraft = z.infer<typeof CommonTemplateWithDraft>;
export type CommonPreview = z.infer<typeof CommonPreview>;
export type CommonTemplateWorkspace = z.infer<typeof CommonTemplateWorkspace>;
export type CommonContent = z.infer<typeof CommonContent>;
export type CommonChange = z.infer<typeof CommonChange>;

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const notFound = json("No such Account, or no such common Template in it.", ErrorBody);

/**
 * A common email as one Workspace would send it: its subject, preview text and HTML, and the
 * publish checks it ran (warnings: a draft with errors answers 422 with them).
 */
export const CommonPreview = z
  .object({
    subject: z.string(),
    /** The preview text the email sets, "" when it sets none. */
    previewText: z.string(),
    html: z.string(),
    checks: z.array(VersionCheck),
    /** What a phone's inbox shows of it, for the designer's Inbox view. */
    inbox: InboxPreview,
  })
  .openapi("CommonPreview");

/** Why a common email doesn't compile: the publish checks' errors, as a publish's 422 says. */
const CommonPreviewFailure = z
  .object({
    error: z.object({ code: z.string(), message: z.string(), checks: z.array(VersionCheck) }),
  })
  .openapi("CommonPreviewFailure");
const accountParam = z.object({ accountId: z.string() });
const commonParam = accountParam.extend({ id: z.string() });
const BASE = "/v1/accounts/{accountId}/common-templates";

export const listCommonTemplates = createRoute({
  method: "get",
  path: BASE,
  summary: "The Account's common Templates, by name (Owners and Admins of the Account, signed in)",
  request: { params: accountParam },
  responses: {
    200: json("Every common Template.", z.object({ commonTemplates: z.array(CommonTemplate) })),
    404: notFound,
  },
});

export const createCommonTemplate = createRoute({
  method: "post",
  path: BASE,
  summary:
    "Make a common Template from a Starter (a built-in one or one of the Account's): its key comes from the name. It goes to every Workspace until targets say otherwise; nothing reaches them before it's published",
  request: {
    params: accountParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .strictObject({ name: DisplayName, starter: StarterId.default("blank") })
            .openapi("CreateCommonTemplateInput"),
        },
      },
    },
  },
  responses: {
    201: json("The new common Template.", CommonTemplateWithDraft),
    404: json("No such Account, or no such Starter.", ErrorBody),
    409: json(
      "`template_limit_reached`: the Account has as many emails as its plan allows (docs/adr/0116).",
      ErrorBody,
    ),
  },
});

export const getCommonTemplate = createRoute({
  method: "get",
  path: `${BASE}/{id}`,
  summary: "One common Template, with its draft",
  request: { params: commonParam },
  responses: {
    200: json("The common Template.", CommonTemplateWithDraft),
    404: notFound,
  },
});

export const renameCommonTemplate = createRoute({
  method: "put",
  path: `${BASE}/{id}/name`,
  summary: "Rename a common Template (its key stays). Workspaces' copies keep their own names",
  request: {
    params: commonParam,
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ name: DisplayName }) } },
    },
  },
  responses: { 200: json("The common Template.", CommonTemplate), 404: notFound },
});

export const setCommonTemplateDesign = createRoute({
  method: "put",
  path: `${BASE}/{id}/design`,
  summary:
    "Set a common Template's draft design. Element text the design no longer uses is removed",
  request: {
    params: commonParam,
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ design: BodyDesign }) } },
    },
  },
  responses: {
    200: json(
      "The stored draft design.",
      z.object({
        design: BodyDesign,
        /**
         * The Element Slots removed, as draft paths (`templates/{key}/slots/{slot}/{locale}`):
         * each one's en-US text, then its text in every other language that had one.
         */
        removedSlots: z.array(z.string()),
      }),
    ),
    400: json("The design isn't valid.", ErrorBody),
    404: notFound,
  },
});

const lockParam = commonParam.extend({ elementId: z.string() });
const lockedBody = json(
  "The draft's Locked Elements, in design order.",
  z.object({ locked: z.array(ElementId) }),
);

export const lockCommonElement = createRoute({
  method: "put",
  path: `${BASE}/{id}/locks/{elementId}`,
  summary:
    "Lock one of a common Template's Elements in its draft (\"Workspaces can't change this\"): once published, no Workspace changes, moves or removes it, or what it holds",
  request: { params: lockParam },
  responses: {
    200: lockedBody,
    400: json("The draft's design has no such Element.", ErrorBody),
    404: notFound,
  },
});

export const unlockCommonElement = createRoute({
  method: "delete",
  path: `${BASE}/{id}/locks/{elementId}`,
  summary: "Unlock one of a common Template's Elements in its draft (also when it wasn't locked)",
  request: { params: lockParam },
  responses: { 200: lockedBody, 404: notFound },
});

/** A common Template's details (`schema`) and their examples (`sample`), as its draft has them. */
export const CommonDetails = z
  .strictObject({
    schema: z.record(z.string(), z.unknown()),
    sample: z.record(z.string(), z.unknown()),
  })
  .openapi("CommonDetails");

export type CommonDetails = z.infer<typeof CommonDetails>;

export const setCommonTemplateDetails = createRoute({
  method: "put",
  path: `${BASE}/{id}/details`,
  summary:
    "Set a common Template's draft details (JSON Schema) and their examples, as a Template's are set. Every Workspace's copy gets them with the next revision",
  request: {
    params: commonParam,
    body: { required: true, content: { "application/json": { schema: CommonDetails } } },
  },
  responses: {
    200: json("The stored details.", CommonDetails),
    400: json(
      "`invalid_sample`: the sample doesn't match the schema; the message names each mismatch. Nothing was stored.",
      ErrorBody,
    ),
    404: notFound,
    409: json(
      "`variables_in_use`: the draft's text still uses a variable this removes or renames. `account_field`: a variable takes the key of one of the Account's fields. Nothing was stored.",
      z.union([VariablesInUse, ErrorBody]),
    ),
  },
});

const textParam = commonParam.extend({ slot: z.string().min(1).max(200) });

export const setCommonTemplateText = createRoute({
  method: "put",
  path: `${BASE}/{id}/texts/{slot}`,
  summary:
    "Set a common Template's draft text: `subject`, `preheader`, or one of its design's Element Slots (en-US)",
  request: {
    params: textParam,
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ value: z.string() }) } },
    },
  },
  responses: {
    200: json("The stored text.", z.object({ slot: z.string(), value: z.string() })),
    400: json("Not a text the email has, or its HTML is refused.", ErrorBody),
    404: notFound,
  },
});

export const clearCommonTemplateText = createRoute({
  method: "delete",
  path: `${BASE}/{id}/texts/{slot}`,
  summary: "Empty one of a common Template's draft texts",
  request: { params: textParam },
  responses: { 204: { description: "Emptied." }, 404: notFound },
});

/**
 * A language a common Template is written in besides English, as a locale: one `isLanguage`
 * accepts, so never en-US (the routes without a locale write that), and never a code no
 * recipient's locale resolves to.
 */
const CommonLanguage = z
  .string()
  .refine(
    (locale) => isLanguage(locale),
    "Use a locale other than en-US that a recipient's locale resolves to, such as fr or pt-BR",
  )
  .openapi({ example: "fr" });

const translationParam = textParam.extend({ locale: CommonLanguage });

export const setCommonTemplateTranslation = createRoute({
  method: "put",
  path: `${BASE}/{id}/texts/{slot}/{locale}`,
  summary:
    "Set a common Template's draft text in another language than English: `subject`, `preheader`, or one of its design's Element Slots. An empty value removes it, and that language reads the English again",
  request: {
    params: translationParam,
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ value: z.string() }) } },
    },
  },
  responses: {
    200: json("The stored text.", z.object({ slot: z.string(), value: z.string() })),
    400: json(
      "Not a text the email has, its HTML is refused, or the locale is en-US or no language.",
      ErrorBody,
    ),
    404: notFound,
  },
});

export const clearCommonTemplateTranslation = createRoute({
  method: "delete",
  path: `${BASE}/{id}/texts/{slot}/{locale}`,
  summary:
    "Remove one of a common Template's draft texts in another language than English (also when it had none)",
  request: { params: translationParam },
  responses: {
    204: { description: "Removed." },
    400: json("The locale is en-US or no language.", ErrorBody),
    404: notFound,
  },
});

export const removeCommonTemplateLanguage = createRoute({
  method: "delete",
  path: `${BASE}/{id}/languages/{locale}`,
  summary:
    "Remove a language from a common Template's draft: all of its text in it (also when it had none). Workspaces lose it at the next publish",
  request: { params: commonParam.extend({ locale: CommonLanguage }) },
  responses: {
    204: { description: "Removed." },
    400: json("The locale is en-US or no language.", ErrorBody),
    404: notFound,
  },
});

export const setCommonTemplateTargets = createRoute({
  method: "put",
  path: `${BASE}/{id}/targets`,
  summary:
    "Choose which Workspaces get a common Template. Once it's published, a Workspace added gets it at once; one taken off keeps its copy as its own email, or with `remove` loses it unless it made its own version",
  request: {
    params: commonParam,
    body: { required: true, content: { "application/json": { schema: CommonTargetsChange } } },
  },
  responses: {
    200: json("The common Template.", CommonTemplate),
    400: json("A Workspace that isn't the Account's.", ErrorBody),
    404: notFound,
  },
});

export const publishCommonTemplate = createRoute({
  method: "post",
  path: `${BASE}/{id}/publish`,
  summary:
    "Publish a common Template's draft as its next revision. Every target Workspace whose copy uses the Account's email gets it at once (a background publish, retried); one with its own version is told it was updated",
  request: { params: commonParam },
  responses: {
    201: json(
      "The new revision, how many Workspaces it's on its way to, and the target Workspaces it isn't: each has an email of its own under the same key, which it keeps (`email`, that email's name).",
      z.object({
        revision: z.number().int().positive(),
        queued: z.number().int().nonnegative(),
        taken: z.array(z.object({ workspaceId: z.uuid(), name: z.string(), email: z.string() })),
      }),
    ),
    404: notFound,
    409: json("`no_changes`: the draft is the newest revision already.", ErrorBody),
    422: json(
      "The draft doesn't compile (checked in the first target Workspace): nothing was published.",
      ErrorBody,
    ),
  },
});

export const listCommonTemplateWorkspaces = createRoute({
  method: "get",
  path: `${BASE}/{id}/workspaces`,
  summary: "How each target Workspace stands with a common Template",
  request: { params: commonParam },
  responses: {
    200: json(
      "Every target Workspace, by name.",
      z.object({ workspaces: z.array(CommonTemplateWorkspace) }),
    ),
    404: notFound,
  },
});

export const retryCommonTemplateWorkspace = createRoute({
  method: "post",
  path: `${BASE}/{id}/workspaces/{workspaceId}/retry`,
  summary:
    "Send the newest revision to one target Workspace again, or publish the removal again in a Workspace it was taken back from",
  request: { params: commonParam.extend({ workspaceId: z.string() }) },
  responses: {
    202: json("On its way.", CommonTemplateWorkspace),
    404: json("No such common Template, or the Workspace isn't one of its targets.", ErrorBody),
    409: json("`not_published`: nothing is published to send.", ErrorBody),
  },
});

export const previewCommonTemplate = createRoute({
  method: "post",
  path: `${BASE}/{id}/preview`,
  summary:
    "A common Template's draft as one of the Account's Workspaces would send it: that Workspace's Theme and details",
  request: {
    params: commonParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .strictObject({
              workspace: z.uuid(),
              /** The newest published revision instead of the draft. */
              published: z.boolean().default(false),
              /** Check its links too, as its publish does: the Publish review's Ready to send?. */
              checkLinks: z.boolean().default(false),
              /**
               * The language to show it in, as a recipient's locale: its text in that language,
               * and the English where it has none. Absent: the English.
               */
              locale: Locale.optional(),
            })
            .openapi("PreviewCommonTemplateInput"),
        },
      },
    },
  },
  responses: {
    200: json("The rendered email, with the checks it ran.", CommonPreview),
    404: json("No such common Template, or Workspace in the Account.", ErrorBody),
    422: json("It doesn't compile with that Workspace's Layout and Theme.", CommonPreviewFailure),
  },
});

export const testCommonTemplate = createRoute({
  method: "post",
  path: `${BASE}/{id}/test`,
  summary:
    "Send test: the draft as one of the Account's Workspaces would send it, to your own sign-in email, marked as a test (signed in)",
  request: {
    params: commonParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .strictObject({
              /** The Workspace whose logo, colours and details it's shown with. */
              workspace: z.uuid(),
              /** The language to send it in, as `preview` takes it. Absent: the English. */
              locale: Locale.optional(),
            })
            .openapi("TestCommonTemplateInput"),
        },
      },
    },
  },
  responses: {
    201: json("Sent.", TestSend),
    403: json("`email_not_verified`: your sign-in email isn't confirmed yet.", ErrorBody),
    404: json("No such common Template, or Workspace in the Account.", ErrorBody),
    422: json("It doesn't compile with that Workspace's Layout and Theme.", CommonPreviewFailure),
    429: json("Too many test sends from you or that Workspace in the last hour.", RateLimited),
    502: json("The email could not be sent (`send_failed`).", ErrorBody),
  },
});

export const deleteCommonTemplate = createRoute({
  method: "delete",
  path: `${BASE}/{id}`,
  summary:
    "Delete a common Template. Each Workspace keeps its copy as its own email, live as it is; with `remove=true` only a Workspace that made its own version keeps it, and the rest stop sending it",
  request: {
    params: commonParam,
    query: z.object({ remove: z.enum(["true", "false"]).optional() }),
  },
  responses: {
    204: { description: "Deleted." },
    404: notFound,
    409: json(
      "`remove_failed`: with `remove`, a Workspace's copy couldn't be removed, so the common Template stays (its Workspaces say which). Delete it again to try once more.",
      ErrorBody,
    ),
  },
});

const STARTERS = "/v1/accounts/{accountId}/starters";

export const listAccountStarters = createRoute({
  method: "get",
  path: STARTERS,
  summary: "The Account's common templates: Starters in every Workspace's New email gallery",
  request: { params: accountParam },
  responses: {
    200: json("Newest first.", z.object({ starters: z.array(Starter) })),
    404: notFound,
  },
});

export const saveAccountStarter = createRoute({
  method: "post",
  path: STARTERS,
  summary: "Save a common Template's draft as a Starter for every Workspace's gallery",
  request: {
    params: accountParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .strictObject({ name: DisplayName, commonTemplate: z.uuid() })
            .openapi("SaveAccountStarterInput"),
        },
      },
    },
  },
  responses: { 201: json("The saved Starter.", Starter), 404: notFound },
});

export const deleteAccountStarter = createRoute({
  method: "delete",
  path: `${STARTERS}/{id}`,
  summary: "Take a common template out of every gallery. Emails made from it keep their copy",
  request: { params: accountParam.extend({ id: z.string() }) },
  responses: { 204: { description: "Removed." }, 404: notFound },
});

const keyParam = z.object({ key: TemplateKey });

export const useCommonVersion = createRoute({
  method: "post",
  path: "/v1/templates/{key}/common/use",
  summary:
    "Use the Account's email again (\"Use theirs\"): the copy's drafts become the Account's newest revision and it goes live at once (Managers)",
  request: { params: keyParam },
  responses: {
    200: json("The Template, `common` again.", Template),
    403: json("Not a Manager.", ErrorBody),
    404: json("No such Template, or it isn't a copy of a common Template.", ErrorBody),
    422: json("The Account's email doesn't pass the publish checks here.", ErrorBody),
  },
});

export const keepOwnVersion = createRoute({
  method: "post",
  path: "/v1/templates/{key}/common/keep",
  summary:
    "Keep the Workspace's own version (\"Keep mine\"): it's marked as based on the Account's newest revision, so it no longer says it was updated",
  request: { params: keyParam },
  responses: {
    200: json("The Template.", Template),
    404: json("No such Template, or it isn't a copy of a common Template.", ErrorBody),
    409: json(
      "`not_own`: the copy uses the Account's email, so there's nothing to keep.",
      ErrorBody,
    ),
  },
});

export const previewCommonVersion = createRoute({
  method: "get",
  path: "/v1/templates/{key}/common/preview",
  summary:
    "The Account's newest revision of the email as this Workspace would send it, to compare with its own version, in the language `locale` names (absent: the English)",
  request: { params: keyParam, query: z.object({ locale: Locale.optional() }) },
  responses: {
    200: json("The rendered email.", CommonPreview),
    404: json("No such Template, or it isn't a copy of a common Template.", ErrorBody),
    422: json("It doesn't compile with this Workspace's Layout and Theme.", ErrorBody),
  },
});

/** The Account's routes here: a signed-in person calls them without naming a Workspace. */
export const ACCOUNT_COMMON_ROUTES = [
  listCommonTemplates,
  createCommonTemplate,
  getCommonTemplate,
  renameCommonTemplate,
  setCommonTemplateDesign,
  setCommonTemplateDetails,
  setCommonTemplateText,
  clearCommonTemplateText,
  setCommonTemplateTranslation,
  clearCommonTemplateTranslation,
  removeCommonTemplateLanguage,
  lockCommonElement,
  unlockCommonElement,
  setCommonTemplateTargets,
  publishCommonTemplate,
  listCommonTemplateWorkspaces,
  retryCommonTemplateWorkspace,
  previewCommonTemplate,
  testCommonTemplate,
  deleteCommonTemplate,
  listAccountStarters,
  saveAccountStarter,
  deleteAccountStarter,
] as const;
