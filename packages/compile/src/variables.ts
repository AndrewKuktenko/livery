import { builtInVariableDeclared } from "@livery/contract";
import type { VariablePath } from "@livery/render";

/**
 * Whether a JSON Schema declares a payload path. Where the schema doesn't list properties (an
 * array's `size`, a free-form object, an `anyOf`), anything counts as declared: the schema says
 * nothing against it.
 */
export function schemaDeclares(schema: unknown, path: VariablePath): boolean {
  let node = schema;
  for (const segment of path) {
    if (!isObject(node)) return true;
    if (typeof segment === "number") {
      node = node.items;
      continue;
    }
    const properties = node.properties;
    if (!isObject(properties)) return true;
    if (!Object.hasOwn(properties, segment)) return false;
    node = properties[segment];
  }
  return true;
}

/**
 * Whether a Slot can read `path`: a built-in variable Livery passes (`theme.footer`, `workspace.phone`),
 * unless the schema declares that top-level name itself, else a payload path the schema declares.
 */
export function slotCanRead(schema: unknown, path: VariablePath): boolean {
  return builtInVariableDeclared(schema, path) ?? schemaDeclares(schema, path);
}

/** `["booking", "items", 0, "name"]` → `booking.items[0].name`. */
export function formatVariablePath(path: VariablePath): string {
  return path
    .map((segment, index) =>
      typeof segment === "number" ? `[${segment}]` : index === 0 ? segment : `.${segment}`,
    )
    .join("");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
