import { createRoute, z } from "@hono/zod-openapi";
import { AccountField } from "./account-fields.ts";
import { ErrorBody } from "./errors.ts";
import { isReservedName, RESERVED_NAME_MESSAGE } from "./names.ts";
import { THEME_FIELDS } from "./theme.ts";
import { WORKSPACE_DETAIL_FIELDS, WORKSPACE_GLOBAL } from "./workspace-details.ts";

/** Dotted, lowercase Template keys such as `booking.confirmed`. */
export const TemplateKey = z
  .string()
  .max(128)
  .regex(
    /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/,
    "Use a dotted lowercase key like booking.confirmed",
  )
  .refine((key) => !isReservedName(key), RESERVED_NAME_MESSAGE)
  .openapi({ example: "booking.confirmed" });

/**
 * A Template's key in words, for an email with no name of its own: `booking.confirmed` →
 * "Booking confirmed". The editor, the audit log and notifications all name one so.
 */
export function templateKeyInWords(key: string): string {
  const words = key.replace(/[._]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A new email's key from its name: "Spring sale!" → `spring_sale`, then `spring_sale_2` and on
 * while `taken` has it. A name with no letters gets `email`.
 */
export function templateKeyFromName(name: string, taken: ReadonlySet<string>): string {
  let base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, 100)
    .replace(/_+$/, "");
  if (!base) base = "email";
  if (!TemplateKey.safeParse(base).success) base = `${base}_email`;
  let key = base;
  for (let n = 2; taken.has(key) || !TemplateKey.safeParse(key).success; n += 1) {
    key = `${base}_${String(n)}`;
  }
  return key;
}

/**
 * Who defines a Template's schema and sample (its personal details): `code`, a developer's push
 * (`livery push`, the MCP tools), or `editor`, a person in the editor. A push takes a Template
 * over from the editor; the editor never writes the details of one pushed from code.
 */
export const TEMPLATE_SOURCES = ["editor", "code"] as const;
export const TemplateSource = z.enum(TEMPLATE_SOURCES).openapi({ example: "editor" });
export type TemplateSource = z.infer<typeof TemplateSource>;

/** A display name, as people type it: an email's or a Starter's. Trimmed, 1 to 100 characters. */
export const DisplayName = z
  .string()
  .trim()
  .min(1, "Give it a name")
  .max(100, "A name is at most 100 characters")
  .openapi({ example: "Welcome" });

/** A Starter's ID: a built-in one's name (`welcome`, `password_reset`), or a saved one's UUID. */
export const StarterId = z
  .string()
  .regex(/^[a-z0-9_-]{1,64}$/, "Use a Starter's ID, such as welcome")
  .openapi({ example: "welcome" });

export const TemplateDefinition = z
  .object({
    /** JSON Schema (draft 2020-12) converted from the developer's Zod schema. */
    schema: z.record(z.string(), z.unknown()),
    /** A valid example payload, used for previews and publish checks. */
    sample: z.record(z.string(), z.unknown()),
    /**
     * Absent: `code`. With `editor`, the write is refused (409 `defined_in_code`) for a Template
     * pushed from code.
     */
    source: TemplateSource.optional(),
    /** The email's display name, set when given; absent, it stays as it is. */
    name: DisplayName.optional(),
    /**
     * Only to create a Template ("New email"): its design, subject, preview text and Element
     * text start as this Starter's. Refused (409 `template_exists`) when the key is taken.
     */
    starter: StarterId.optional(),
  })
  .openapi("TemplateDefinition");

/**
 * How a Workspace's copy of a common Template stands (docs/adr/0060): `common` uses the
 * Account's published revision as it is, and takes each new one at once; `own` is the
 * Workspace's own version, made by changing it, which new revisions never overwrite.
 */
export const COMMON_MODES = ["common", "own"] as const;
export const CommonMode = z.enum(COMMON_MODES).openapi({ example: "common" });
export type CommonMode = z.infer<typeof CommonMode>;

/** A Template that is a Workspace's copy of its Account's common Template. */
export const CommonCopy = z
  .object({
    /** The common Template's ID. */
    id: z.uuid(),
    /** The Account's name: "Using Elevated Living's email". */
    account: z.string(),
    mode: CommonMode,
    /** The Account's revision this copy was made from, or last kept ("Keep mine"). */
    basedOnRevision: z.number().int().nonnegative(),
    /** The Account's newest published revision. */
    revision: z.number().int().nonnegative(),
    /** An `own` copy whose revision is older than the Account's: "Updated by <Account>". */
    updated: z.boolean(),
    /**
     * The Elements the Account Locked in its newest revision, by ID: the Workspace can't change,
     * move or remove them, or what they hold, and they're sent as the Account has them
     * (docs/adr/0067).
     */
    locked: z.array(z.string()),
    /**
     * The languages besides English the Account wrote its newest revision in, as locales: the
     * Account's to add and remove, not the Workspace's. Empty for an email in English alone.
     */
    languages: z.array(z.string()),
  })
  .openapi("CommonCopy");

export type CommonCopy = z.infer<typeof CommonCopy>;

export const Template = z
  .object({
    key: TemplateKey,
    schema: z.record(z.string(), z.unknown()),
    sample: z.record(z.string(), z.unknown()),
    /** What people call it in the editor; null shows the key as words ("Booking confirmed"). */
    name: z.string().nullable(),
    source: TemplateSource,
    /**
     * Only people publish changes to a critical Template (such as a password reset), never a CLI
     * key. Set with `PUT /v1/templates/{key}/critical`; a push leaves it as it is.
     */
    critical: z.boolean(),
    /** Set when it's the Workspace's copy of a common Template; null for its own emails. */
    common: CommonCopy.nullable(),
  })
  .openapi("Template");

/**
 * A Template as a read answers it: with its Account's fields, which every email of the Account
 * has beside its own. They are kept apart from `schema`, so writing a schema back never copies
 * them in.
 */
export const TemplateWithAccountFields = Template.extend({
  accountFields: z.array(AccountField),
}).openapi("TemplateWithAccountFields");

const keyParam = z.object({ key: TemplateKey });

/** A Slot that reads variables a push would remove from its Template's schema. */
export const SlotUsingVariables = z
  .object({
    template: TemplateKey,
    slot: z.string(),
    locale: z.string(),
    /** True for a Shared Slot the Template reads, having no Slot of that name of its own. */
    shared: z.literal(true).optional(),
    /** The removed variable paths it reads, such as `firstName` or `booking.date`. Sorted. */
    variables: z.array(z.string()),
  })
  .openapi("SlotUsingVariables");

/**
 * A push refused because it removes or renames variables that Slots still read, in their drafts
 * or in the published Version. `slots` lists each one; nothing was stored.
 */
export const VariablesInUse = z
  .object({
    error: z.object({
      code: z.literal("variables_in_use"),
      message: z.string(),
      slots: z.array(SlotUsingVariables),
    }),
  })
  .openapi("VariablesInUse");

export const pushTemplate = createRoute({
  method: "put",
  path: "/v1/templates/{key}",
  summary:
    "Create or replace a Template definition: `livery push`, and the editor's New email and personal details",
  request: {
    params: keyParam,
    body: { required: true, content: { "application/json": { schema: TemplateDefinition } } },
  },
  responses: {
    200: {
      description: "The stored Template.",
      content: { "application/json": { schema: Template } },
    },
    400: {
      description:
        "`invalid_sample`: the sample payload doesn't match the schema; the message names each mismatch. Nothing was stored.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "`not_found`: no such Starter in this Workspace. Nothing was stored.",
      content: { "application/json": { schema: ErrorBody } },
    },
    409: {
      description:
        "`variables_in_use`: the new schema drops variables that Slots still use. From the editor, `defined_in_code`: the Template was pushed from code. With a Starter, `template_exists`: the key is taken. `account_field`: the schema declares the key of one of the Account's fields (from the editor, whatever its type; from code, as another type than the field's). `template_limit_reached`: the key is new and the Account has as many emails as its plan allows (docs/adr/0116). Nothing was stored.",
      content: { "application/json": { schema: z.union([VariablesInUse, ErrorBody]) } },
    },
  },
});

/** Renames an email in the editor: its display name, never its key. */
export const renameTemplate = createRoute({
  method: "put",
  path: "/v1/templates/{key}/name",
  summary: "Rename an email: its display name in the editor (the key stays)",
  request: {
    params: keyParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({ name: DisplayName }).openapi("RenameTemplateInput"),
        },
      },
    },
  },
  responses: {
    200: { description: "The Template.", content: { "application/json": { schema: Template } } },
    404: {
      description: "No such Template in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const getTemplate = createRoute({
  method: "get",
  path: "/v1/templates/{key}",
  summary: "Read a Template definition, with its Account's fields",
  request: { params: keyParam },
  responses: {
    200: {
      description: "The Template, and its Account's fields in `accountFields`.",
      content: { "application/json": { schema: TemplateWithAccountFields } },
    },
    404: {
      description: "No such Template in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const listTemplates = createRoute({
  method: "get",
  path: "/v1/templates",
  summary: "Every Template definition in the Workspace, by key",
  responses: {
    200: {
      description:
        "Every Template, sorted by key, and the Account's fields (every email's, beside its own) in `accountFields`.",
      content: {
        "application/json": {
          schema: z.object({
            templates: z.array(Template),
            accountFields: z.array(AccountField),
          }),
        },
      },
    },
  },
});

export const setTemplateCritical = createRoute({
  method: "put",
  path: "/v1/templates/{key}/critical",
  summary:
    "Flag a Template critical, or not: only people publish changes to it (Managers, signed in)",
  request: {
    params: keyParam,
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ critical: z.boolean() }) } },
    },
  },
  responses: {
    200: { description: "The Template.", content: { "application/json": { schema: Template } } },
    403: {
      description: "Not a Manager, or an API key.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such Template in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

/**
 * Sets one Template's drafts back to the published Version's (or, with `version`, an earlier
 * Version's, to restore it): its Slots and Body design. Shared Slots, the Theme and the Layout
 * stay as they are, as does the Template's definition (never a draft). With nothing published, the Template's drafts are
 * removed. It only changes drafts: nothing is published.
 */
export const discardTemplateDrafts = createRoute({
  method: "post",
  path: "/v1/templates/{key}/discard",
  summary: "Set one Template's drafts back to what's live, or to a Version's (Managers)",
  request: {
    params: keyParam,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: z
            .strictObject({
              /** The Version to restore the Template's drafts from; the published one if absent. */
              version: z.number().int().positive().optional(),
            })
            .openapi("DiscardTemplateDraftsInput"),
        },
      },
    },
  },
  responses: {
    200: {
      description: "The draft paths set back, such as `templates/welcome/slots/body/en-US`.",
      content: {
        "application/json": {
          schema: z
            .object({ template: TemplateKey, reset: z.array(z.string()) })
            .openapi("DiscardedTemplateDrafts"),
        },
      },
    },
    403: {
      description: "Not a Manager.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such Template, or no such Version, in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

/**
 * Deletes a Template made in the editor, and every draft of it. A live one stays
 * in the published bundle until the next publish of anything, which leaves it out (docs/adr/0064):
 * only a Manager deletes one. A Template pushed from code, or an Account's common Template's copy,
 * isn't the editor's to delete.
 */
export const deleteTemplate = createRoute({
  method: "delete",
  path: "/v1/templates/{key}",
  summary: "Delete an email made in the editor (a live one leaves the bundle at the next publish)",
  request: { params: keyParam },
  responses: {
    200: {
      description: "Deleted. `live`: it's still in the published bundle until the next publish.",
      content: {
        "application/json": {
          schema: z.object({ template: TemplateKey, live: z.boolean() }).openapi("DeletedTemplate"),
        },
      },
    },
    403: {
      description: "It's live, and only a Manager deletes a live email.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such Template in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
    409: {
      description:
        "`defined_in_code`: pushed by your developers, it's removed in their code. `common_email`: it's the Account's common email, which the Account stops sending here.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export type TemplateKey = z.infer<typeof TemplateKey>;
export type TemplateDefinition = z.infer<typeof TemplateDefinition>;
export type Template = z.infer<typeof Template>;
export type TemplateWithAccountFields = z.infer<typeof TemplateWithAccountFields>;
export type SlotUsingVariables = z.infer<typeof SlotUsingVariables>;
export type VariablesInUse = z.infer<typeof VariablesInUse>;

/**
 * The variables a Template's JSON Schema declares, as the Liquid paths a Slot can print:
 * `firstName`, `booking.date`. Objects with `properties` are walked; anything else (strings,
 * numbers, arrays, free-form objects) is one variable.
 */
export function schemaVariables(schema: Record<string, unknown>): string[] {
  const paths: string[] = [];
  walk(schema, "");
  return paths;

  function walk(node: unknown, path: string): void {
    const properties = isObject(node) && isObject(node.properties) ? node.properties : undefined;
    if (!properties) {
      if (path) paths.push(path);
      return;
    }
    for (const [name, child] of Object.entries(properties)) {
      walk(child, path ? `${path}.${name}` : name);
    }
  }
}

/**
 * What every Slot can read besides its payload and the Workspace details: the resolved Theme's
 * fields. A payload's own top-level `theme` wins over these.
 */
export const BUILT_IN_VARIABLES: Readonly<Record<"theme", readonly string[]>> = {
  theme: THEME_FIELDS,
};

/** Whether a schema declares `name` at its top level, so the payload's value is the one read. */
function schemaOwns(schema: unknown, name: string): boolean {
  return isObject(schema) && isObject(schema.properties) && Object.hasOwn(schema.properties, name);
}

/**
 * The built-in variables a Template's Slots can read as Liquid paths (`theme.primaryColor`,
 * `workspace.phone`), leaving out a name its schema declares itself. `details` are the
 * Workspace's detail keys: the fixed ones, then any its Account added.
 */
export function builtInVariables(
  schema: Record<string, unknown>,
  details: readonly string[] = WORKSPACE_DETAIL_FIELDS,
): string[] {
  return Object.entries({ ...BUILT_IN_VARIABLES, [WORKSPACE_GLOBAL]: details }).flatMap(
    ([name, fields]) => (schemaOwns(schema, name) ? [] : fields.map((field) => `${name}.${field}`)),
  );
}

/**
 * Every variable a Template's Slots can read, for the variable pickers: its schema's
 * (`schemaVariables`), then the built-in variables it doesn't replace (`builtInVariables`).
 */
export function templateVariables(
  schema: Record<string, unknown>,
  details?: readonly string[],
): string[] {
  return [...schemaVariables(schema), ...builtInVariables(schema, details)];
}

/**
 * Whether a Slot's variable path is a built-in variable the Template's Slots can read: true or
 * false when the path starts at `theme` or `workspace` and the schema doesn't declare that name
 * itself (`theme.primaryColor` is one, `theme.phone` isn't), undefined when the path is the
 * payload's to judge. Any `workspace.<key>` is one: which fields a Workspace has is its Account's
 * data, and one it doesn't have prints nothing (docs/adr/0056).
 */
export function builtInVariableDeclared(
  schema: unknown,
  path: readonly (string | number)[],
): boolean | undefined {
  const [name, field] = path;
  if (name !== "theme" && name !== WORKSPACE_GLOBAL) return undefined;
  if (schemaOwns(schema, name)) return undefined;
  if (name === WORKSPACE_GLOBAL) return path.length <= 2;
  return field === undefined || BUILT_IN_VARIABLES[name].includes(String(field));
}

/**
 * A list a Template's schema declares (an array), which a repeat Element can go over: its path,
 * its items' fields as paths from the item (`name`, `price.amount`; none when the items aren't
 * objects with properties), and the lists among those fields.
 */
export interface ListVariable {
  path: string;
  fields: string[];
  lists: ListVariable[];
}

export const ListVariable: z.ZodType<ListVariable> = z
  .lazy(() =>
    z.object({ path: z.string(), fields: z.array(z.string()), lists: z.array(ListVariable) }),
  )
  .openapi("ListVariable");

/** The lists among a schema's variables (`schemaVariables`): the arrays, by path. */
export function schemaLists(schema: Record<string, unknown>): ListVariable[] {
  const lists: ListVariable[] = [];
  walk(schema, "");
  return lists;

  function walk(node: unknown, path: string): void {
    if (!isObject(node)) return;
    if (path && isArraySchema(node)) {
      const items = isObject(node.items) ? node.items : {};
      lists.push({
        path,
        fields: isObject(items.properties) ? schemaVariables(items) : [],
        lists: schemaLists(items),
      });
      return;
    }
    if (!isObject(node.properties)) return;
    for (const [name, child] of Object.entries(node.properties)) {
      walk(child, path ? `${path}.${name}` : name);
    }
  }
}

function isArraySchema(node: Record<string, unknown>): boolean {
  const { type } = node;
  return type === "array" || (Array.isArray(type) && type.includes("array"));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
