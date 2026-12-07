import { createRoute, z } from "@hono/zod-openapi";
import {
  EMAIL_DETAIL_TYPES,
  emailDetailExampleProblem,
  RESERVED_VARIABLE_NAMES,
  type EmailDetail,
} from "./email-details.ts";
import { ErrorBody } from "./errors.ts";

/**
 * Account fields: values an Account's app sends with every email, defined once on the Account (a
 * name, a type, an example and a key) and offered in every email of every Workspace of it,
 * common emails included. Its Owners and Admins, and its developer key, add, change and remove
 * them; any Member of one of its Workspaces reads them. A field's key never changes once it's
 * made: the app sends values by it. The types and their schema shapes are an email's own fields'
 * (`email-details.ts`).
 */

/** The longest key a field may have. */
export const ACCOUNT_FIELD_KEY_MAX = 60;

/** A typed key: a letter, then letters, digits and underscores, 60 at most. */
export const ACCOUNT_FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;

const KEY_RULE = "A key starts with a letter, then letters, digits or underscores (60 at most)";

/** Why a typed key can't be an Account field's, or undefined when it can. */
export function accountFieldKeyProblem(key: string): string | undefined {
  if (!ACCOUNT_FIELD_KEY.test(key)) return KEY_RULE;
  if (RESERVED_VARIABLE_NAMES.has(key)) return `"${key}" is Livery's own: choose another key`;
  return undefined;
}

/**
 * Why a field's example can't be saved, or undefined when it can: it must be of the field's
 * type, and a number, date or link field must have one. Every email of the Account may print the
 * field, and previews, test sends and publish checks print its example there; a text field with
 * none prints nothing, but a number, date or link has no "nothing" to print.
 */
export function accountFieldExampleProblem(
  field: Pick<EmailDetail, "type" | "example">,
): string | undefined {
  if (field.type !== "text" && field.example.trim() === "") return "Add an example";
  return emailDetailExampleProblem({ key: "", name: "", ...field });
}

export const AccountField = z
  .object({
    /** What the app sends it as, and the email's text reads: `move_out_date`. Never changes. */
    key: z.string(),
    /** What people call it: "Move-out date". */
    name: z.string(),
    type: z.enum(EMAIL_DETAIL_TYPES),
    /** What previews, test sends and publish checks show; "" for none. */
    example: z.string(),
  })
  .openapi("AccountField");

const FieldName = z.string().trim().min(1, "Give it a name").max(60, "60 characters at most");
const FieldExample = z.string().max(500, "500 characters at most");

export const NewAccountField = z
  .strictObject({
    name: FieldName,
    type: z.enum(EMAIL_DETAIL_TYPES).default("text"),
    example: FieldExample.default(""),
    /** The key the app sends it by; absent, it's made from the name (`Move-out date` → `moveOutDate`). */
    key: z.string().max(ACCOUNT_FIELD_KEY_MAX, KEY_RULE).optional(),
  })
  .openapi("NewAccountField");

/** A change to a field: its name, type or example. Its key never changes. */
export const AccountFieldChange = z
  .strictObject({
    name: FieldName.optional(),
    /** Only while no email, Starter or section uses the field (409 `field_in_use`). */
    type: z.enum(EMAIL_DETAIL_TYPES).optional(),
    example: FieldExample.optional(),
  })
  .openapi("AccountFieldChange");

/**
 * One place that uses an Account field, or declares its key as its own: an email (`email`, its
 * name, or null for the code around every email of the Workspace), a saved Starter (`starter`,
 * the editor's "template"), a Saved section (`section`) or a common email (`common`). `workspace`
 * is the Workspace's name, or the Account's for its own Starters, sections and common emails.
 */
export const AccountFieldUse = z
  .object({
    workspace: z.string(),
    email: z.string().nullable(),
    where: z.enum(["email", "starter", "section", "common"]),
    /**
     * For a common email whose English doesn't use the field: the other languages whose text
     * does, as locales. Absent wherever the English uses it too.
     */
    languages: z.array(z.string()).optional(),
  })
  .openapi("AccountFieldUse");

/**
 * A change refused because emails use the field (a type change, a removal), or because emails
 * declare its key as their own (adding it). `uses` names each place; nothing was stored.
 */
export const AccountFieldInUse = z
  .object({
    error: z.object({
      code: z.literal("field_in_use"),
      message: z.string(),
      uses: z.array(AccountFieldUse),
    }),
  })
  .openapi("AccountFieldInUse");

const ACCOUNT_FIELDS = "/v1/accounts/{accountId}/fields";
const accountParam = z.object({ accountId: z.string() });
const keyParam = accountParam.extend({ key: z.string() });

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const notFound = json("No such Account, or no such field in it.", ErrorBody);
const forbidden = json("Not an Owner or Admin of the Account.", ErrorBody);

export const listAccountFields = createRoute({
  method: "get",
  path: ACCOUNT_FIELDS,
  summary: "The Account's fields, which every email of every Workspace of it can use, in order",
  request: { params: accountParam },
  responses: {
    200: json("Every Account field.", z.object({ fields: z.array(AccountField) })),
    404: notFound,
  },
});

export const createAccountField = createRoute({
  method: "post",
  path: ACCOUNT_FIELDS,
  summary:
    "Add a field every email of the Account can use, with a typed key or one made from its name (Owners and Admins, signed in, or the Account's developer key)",
  request: {
    params: accountParam,
    body: { required: true, content: { "application/json": { schema: NewAccountField } } },
  },
  responses: {
    201: json("The new field.", AccountField),
    400: json(
      "`invalid_key`: the typed key isn't one a field may have. `invalid_sample`: the example isn't of the field's type, or a number, date or link field has none.",
      ErrorBody,
    ),
    403: forbidden,
    404: notFound,
    409: json(
      "`field_exists`: the Account has a field with that key. `field_in_use`: an email made in the editor has a field of its own with that key, or one pushed from code has it as another type.",
      z.union([AccountFieldInUse, ErrorBody]),
    ),
  },
});

export const updateAccountField = createRoute({
  method: "patch",
  path: `${ACCOUNT_FIELDS}/{key}`,
  summary:
    "Rename a field, or change its example or type: every email has the change at once. The key stays",
  request: {
    params: keyParam,
    body: { required: true, content: { "application/json": { schema: AccountFieldChange } } },
  },
  responses: {
    200: json("The field as it is now.", AccountField),
    400: json(
      "`invalid_sample`: the example isn't of the field's type, or a change of type or example leaves a number, date or link field with none.",
      ErrorBody,
    ),
    403: forbidden,
    404: notFound,
    409: json(
      "`field_in_use`: a type change while an email, Starter or section uses the field.",
      AccountFieldInUse,
    ),
  },
});

export const deleteAccountField = createRoute({
  method: "delete",
  path: `${ACCOUNT_FIELDS}/{key}`,
  summary:
    "Remove a field no email uses: in the drafts or live in any Workspace, common emails, Starters and sections included",
  request: { params: keyParam },
  responses: {
    204: { description: "Removed." },
    403: forbidden,
    404: notFound,
    409: json("`field_in_use`: an email, Starter or section uses the field.", AccountFieldInUse),
  },
});

export const workspaceAccountFields = createRoute({
  method: "get",
  path: "/v1/account-fields",
  summary: "The fields the Workspace's Account defines for every email, with the Account's name",
  responses: {
    200: json(
      "The Account's name and its fields, in order.",
      z
        .object({ account: z.string(), fields: z.array(AccountField) })
        .openapi("WorkspaceAccountFields"),
    ),
  },
});

/** The Account field routes, which a signed-in person or the Account's key calls naming no Workspace. */
export const ACCOUNT_FIELD_ROUTES = [
  listAccountFields,
  createAccountField,
  updateAccountField,
  deleteAccountField,
] as const;

export type AccountField = z.infer<typeof AccountField>;
export type NewAccountField = z.infer<typeof NewAccountField>;
export type AccountFieldChange = z.infer<typeof AccountFieldChange>;
export type AccountFieldUse = z.infer<typeof AccountFieldUse>;
export type AccountFieldInUse = z.infer<typeof AccountFieldInUse>;
export type WorkspaceAccountFields = { account: string; fields: AccountField[] };
