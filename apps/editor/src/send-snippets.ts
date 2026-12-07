/**
 * "Send from your app": the one call that sends an email (`POST /v1/send`), written out in curl,
 * Node, Python and PHP, filled in with the email's key, a recipient and its example details. Each
 * uses only what its language ships with, so a copy runs as it is. The key is the one just made,
 * when there is one, else read from `LIVERY_SEND_KEY`: Livery never shows a key again.
 */

import { emailDetailsDefinition, type AccountField } from "@livery/contract";

export const SNIPPET_LANGUAGES = ["curl", "node", "python", "php"] as const;
export type SnippetLanguage = (typeof SNIPPET_LANGUAGES)[number];

export const SNIPPET_LANGUAGE_NAMES: Record<SnippetLanguage, string> = {
  curl: "curl",
  node: "Node",
  python: "Python",
  php: "PHP",
};

/** Where an app reads the key from when the code doesn't hold one. */
export const KEY_VARIABLE = "LIVERY_SEND_KEY";

export interface SendCall {
  /** The API's origin, such as `https://app.liverymail.com`. */
  origin: string;
  /** The email's key. */
  email: string;
  to: string;
  /** Its personal details, by key, with their example values. */
  data: Record<string, unknown>;
  /** A key made just now, written into the code; otherwise the code reads `LIVERY_SEND_KEY`. */
  key?: string;
}

/**
 * The snippet's `data`: the email's own examples, then its Account's fields' (an app sends those
 * with every email), each with its example. A key the email's examples already have keeps its own.
 */
export function snippetData(
  own: Record<string, unknown>,
  accountFields: readonly AccountField[],
): Record<string, unknown> {
  const { sample } = emailDetailsDefinition(accountFields);
  const data = { ...own };
  for (const field of accountFields) {
    if (Object.hasOwn(data, field.key)) continue;
    const example = sample[field.key];
    if (example !== undefined && example !== "") data[field.key] = example;
    // A text field with no example shows its name, where an app puts its own value. A number,
    // date or link always has one, but one from before that rule is left out: its name isn't
    // a value of its type.
    else if (field.type === "text") data[field.key] = field.name;
  }
  return data;
}

/** The request body, as `POST /v1/send` takes it (no `data` when the email has no details). */
function body(call: SendCall): Record<string, unknown> {
  return {
    email: call.email,
    to: call.to,
    ...(Object.keys(call.data).length > 0 ? { data: call.data } : {}),
  };
}

const url = (call: SendCall) => `${call.origin}/v1/send`;

export function sendSnippet(language: SnippetLanguage, call: SendCall): string {
  return WRITERS[language](call);
}

/** A single-quoted shell word: `'` closes, is escaped, and reopens. */
const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

function curl(call: SendCall): string {
  const key = call.key ?? `$${KEY_VARIABLE}`;
  return [
    `curl ${url(call)} \\`,
    `  -H "Authorization: Bearer ${key}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d ${shellQuoted(JSON.stringify(body(call), null, 2))}`,
  ].join("\n");
}

function node(call: SendCall): string {
  const auth = call.key
    ? JSON.stringify(`Bearer ${call.key}`)
    : `\`Bearer \${process.env.${KEY_VARIABLE}}\``;
  return [
    `const response = await fetch(${JSON.stringify(url(call))}, {`,
    `  method: "POST",`,
    `  headers: {`,
    `    Authorization: ${auth},`,
    `    "Content-Type": "application/json",`,
    `  },`,
    `  body: JSON.stringify(${jsValue(body(call), "  ")}),`,
    `});`,
    `console.log(await response.json());`,
  ].join("\n");
}

function python(call: SendCall): string {
  const auth = call.key
    ? pythonValue(`Bearer ${call.key}`, "")
    : `"Bearer " + os.environ[${pythonValue(KEY_VARIABLE, "")}]`;
  return [
    "import json",
    ...(call.key ? [] : ["import os"]),
    "import urllib.request",
    "",
    "request = urllib.request.Request(",
    `    ${pythonValue(url(call), "    ")},`,
    `    method="POST",`,
    "    headers={",
    `        "Authorization": ${auth},`,
    `        "Content-Type": "application/json",`,
    "    },",
    `    data=json.dumps(${pythonValue(body(call), "    ")}).encode(),`,
    ")",
    "with urllib.request.urlopen(request) as response:",
    "    print(json.load(response))",
  ].join("\n");
}

function php(call: SendCall): string {
  const auth = call.key
    ? phpValue(`Authorization: Bearer ${call.key}`, "")
    : `'Authorization: Bearer ' . getenv(${phpValue(KEY_VARIABLE, "")})`;
  return [
    "<?php",
    `$response = file_get_contents(${phpValue(url(call), "")}, false, stream_context_create([`,
    "    'http' => [",
    "        'method' => 'POST',",
    `        'header' => [${auth}, 'Content-Type: application/json'],`,
    `        'content' => json_encode(${phpValue(body(call), "        ")}),`,
    "        'ignore_errors' => true,",
    "    ],",
    "]));",
    "echo $response, PHP_EOL;",
  ].join("\n");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An object key as JavaScript writes it: bare when it's a name, else quoted. */
const jsKey = (key: string) => (/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key));

/** A JSON value as a JavaScript literal, its keys bare where they can be. */
function jsValue(value: unknown, at: string): string {
  if (!Array.isArray(value) && !isRecord(value)) return JSON.stringify(value ?? null);
  const inner = `${at}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((item) => `${inner}${jsValue(item, inner)},`).join("\n")}\n${at}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return "{}";
  return `{\n${entries
    .map(([key, item]) => `${inner}${jsKey(key)}: ${jsValue(item, inner)},`)
    .join("\n")}\n${at}}`;
}

/** A JSON value as a Python literal: JSON's strings and numbers, with True, False and None. */
function pythonValue(value: unknown, at: string): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number" || typeof value === "string") return JSON.stringify(value);
  const inner = `${at}    `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((item) => `${inner}${pythonValue(item, inner)},`).join("\n")}\n${at}]`;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    return `{\n${entries
      .map(([key, item]) => `${inner}${JSON.stringify(key)}: ${pythonValue(item, inner)},`)
      .join("\n")}\n${at}}`;
  }
  return JSON.stringify(JSON.stringify(value) ?? "");
}

/** A PHP single-quoted string: only `\` and `'` are special. */
const phpString = (text: string) => `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

/** A JSON value as a PHP literal that `json_encode` turns back into the same JSON. */
function phpValue(value: unknown, at: string): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return phpString(value);
  const inner = `${at}    `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((item) => `${inner}${phpValue(item, inner)},`).join("\n")}\n${at}]`;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value);
    // An empty array would encode as `[]`; an object stays `{}`.
    if (entries.length === 0) return "new stdClass()";
    return `[\n${entries
      .map(([key, item]) => `${inner}${phpString(key)} => ${phpValue(item, inner)},`)
      .join("\n")}\n${at}]`;
  }
  return phpString(JSON.stringify(value) ?? "");
}

const WRITERS: Record<SnippetLanguage, (call: SendCall) => string> = {
  curl,
  node,
  python,
  php,
};
