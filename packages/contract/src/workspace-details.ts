import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * Workspace details (docs/adr/0056): the Workspace's name, address, phone, email and website,
 * plus the fields its Account adds, which every Slot reads as `workspace.<key>`. The name is the
 * Workspace's own; the rest are stored per Workspace. Like every draft, they reach recipients
 * when the Workspace next publishes.
 */
export const WORKSPACE_DETAIL_FIELDS = ["name", "address", "phone", "email", "website"] as const;
export type WorkspaceDetailField = (typeof WORKSPACE_DETAIL_FIELDS)[number];

/** What a detail holds, which says how the editor asks for it and what the API accepts. */
export const DETAIL_TYPES = ["text", "phone", "email", "link", "number", "date"] as const;
export type DetailType = (typeof DETAIL_TYPES)[number];

/** The fixed details, in the order the editor lists them. */
export const FIXED_DETAILS: readonly {
  key: WorkspaceDetailField;
  label: string;
  type: DetailType;
}[] = [
  { key: "name", label: "Name", type: "text" },
  { key: "address", label: "Address", type: "text" },
  { key: "phone", label: "Phone", type: "phone" },
  { key: "email", label: "Email", type: "email" },
  { key: "website", label: "Website", type: "link" },
];

/** The global Slots read Workspace details under: `{{ workspace.phone }}`. */
export const WORKSPACE_GLOBAL = "workspace";

/** How long a detail's value may be. */
export const DETAIL_VALUE_MAX = 500;

/** How many fields one Account may add. */
export const DETAIL_FIELDS_MAX = 50;

/** A Liquid name: a letter, then letters and digits. */
const DETAIL_KEY = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

export const DetailKey = z.string().regex(DETAIL_KEY, "A letter, then letters and digits");

export const DetailField = z
  .object({
    /** What Slots read: `workspace.<key>`. */
    key: DetailKey,
    /** What people call it: "Office hours". */
    label: z.string(),
    type: z.enum(DETAIL_TYPES),
    /** One the Account added, rather than one every Workspace has. */
    custom: z.boolean(),
  })
  .openapi("DetailField");

export const WorkspaceDetails = z
  .object({
    /** The fixed fields, then the Account's own, oldest first. */
    fields: z.array(DetailField),
    /** Each field's value, "" for one not filled in. */
    values: z.record(z.string(), z.string()),
  })
  .openapi("WorkspaceDetails");

export const NewDetailField = z
  .strictObject({
    label: z.string().trim().min(1).max(60),
    type: z.enum(DETAIL_TYPES).default("text"),
  })
  .openapi("NewDetailField");

/**
 * The key a new field's label gives: its words in camel case (`Office hours` → `officeHours`),
 * ASCII only, starting with a letter. Numbered when `taken` has it already (`officeHours2`).
 */
export function detailKeyOf(label: string, taken: ReadonlySet<string>): string {
  const words = label
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word, index) =>
      index === 0
        ? word.charAt(0).toLowerCase() + word.slice(1)
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join("");
  const base = (/^[A-Za-z]/.test(words) ? words : `field${words}`).slice(0, 60);
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}${String(n)}`;
  return key;
}

/**
 * A value as stored, or why it can't be: trimmed, on one line, and the shape its type asks for.
 * A link without a scheme gets `https://`. An empty value clears the detail.
 */
export function detailValue(
  type: DetailType,
  raw: string,
): { value: string } | { problem: string } {
  const value = raw.replaceAll(/\s+/g, " ").trim();
  if (value === "") return { value };
  if (value.length > DETAIL_VALUE_MAX) {
    return { problem: `is longer than ${String(DETAIL_VALUE_MAX)} characters` };
  }
  switch (type) {
    case "email":
      return z.email().safeParse(value).success
        ? { value }
        : { problem: "isn't an email address like hello@example.com" };
    case "link": {
      const url = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
      const parsed = URL.canParse(url) ? new URL(url) : undefined;
      return parsed &&
        ["http:", "https:"].includes(parsed.protocol) &&
        parsed.hostname.includes(".")
        ? { value: url }
        : { problem: "isn't a web address like example.com" };
    }
    case "number":
      return /^-?\d+(\.\d+)?$/.test(value.replaceAll(",", ""))
        ? { value }
        : { problem: "isn't a number" };
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
        ? { value }
        : { problem: "isn't a date like 2026-01-31" };
    default:
      return { value };
  }
}

const errors = {
  400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "Not allowed to change them.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

export const getWorkspaceDetails = createRoute({
  method: "get",
  path: "/v1/details",
  summary: "The Workspace's details, which every Slot reads as `workspace.<key>`",
  responses: {
    200: {
      description: "The fields and their values.",
      content: { "application/json": { schema: WorkspaceDetails } },
    },
  },
});

export const updateWorkspaceDetails = createRoute({
  method: "patch",
  path: "/v1/details",
  summary:
    "Change some of the Workspace's details; an empty value clears one, and `name` renames the Workspace (Managers, signed in). Recipients see them from the next publish",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({ values: z.record(z.string(), z.string().max(2000)) }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "The details after the change.",
      content: { "application/json": { schema: WorkspaceDetails } },
    },
    ...errors,
  },
});

const accountParam = z.object({ accountId: z.string() });

export const listDetailFields = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/detail-fields",
  summary:
    "The fields the Account added to every Workspace's details, oldest first (Owners and Admins of the Account, signed in)",
  request: { params: accountParam },
  responses: {
    200: {
      description: "The Account's added fields.",
      content: { "application/json": { schema: z.object({ fields: z.array(DetailField) }) } },
    },
    404: {
      description: "No such Account.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const createDetailField = createRoute({
  method: "post",
  path: "/v1/accounts/{accountId}/detail-fields",
  summary:
    "Add a field to every Workspace's details: its key comes from the label (Owners and Admins of the Account, signed in)",
  request: {
    params: accountParam,
    body: { required: true, content: { "application/json": { schema: NewDetailField } } },
  },
  responses: {
    201: {
      description: "The new field.",
      content: { "application/json": { schema: DetailField } },
    },
    404: {
      description: "No such Account.",
      content: { "application/json": { schema: ErrorBody } },
    },
    409: {
      description: "The Account has as many fields as it may.",
      content: { "application/json": { schema: ErrorBody } },
    },
    ...errors,
  },
});

export const deleteDetailField = createRoute({
  method: "delete",
  path: "/v1/accounts/{accountId}/detail-fields/{key}",
  summary:
    "Remove a field the Account added. Emails that show it print nothing there from each Workspace's next publish (Owners and Admins of the Account, signed in)",
  request: { params: accountParam.extend({ key: z.string() }) },
  responses: {
    204: { description: "Removed." },
    404: {
      description: "No such Account or field.",
      content: { "application/json": { schema: ErrorBody } },
    },
    ...errors,
  },
});

export type DetailField = z.infer<typeof DetailField>;
export type WorkspaceDetails = z.infer<typeof WorkspaceDetails>;
export type NewDetailField = z.infer<typeof NewDetailField>;
