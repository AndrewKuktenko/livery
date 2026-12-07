import { access } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { TemplateKey, type Template, type TemplateDefinition as PushBody } from "@livery/contract";
import { isTemplateDefinition, type TemplateDefinition } from "liverymail";
import { request, type ApiConnection } from "./api.ts";
import { CliError } from "./errors.ts";
import { count, type Output } from "./output.ts";

/** What `livery push` looks for when no --file is given, in this order. */
export const DEFAULT_TEMPLATE_FILES = [
  "livery.templates.ts",
  "livery.templates.mts",
  "livery.templates.js",
  "livery.templates.mjs",
];

const ZOD_3_HELP =
  "https://github.com/AndrewKuktenko/livery/blob/main/packages/cli/README.md#an-app-on-zod-3";

/**
 * Loads the developer's Template definitions and PUTs each new or changed one to the API.
 * The file is a TypeScript or JavaScript module; every exported `defineTemplate(...)` is pushed.
 * Every key, sample and schema is checked first, so a mistake in one pushes nothing. Livery can
 * still refuse a Template (a schema change that would break a Slot); the error then says which
 * Templates were pushed before it.
 */
export async function push(options: {
  file: string | undefined;
  cwd: string;
  api: ApiConnection;
}): Promise<Output> {
  const path = await templatesFile(options.cwd, options.file);
  const definitions = await loadDefinitions(path);
  checkKeys(definitions);
  const bodies: [key: string, body: PushBody][] = [];
  for (const definition of definitions) {
    await checkSample(definition);
    bodies.push([definition.key, toPushBody(definition)]);
  }

  const { templates } = await request<{ templates: Template[] }>(
    options.api,
    "GET",
    "/v1/templates",
  );
  const inLivery = new Map(templates.map((template) => [template.key, template]));
  const changed = bodies.filter(([key, body]) => {
    const stored = inLivery.get(key);
    return (
      !stored || !sameJson(stored.schema, body.schema) || !sameJson(stored.sample, body.sample)
    );
  });

  const done: string[] = [];
  for (const [key, body] of changed) {
    try {
      await request(options.api, "PUT", `/v1/templates/${key}`, body);
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      const notPushed = changed.slice(done.length).map(([pending]) => pending);
      const progress =
        done.length > 0
          ? `Pushed before this failed: ${done.join(", ")}. Not pushed: ${notPushed.join(", ")}.`
          : "Nothing was pushed.";
      throw new CliError(error.code, `${error.message} ${progress}`, {
        ...error.details,
        pushed: done,
        notPushed,
      });
    }
    done.push(key);
  }

  const pushed = bodies.map(([key]) => key);
  const unchanged = pushed.filter((key) => !done.includes(key));
  const notInFile = templates.map(({ key }) => key).filter((key) => !pushed.includes(key));
  return {
    json: { pushed, unchanged, notInFile },
    text: pushText({ path, done, unchanged, notInFile, inLivery }),
  };
}

function pushText(result: {
  path: string;
  done: string[];
  unchanged: string[];
  notInFile: string[];
  inLivery: ReadonlyMap<string, unknown>;
}): string {
  const { done, unchanged, notInFile, inLivery } = result;
  const lines =
    done.length > 0
      ? [
          `Pushed ${count(done.length, "Template")}: ${done
            .map((key) => `${key} (${inLivery.has(key) ? "changed" : "new"})`)
            .join(", ")}`,
        ]
      : ["Nothing to push: Livery already has these Templates as they are."];
  if (done.length > 0 && unchanged.length > 0) lines.push(`Unchanged: ${unchanged.join(", ")}`);
  if (notInFile.length > 0) {
    lines.push(
      `Livery also has ${notInFile.join(", ")}, which isn't in ${basename(result.path)}. It stays in Livery: Templates can't be deleted yet.`,
    );
  }
  lines.push(
    "",
    "Next: write each Template's Slots (the default Layout uses `subject` and `body`) in the",
    "Livery editor or with `livery mcp`, look with `livery preview <template>`, then run",
    "`livery request-publish` so a person can publish.",
  );
  return lines.join("\n");
}

/** `--file`, else the first of DEFAULT_TEMPLATE_FILES in `cwd`. */
async function templatesFile(cwd: string, file: string | undefined): Promise<string> {
  if (file !== undefined) return resolve(cwd, file);
  for (const name of DEFAULT_TEMPLATE_FILES) {
    const path = resolve(cwd, name);
    if (await exists(path)) return path;
  }
  throw new CliError(
    "no_templates_file",
    `No Templates file in ${cwd}: looked for ${DEFAULT_TEMPLATE_FILES.join(", ")}. Pass --file with yours.`,
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Every key must be one the API accepts, so a bad key fails before anything is pushed. */
function checkKeys(definitions: readonly TemplateDefinition[]): void {
  for (const { key } of definitions) {
    const parsed = TemplateKey.safeParse(key);
    if (parsed.success) continue;
    const reason = parsed.error.issues.map(({ message }) => message).join("; ");
    throw new CliError(
      "invalid_template_key",
      `"${key}" isn't a Template key Livery accepts: ${reason}. Nothing was pushed.`,
    );
  }
}

/**
 * Validates the sample with the schema's own validator, which also catches refinements JSON
 * Schema can't express (the API checks the sample against the JSON Schema too).
 */
async function checkSample({ key, schema, sample }: TemplateDefinition): Promise<void> {
  const { validate } = schema["~standard"];
  if (typeof validate !== "function") {
    throw new CliError(
      "unsupported_schema",
      `The schema for ${key} isn't a Standard Schema (it has no \`~standard.validate\`). Use Zod 4.2 or later, or another library that implements Standard Schema and Standard JSON Schema.`,
    );
  }
  const result = await validate(sample);
  if (!result.issues) return;
  const mismatches = result.issues.map(({ message, path = [] }) => {
    const dotted = path.map((part) => String(typeof part === "object" ? part.key : part));
    return dotted.length > 0 ? `${dotted.join(".")}: ${message}` : message;
  });
  throw new CliError(
    "invalid_sample",
    `The sample payload for "${key}" doesn't match its schema: ${mismatches.join("; ")}`,
  );
}

async function loadDefinitions(path: string): Promise<TemplateDefinition[]> {
  let module: Record<string, unknown>;
  try {
    module = (await import(pathToFileURL(path).href)) as Record<string, unknown>;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (isTypeScript(path) && code === "ERR_UNKNOWN_FILE_EXTENSION") {
      // Node strips types by default only from 22.18 and 23.6 (ADR 0027).
      throw new CliError(
        "typescript_unsupported",
        `Node ${process.version} can't load TypeScript, so it can't load ${path}. Use Node 22.18 or later, or compile the file and pass --file with the .js file.`,
      );
    }
    const hint = loadHint(path, error);
    throw new CliError(
      "load_failed",
      `Could not load ${path}: ${String(error)}${hint ? `\n${hint}` : ""}`,
    );
  }
  const definitions = Object.values(module).filter(isTemplateDefinition);
  if (definitions.length === 0) {
    throw new CliError("no_templates", `${path} exports no defineTemplate(...) values.`);
  }
  return definitions;
}

/** What to change when Node can't load the Templates file the way it is written. */
function loadHint(path: string, error: unknown): string | undefined {
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message : "";
  const stripping = "Node runs this file as it is, only stripping its types";
  if (code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX") {
    return `${stripping}: \`enum\`, \`namespace\` and constructor parameter properties need a compiler. Use a union of strings \`as const\` instead, or compile the file and pass --file with the .js file.`;
  }
  if (code === "ERR_MODULE_NOT_FOUND" && message.includes("Cannot find module")) {
    return `${stripping}: a relative import needs its file extension (\`./schemas.ts\`, not \`./schemas\`), and tsconfig path aliases don't work.`;
  }
  if (
    error instanceof SyntaxError &&
    /import statement outside a module|Unexpected token 'export'/.test(message)
  ) {
    const name = basename(path).replace(/\.[cm]?[jt]s$/, "");
    const ext = isTypeScript(path) ? "mts" : "mjs";
    return `Node loads ${basename(path)} as CommonJS because the nearest package.json doesn't say "type": "module". Rename it to ${name}.${ext} (livery push finds livery.templates.mts by itself), or set "type": "module".`;
  }
  return undefined;
}

function isTypeScript(path: string): boolean {
  return /\.[cm]?ts$/.test(path);
}

function toPushBody(definition: TemplateDefinition): PushBody {
  const { jsonSchema: converter, vendor } = definition.schema["~standard"];
  if (!converter) {
    // Zod 3, and Zod 3.25's `zod/v4`, validate but have no converter.
    const zod3 =
      vendor === "zod"
        ? ` It looks like Zod 3, or Zod 3.25's zod/v4. If your app has to stay on Zod 3, install Zod 4 under another name (npm install --save-dev zod-v4@npm:zod@^4.2) and import it in the Templates file only: ${ZOD_3_HELP}`
        : "";
    throw new CliError(
      "unsupported_schema",
      `The schema for ${definition.key} has no Standard JSON Schema converter (\`~standard.jsonSchema\`), which push needs to send it to Livery as JSON Schema. Use Zod 4.2 or later, or another library that implements Standard JSON Schema.${zod3}`,
    );
  }
  let schema: Record<string, unknown>;
  try {
    schema = converter.input({ target: "draft-2020-12" });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CliError(
      "unsupported_schema",
      `The schema for ${definition.key} can't become JSON Schema (${reason}). Payloads are JSON, so use JSON types: for a date, z.iso.date() or z.iso.datetime() rather than z.date().`,
    );
  }
  return {
    schema: withoutSafeIntegerBounds(schema) as Record<string, unknown>,
    sample: definition.sample as Record<string, unknown>,
  };
}

/**
 * Zod writes every `.int()` as bounded to ±(2^53 − 1), which nobody wrote and every reader of
 * the schema (the editor, `get_template`) would see. Other bounds are kept.
 */
function withoutSafeIntegerBounds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSafeIntegerBounds);
  if (typeof value !== "object" || value === null) return value;
  const copy: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === "minimum" && child === Number.MIN_SAFE_INTEGER) continue;
    if (key === "maximum" && child === Number.MAX_SAFE_INTEGER) continue;
    copy[key] = withoutSafeIntegerBounds(child);
  }
  return copy;
}

/** Equal as JSON, whatever the order of object keys (Postgres stores jsonb keys in its own). */
function sameJson(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
