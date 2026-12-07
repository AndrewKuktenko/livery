import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Preview, PreviewRequest, VersionCheck } from "@livery/contract";
import { request, type ApiConnection } from "./api.ts";
import { CliError } from "./errors.ts";
import { checkLines, type Output } from "./output.ts";

/**
 * Renders a Template from the current drafts (`POST /v1/preview`, the publish's compile and
 * render path), writes the HTML to `out` and opens it only when asked. With no `data` file the
 * Template's sample payload is used.
 */
export async function preview(options: {
  request: Omit<PreviewRequest, "data">;
  dataFile: string | undefined;
  /** Where to write the HTML; by default a file per preview in the OS temp directory. */
  out: string | undefined;
  cwd: string;
  api: ApiConnection;
  open: ((file: string) => Promise<void>) | undefined;
}): Promise<Output> {
  const data = options.dataFile && (await readData(resolve(options.cwd, options.dataFile)));
  const body: PreviewRequest = { ...options.request, ...(data && { data }) };
  const rendered = await request<Preview>(options.api, "POST", "/v1/preview", body);
  const file = options.out ? resolve(options.cwd, options.out) : tempFile(options.request);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, rendered.html);
  await options.open?.(file);
  const json: { file: string; subject: string; locale: string; checks: VersionCheck[] } = {
    file,
    subject: rendered.subject,
    locale: rendered.locale,
    checks: rendered.checks,
  };
  const text = [
    `Wrote the ${rendered.locale} email to ${file}`,
    `Subject: ${rendered.subject}`,
    ...(rendered.checks.length > 0 ? ["Checks:", ...checkLines(rendered.checks)] : []),
  ].join("\n");
  return { json, text };
}

/**
 * `<temp>/livery-preview/booking.confirmed[.fr].html`: outside the project, so a preview leaves
 * nothing to commit, and one file per Template and locale, so they don't clash.
 */
function tempFile({ template, locale }: Omit<PreviewRequest, "data">): string {
  const parts = [template, locale].filter((part): part is string => typeof part === "string");
  return join(tmpdir(), "livery-preview", `${parts.join(".").replace(/[^\w.-]/g, "_")}.html`);
}

async function readData(path: string): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new CliError("bad_data", `Could not read a JSON payload from ${path}: ${String(error)}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CliError("bad_data", `${path} must hold a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}
