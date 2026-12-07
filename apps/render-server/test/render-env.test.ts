/**
 * The hosted Render server shares its Fly app (and so every Fly secret) with the API. fly.toml
 * starts it through bin/render-env.sh, which hands it only the variables it reads
 * (docs/adr/0041): the process that renders untrusted Liquid never holds the API's secrets.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const script = root("apps/render-server/bin/render-env.sh");

/** The environment a command started through the script gets, by name. */
function environmentThrough(env: Record<string, string>): Record<string, string> {
  const printed = execFileSync("sh", [script, "env"], { env, encoding: "utf8" });
  return Object.fromEntries(
    printed
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
}

/** Every variable apps/render-server/src reads from the environment. */
function variablesTheServerReads(): string[] {
  const dir = root("apps/render-server/src");
  const names = new Set<string>();
  for (const file of readdirSync(dir)) {
    const source = readFileSync(`${dir}/${file}`, "utf8");
    for (const [, name] of source.matchAll(/\benv\.([A-Z][A-Z0-9_]*)/g)) names.add(name!);
  }
  return [...names].toSorted();
}

describe("bin/render-env.sh", () => {
  test("passes on only the variables the Render server reads, values intact", () => {
    const env = environmentThrough({
      PATH: process.env.PATH!,
      NODE_ENV: "production",
      PORT: "8080",
      LIVERY_RENDER_MODE: "hosted",
      LIVERY_API_URL: "https://livery-api.internal",
      LIVERY_PUBLIC_KEYS: `{"prod-2026": "a b 'c' \\"d\\" $HOME"}`,
      SENTRY_DSN: "https://key@sentry.example/1",
      FLY_IMAGE_REF: "registry.fly.io/livery-api:deployment-1",
      // What the API's secrets look like to every process of the app.
      DATABASE_URL: "postgres://app:secret@db/livery",
      DATABASE_OWNER_URL: "postgres://owner:secret@db/livery",
      LIVERY_SIGNING_KEY: "secret",
      LIVERY_AUTH_SECRET: "secret",
      R2_SECRET_ACCESS_KEY: "secret",
      AWS_SECRET_ACCESS_KEY: "secret",
      SENTRY_AUTH_TOKEN: "secret",
    });

    expect(env).toEqual({
      PATH: process.env.PATH!,
      NODE_ENV: "production",
      PORT: "8080",
      LIVERY_RENDER_MODE: "hosted",
      LIVERY_API_URL: "https://livery-api.internal",
      LIVERY_PUBLIC_KEYS: `{"prod-2026": "a b 'c' \\"d\\" $HOME"}`,
      SENTRY_DSN: "https://key@sentry.example/1",
      FLY_IMAGE_REF: "registry.fly.io/livery-api:deployment-1",
    });
  });

  test("leaves unset variables unset, not empty", () => {
    expect(environmentThrough({ PATH: process.env.PATH! })).toEqual({ PATH: process.env.PATH! });
  });

  test("its allowlist holds every variable the server reads", () => {
    const allowed = /^ALLOWED="([^"]*)"/m.exec(readFileSync(script, "utf8"))![1]!.split(/\s+/);

    expect(variablesTheServerReads().filter((name) => !allowed.includes(name))).toEqual([]);
  });

  test.each(["fly.toml", "fly.staging.toml"])("%s starts the render process through it", (file) => {
    const render = /^\s*render = "(.*)"$/m.exec(readFileSync(root(file), "utf8"))?.[1];

    expect(render).toBe(
      "sh /app/apps/render-server/bin/render-env.sh node --import /app/apps/render-server/src/instrument.ts /app/apps/render-server/src/main.ts",
    );
  });
});
