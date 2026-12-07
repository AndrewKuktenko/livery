import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CliError } from "./errors.ts";

/** What `livery login` stores: one CLI key and the API it belongs to. */
export interface Credentials {
  apiKey: string;
  apiUrl: string;
}

/** `$XDG_CONFIG_HOME/livery/credentials.json`, else `~/.config/livery/credentials.json`. */
export function credentialsFile(env: Record<string, string | undefined>): string {
  const configHome = env.XDG_CONFIG_HOME || (env.HOME && join(env.HOME, ".config"));
  if (!configHome) {
    throw new CliError("no_config_dir", "Set HOME or XDG_CONFIG_HOME so the key can be stored.");
  }
  return join(configHome, "livery", "credentials.json");
}

/** The stored credentials, or undefined when nobody has logged in. */
export async function readCredentials(
  env: Record<string, string | undefined>,
): Promise<Credentials | undefined> {
  if (!env.XDG_CONFIG_HOME && !env.HOME) return undefined;
  let text: string;
  try {
    text = await readFile(credentialsFile(env), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const parsed = JSON.parse(text) as Partial<Credentials>;
  if (typeof parsed.apiKey !== "string" || typeof parsed.apiUrl !== "string") {
    throw new CliError("bad_credentials", `${credentialsFile(env)} is damaged; log in again.`);
  }
  return { apiKey: parsed.apiKey, apiUrl: parsed.apiUrl };
}

/** Stores the credentials readable and writable by the current user only. Returns the path. */
export async function writeCredentials(
  env: Record<string, string | undefined>,
  credentials: Credentials,
): Promise<string> {
  const file = credentialsFile(env);
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  // `mode` only applies when the file is created; tighten a file an earlier login left behind.
  await chmod(file, 0o600);
  return file;
}
