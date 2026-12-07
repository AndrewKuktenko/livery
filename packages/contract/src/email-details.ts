/**
 * Details (GLOSSARY): the variables of an email made in the editor, as a person sees
 * them (a name, a type and an example value), and the Template schema and sample they're
 * written as. Each detail's key (`firstName`) is made from its name when it's added and kept
 * after: renaming a detail changes its `title`, so the text that prints it never breaks. The
 * editor's Details dialog and the MCP tools (`set_details`) both write them through this one
 * rule, so an email's details read the same whoever set them. (A Workspace's own details, such
 * as its phone, are `workspace-details.ts`.)
 */

export const EMAIL_DETAIL_TYPES = ["text", "number", "date", "link"] as const;
export type EmailDetailType = (typeof EMAIL_DETAIL_TYPES)[number];

/** What each type is called, and what its example looks like. */
export const EMAIL_DETAIL_TYPE_NAMES: Record<EmailDetailType, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  link: "Link",
};

export interface EmailDetail {
  /** The variable's name in the email's text; empty until the detail is first saved. */
  key: string;
  name: string;
  type: EmailDetailType;
  /** The example, as typed: what the preview and test emails show. */
  example: string;
}

/**
 * Names the editor's own variables use: a detail named so gets another key, and no Account
 * field may have one as its key.
 */
export const RESERVED_VARIABLE_NAMES: ReadonlySet<string> = new Set([
  "theme",
  "workspace",
  "item",
  "forloop",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A schema property's type as a detail's, or undefined for a list or an object. */
function typeOf(property: Record<string, unknown>): EmailDetailType | undefined {
  const { type, format } = property;
  if (type === "number" || type === "integer") return "number";
  if (type !== "string" && type !== undefined) return undefined;
  if (format === "date") return "date";
  if (format === "uri" || format === "url") return "link";
  return "text";
}

/** A variable's key in words: `firstName` → "First name". */
function words(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The details a Template's schema and sample declare, in their order. A property that isn't a
 * plain value (a list, an object) shows as text, its example as the sample has it.
 */
export function emailDetailsOf(
  schema: Record<string, unknown>,
  sample: Record<string, unknown>,
): EmailDetail[] {
  const properties = isObject(schema.properties) ? schema.properties : {};
  return Object.entries(properties).map(([key, property]) => {
    const node = isObject(property) ? property : {};
    return {
      key,
      name: typeof node.title === "string" && node.title.trim() ? node.title : words(key),
      type: typeOf(node) ?? "text",
      example: exampleText(sample[key]),
    };
  });
}

/**
 * The properties of a Template's schema that aren't a plain detail (a list, an object), with
 * their sample values: the dialog doesn't edit them, and saving it keeps them as they are, so a
 * Repeat over a list goes on working.
 */
export function keptEmailProperties(
  schema: Record<string, unknown>,
  sample: Record<string, unknown>,
): { properties: Record<string, unknown>; sample: Record<string, unknown> } {
  const all = isObject(schema.properties) ? schema.properties : {};
  const properties: Record<string, unknown> = {};
  const kept: Record<string, unknown> = {};
  for (const [key, property] of Object.entries(all)) {
    if (typeOf(isObject(property) ? property : {}) !== undefined) continue;
    properties[key] = property;
    if (Object.hasOwn(sample, key)) kept[key] = sample[key];
  }
  return { properties, sample: kept };
}

/** A sample value as its example field shows it. */
function exampleText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return value === undefined || value === null ? "" : JSON.stringify(value);
}

/** Each detail's name by its key, for the variable picker and the chips (`setVariableNames`). */
export function emailDetailNames(schema: Record<string, unknown>): Map<string, string> {
  const properties = isObject(schema.properties) ? schema.properties : {};
  const names = new Map<string, string>();
  for (const [key, property] of Object.entries(properties)) {
    if (isObject(property) && typeof property.title === "string" && property.title.trim()) {
      names.set(key, property.title.trim());
    }
  }
  return names;
}

/**
 * The keys of the schema's date fields (`format: "date"`): the editor puts each in as a date
 * people read (`{{ key | format_date: "long" }}`, docs/adr/0111).
 */
export function emailDateFields(schema: Record<string, unknown>): Set<string> {
  const properties = isObject(schema.properties) ? schema.properties : {};
  return new Set(
    Object.entries(properties).flatMap(([key, property]) =>
      isObject(property) && typeOf(property) === "date" ? [key] : [],
    ),
  );
}

/** A new detail's key from its name: "First name" → `firstName`, unique among `taken`. */
export function emailDetailKey(name: string, taken: ReadonlySet<string>): string {
  const parts = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  let base = parts
    .map((part, index) =>
      index === 0 ? part.toLowerCase() : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase(),
    )
    .join("")
    .replace(/^[0-9]+/, "")
    .slice(0, 60);
  if (!base) base = "detail";
  if (RESERVED_VARIABLE_NAMES.has(base)) base = `${base}Detail`;
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}${String(n)}`;
  return key;
}

/** Why a detail's example can't be saved as its type, or undefined when it can. */
export function emailDetailExampleProblem(detail: EmailDetail): string | undefined {
  const example = detail.example.trim();
  if (example === "") return undefined;
  if (detail.type === "number" && !Number.isFinite(Number(example))) return "Use a number";
  if (detail.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(example)) return "Pick a date";
  if (detail.type === "link" && !/^(https?:\/\/|mailto:|tel:)\S+$/i.test(example)) {
    return "Use a full link, starting https://";
  }
  return undefined;
}

/**
 * The schema and sample a list of details is written as. Every detail has a key by now
 * (`withEmailDetailKeys`); an empty example leaves the detail out of the sample.
 */
export function emailDetailsDefinition(details: readonly EmailDetail[]): {
  schema: Record<string, unknown>;
  sample: Record<string, unknown>;
} {
  const properties: Record<string, unknown> = {};
  const sample: Record<string, unknown> = {};
  for (const detail of details) {
    const title = detail.name.trim();
    properties[detail.key] =
      detail.type === "number"
        ? { type: "number", title }
        : detail.type === "date"
          ? { type: "string", format: "date", title }
          : detail.type === "link"
            ? { type: "string", format: "uri", title }
            : { type: "string", title };
    const example = detail.example.trim();
    if (example === "" && detail.type !== "text") continue;
    sample[detail.key] =
      detail.type === "number"
        ? Number(example)
        : detail.type === "text"
          ? detail.example
          : example;
  }
  return { schema: { type: "object", properties }, sample };
}

/**
 * The details with a key each: a new one's made from its name, unique among the rest and the
 * `reserved` keys (the schema's lists and objects, kept as they are).
 */
export function withEmailDetailKeys(
  details: readonly EmailDetail[],
  reserved: Iterable<string> = [],
): EmailDetail[] {
  const taken = new Set([
    ...reserved,
    ...details.flatMap((detail) => (detail.key ? [detail.key] : [])),
  ]);
  return details.map((detail) => {
    if (detail.key) return detail;
    const key = emailDetailKey(detail.name, taken);
    taken.add(key);
    return { ...detail, key };
  });
}
