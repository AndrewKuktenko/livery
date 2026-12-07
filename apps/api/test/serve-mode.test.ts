/**
 * What `main.ts` serves, chosen from the environment. main.ts itself runs at import (it listens
 * on a port and exits on bad settings), so it can't go through Seam 1; it calls `serveModeFromEnv`
 * and prints what that throws, so these tests drive the decision directly.
 */
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  editorDirFromEnv,
  serveModeFromEnv,
  signInProvidersFromEnv,
  workerModeFromEnv,
} from "../src/startup.ts";

const postgres = {
  DATABASE_URL: "postgres://livery_app@db.internal/livery",
  LIVERY_SIGNING_KEY: '{"kty":"OKP"}',
  LIVERY_AUTH_SECRET: "a".repeat(32),
};

describe("choosing what the API serves from the environment", () => {
  test("with DATABASE_URL set, it serves Postgres with the signing key and auth secret", () => {
    expect(serveModeFromEnv({ ...postgres, NODE_ENV: "production" })).toEqual({
      database: "postgres",
      databaseUrl: postgres.DATABASE_URL,
      signingKey: postgres.LIVERY_SIGNING_KEY,
      authSecret: postgres.LIVERY_AUTH_SECRET,
    });
  });

  test("Postgres refuses to start without the signing key and auth secret, naming both", () => {
    expect(() => serveModeFromEnv({ DATABASE_URL: postgres.DATABASE_URL })).toThrow(
      "Set LIVERY_SIGNING_KEY, LIVERY_AUTH_SECRET",
    );
  });

  test("production refuses to start without DATABASE_URL instead of serving the in-memory dev API", () => {
    const { DATABASE_URL: _, ...rest } = postgres;

    expect(() => serveModeFromEnv({ ...rest, NODE_ENV: "production" })).toThrow(/Set DATABASE_URL/);
  });

  test("outside production, no DATABASE_URL means the in-memory dev API", () => {
    expect(serveModeFromEnv({})).toEqual({ database: "memory" });
    expect(serveModeFromEnv({ LIVERY_SIGNING_KEY: postgres.LIVERY_SIGNING_KEY })).toEqual({
      database: "memory",
      signingKey: postgres.LIVERY_SIGNING_KEY,
    });
  });
});

describe("choosing the built editor to serve", () => {
  const built = fileURLToPath(new URL("./fixtures/editor", import.meta.url));

  test("LIVERY_EDITOR_DIR names a built editor; unset, the API serves none", () => {
    expect(editorDirFromEnv({ LIVERY_EDITOR_DIR: built })).toBe(built);
    expect(editorDirFromEnv({})).toBeUndefined();
  });

  test("a LIVERY_EDITOR_DIR with no index.html refuses to start, so a broken image fails the deploy", () => {
    const empty = fileURLToPath(new URL("./fixtures", import.meta.url));

    expect(() => editorDirFromEnv({ LIVERY_EDITOR_DIR: empty })).toThrow(
      /LIVERY_EDITOR_DIR has no index.html/,
    );
  });
});

describe("choosing where the worker's jobs run (docs/adr/0113)", () => {
  const direct = "postgres://livery_app@db.direct.internal/livery";

  test("by default the API only sends jobs: the worker is its own process (worker.ts)", () => {
    expect(workerModeFromEnv({ DATABASE_URL: postgres.DATABASE_URL })).toEqual({
      worker: "separate",
    });
    expect(workerModeFromEnv({})).toEqual({ worker: "separate" });
    expect(workerModeFromEnv({ LIVERY_WORKER: "separate" })).toEqual({ worker: "separate" });
  });

  test("LIVERY_WORKER=inline runs them in the API's process, with pg-boss on the direct host", () => {
    expect(
      workerModeFromEnv({
        LIVERY_WORKER: "inline",
        DATABASE_URL: postgres.DATABASE_URL,
        DATABASE_DIRECT_URL: direct,
      }),
    ).toEqual({ worker: "inline", connectionString: direct });
  });

  test("inline refuses to start without DATABASE_DIRECT_URL: pg-boss needs a session", () => {
    expect(() =>
      workerModeFromEnv({ LIVERY_WORKER: "inline", DATABASE_URL: postgres.DATABASE_URL }),
    ).toThrow(/LIVERY_WORKER=inline needs DATABASE_DIRECT_URL/);
  });

  test("inline refuses the in-memory dev API, which already runs its jobs in process", () => {
    expect(() =>
      workerModeFromEnv({ LIVERY_WORKER: "inline", DATABASE_DIRECT_URL: direct }),
    ).toThrow(/LIVERY_WORKER=inline needs DATABASE_URL/);
  });

  test("any other value refuses to start rather than guess", () => {
    expect(() => workerModeFromEnv({ LIVERY_WORKER: "on" })).toThrow(
      "LIVERY_WORKER is inline or separate",
    );
  });
});

describe("choosing the sign-in providers (docs/adr/0115)", () => {
  test("none set: neither is on, as in development and self-hosting", () => {
    expect(signInProvidersFromEnv({})).toEqual({});
  });

  test("each provider is on with its app's ID and secret, on its own", () => {
    expect(
      signInProvidersFromEnv({
        LIVERY_GOOGLE_CLIENT_ID: "123.apps.googleusercontent.com",
        LIVERY_GOOGLE_CLIENT_SECRET: "GOCSPX-secret",
      }),
    ).toEqual({ google: { id: "123.apps.googleusercontent.com", secret: "GOCSPX-secret" } });
    expect(
      signInProvidersFromEnv({
        LIVERY_GITHUB_CLIENT_ID: "Ov23li",
        LIVERY_GITHUB_CLIENT_SECRET: "gh-secret",
      }),
    ).toEqual({ github: { id: "Ov23li", secret: "gh-secret" } });
  });

  test("an ID without its secret, or a secret without its ID, refuses to start", () => {
    expect(() => signInProvidersFromEnv({ LIVERY_GOOGLE_CLIENT_ID: "123" })).toThrow(
      "Set LIVERY_GOOGLE_CLIENT_SECRET too, or unset LIVERY_GOOGLE_CLIENT_ID",
    );
    expect(() => signInProvidersFromEnv({ LIVERY_GITHUB_CLIENT_SECRET: "s" })).toThrow(
      "Set LIVERY_GITHUB_CLIENT_ID too, or unset LIVERY_GITHUB_CLIENT_SECRET",
    );
  });
});
