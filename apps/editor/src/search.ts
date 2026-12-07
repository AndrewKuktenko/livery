/**
 * The router's parser for one search value (`parseSearchWith`). The router writes a string that
 * looks like JSON quoted (`?from=%22welcome%22`), so a quoted string is unquoted; anything else
 * stays the text as typed. The default `JSON.parse` would turn a hand-typed `?from=1.50` into 1.5.
 */
export function searchValue(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  return typeof parsed === "string" ? parsed : text;
}

/**
 * A search param as text. Before `searchValue` runs, the router decodes a value that reads back
 * exactly as a number or boolean (`?from=724`, `?view=true`) as one.
 */
export function searchString(value: unknown): string | undefined {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return typeof value === "string" && value ? value : undefined;
}
