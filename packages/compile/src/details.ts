import { WORKSPACE_DETAIL_FIELDS, WORKSPACE_GLOBAL, type BundleTemplate } from "@livery/contract";
import { slotVariables } from "@livery/render";

/**
 * The Workspace details a bundle carries (docs/adr/0056): the draft's values, every fixed field
 * (empty when not filled in), and an empty value for each other `workspace.<key>` its emails
 * read. So a field the Account added but this Workspace left empty, or one the Account removed,
 * prints nothing, even in a strict render, instead of failing it.
 */
export function bundleDetails(
  details: Readonly<Record<string, string>> | undefined,
  templates: Readonly<Record<string, BundleTemplate>>,
): Record<string, string> {
  const values: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const field of WORKSPACE_DETAIL_FIELDS) values[field] = "";
  const sources = new Set<string>();
  for (const { locales } of Object.values(templates)) {
    for (const { subject, html, text } of Object.values(locales)) {
      sources.add(subject).add(html).add(text);
    }
  }
  for (const source of sources) {
    if (!source.includes(WORKSPACE_GLOBAL)) continue;
    for (const [name, key] of slotVariables(source)) {
      if (name === WORKSPACE_GLOBAL && typeof key === "string") values[key] ??= "";
    }
  }
  return { ...values, ...details };
}
