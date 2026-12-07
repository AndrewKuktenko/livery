import { FIXED_DETAILS, WORKSPACE_GLOBAL, type WorkspaceDetails } from "@livery/contract";

/** What the editor calls the Workspace details (docs/adr/0056): a page, a publish part. */
export const WORKSPACE_DETAILS = "Workspace fields";

/** The fixed fields, before the Workspace's details have loaded. */
const FIXED: WorkspaceDetails = {
  fields: FIXED_DETAILS.map((field) => ({ ...field, custom: false })),
  values: {},
};

/**
 * The details of the Workspace being shown: the shell sets them before its pages render
 * (workspace-shell.tsx), so the variable pickers list every field,
 * chips name a field by its label, and previews of a chip show its value.
 */
let current: WorkspaceDetails = FIXED;

export function setWorkspaceDetails(details: WorkspaceDetails | undefined): void {
  current = details ?? FIXED;
}

/** Every field's key, fixed ones first: what a picker offers as `workspace.<key>`. */
export function detailKeys(): string[] {
  return current.fields.map((field) => field.key);
}

/** A field's label ("Office hours") for `workspace.<key>`, or undefined for any other path. */
export function detailLabel(path: string): string | undefined {
  const key = detailKeyIn(path);
  return key === undefined ? undefined : current.fields.find((field) => field.key === key)?.label;
}

/** Whether `workspace.<key>` is a date field (any other path isn't). */
export function isDateDetail(path: string): boolean {
  const key = detailKeyIn(path);
  return current.fields.some((field) => field.key === key && field.type === "date");
}

/** A field's value for `workspace.<key>` ("" when not filled in), or undefined for another path. */
export function detailSample(path: string): string | undefined {
  const key = detailKeyIn(path);
  return key === undefined ? undefined : (current.values[key] ?? "");
}

function detailKeyIn(path: string): string | undefined {
  const [name, key, ...rest] = path.split(".");
  return name === WORKSPACE_GLOBAL && key && rest.length === 0 ? key : undefined;
}
