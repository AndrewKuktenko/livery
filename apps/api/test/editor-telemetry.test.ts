/**
 * The editor learns where to report errors and product events from the page the API serves it
 * (docs/adr/0112): staging and production run one image, so it can't be built in. Only the public
 * browser keys may reach the page, and only when they're set: otherwise the editor stays silent.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { EDITOR_TELEMETRY_ELEMENT_ID, EditorTelemetry } from "@livery/contract";
import { describe, expect, test } from "vitest";
import { editorTelemetryFromEnv } from "../src/editor-telemetry.ts";
import { BASE_URL, createTestApi } from "./harness.ts";

const editorDir = fileURLToPath(new URL("./fixtures/editor", import.meta.url));
const indexHtml = await readFile(`${editorDir}/index.html`, "utf8");

const EDITOR_DSN = "https://browserkey@o1.ingest.us.sentry.io/2";
const POSTHOG_KEY = "phc_public_project_token";

/** Everything else a production machine has in its environment: none of it may reach a page. */
const SERVER_SECRETS = {
  SENTRY_DSN: "https://SERVER-DSN-SECRET@o1.ingest.us.sentry.io/1",
  LIVERY_AUTH_SECRET: "AUTH-SECRET-0123456789abcdef0123456789",
  DATABASE_URL: "postgres://livery:DB-PASSWORD-SECRET@db.internal/livery",
  LIVERY_SECRETS_KEY: "SECRETS-KEY-SECRET",
  LIVERY_SIGNING_KEY: '{"kty":"OKP","d":"SIGNING-KEY-SECRET"}',
  AWS_SECRET_ACCESS_KEY: "AWS-SECRET",
  LIVERY_R2_SECRET_ACCESS_KEY: "R2-SECRET",
};

/** The telemetry a served page carries, or undefined if none. */
function telemetryIn(html: string): unknown {
  const match = new RegExp(
    `<script type="application/json" id="${EDITOR_TELEMETRY_ELEMENT_ID}">(.*?)</script>`,
    "s",
  ).exec(html);
  return match ? JSON.parse(match[1] ?? "") : undefined;
}

describe("editorTelemetryFromEnv", () => {
  test("nothing set, nothing to report to: the editor loads neither SDK", () => {
    expect(editorTelemetryFromEnv({})).toBeUndefined();
    expect(editorTelemetryFromEnv({ SENTRY_ENVIRONMENT: "staging" })).toBeUndefined();
  });

  test("the server's own DSN never goes to the browser", () => {
    expect(editorTelemetryFromEnv(SERVER_SECRETS)).toBeUndefined();
  });

  test("each vendor on its own, PostHog's host US cloud unless set", () => {
    expect(
      editorTelemetryFromEnv({
        LIVERY_EDITOR_SENTRY_DSN: EDITOR_DSN,
        SENTRY_ENVIRONMENT: "staging",
      }),
    ).toEqual({ environment: "staging", sentryDsn: EDITOR_DSN });
    expect(editorTelemetryFromEnv({ LIVERY_POSTHOG_KEY: POSTHOG_KEY })).toEqual({
      environment: "production",
      posthog: { key: POSTHOG_KEY, host: "https://us.i.posthog.com" },
    });
    expect(
      editorTelemetryFromEnv({
        LIVERY_POSTHOG_KEY: POSTHOG_KEY,
        LIVERY_POSTHOG_HOST: "https://eu.i.posthog.com",
        FLY_IMAGE_REF: "registry.fly.io/livery:deployment-01",
      }),
    ).toEqual({
      environment: "production",
      release: "registry.fly.io/livery:deployment-01",
      posthog: { key: POSTHOG_KEY, host: "https://eu.i.posthog.com" },
    });
  });

  test("a setting that isn't an address refuses to start, rather than load a broken SDK", () => {
    expect(() => editorTelemetryFromEnv({ LIVERY_EDITOR_SENTRY_DSN: "not a dsn" })).toThrow(
      /LIVERY_EDITOR_SENTRY_DSN/,
    );
    expect(() =>
      editorTelemetryFromEnv({ LIVERY_POSTHOG_KEY: POSTHOG_KEY, LIVERY_POSTHOG_HOST: "eu" }),
    ).toThrow(/LIVERY_POSTHOG_HOST/);
  });
});

describe("the editor's page carries its telemetry", () => {
  test("set: every editor page has the public keys and environment, and nothing else", async () => {
    const env = {
      ...SERVER_SECRETS,
      LIVERY_EDITOR_SENTRY_DSN: EDITOR_DSN,
      LIVERY_POSTHOG_KEY: POSTHOG_KEY,
      SENTRY_ENVIRONMENT: "staging",
      SENTRY_RELEASE: "livery@1.2.3",
    };
    const api = await createTestApi({ editorDir, editorTelemetry: editorTelemetryFromEnv(env) });
    try {
      for (const path of ["/", "/sign-in", "/w/6f9619ff/templates/booking.confirmed"]) {
        const response = await api.fetch(`${BASE_URL}${path}`);
        const html = await response.text();

        expect(response.headers.get("cache-control")).toBe("no-cache");
        expect(telemetryIn(html)).toEqual({
          environment: "staging",
          release: "livery@1.2.3",
          sentryDsn: EDITOR_DSN,
          posthog: { key: POSTHOG_KEY, host: "https://us.i.posthog.com" },
        });
        expect(EditorTelemetry.parse(telemetryIn(html))).toBeTruthy();
        for (const secret of Object.values(SERVER_SECRETS)) expect(html).not.toContain(secret);
      }
      // The editor's code itself is served as built.
      const asset = await api.fetch(`${BASE_URL}/assets/index-abc123.js`);
      expect(await asset.text()).toBe('console.log("editor fixture");\n');
    } finally {
      await api.close();
    }
  });

  test("unset: the page is the built index.html, untouched", async () => {
    const api = await createTestApi({ editorDir, editorTelemetry: editorTelemetryFromEnv({}) });
    try {
      const html = await (await api.fetch(`${BASE_URL}/`)).text();
      expect(html).toBe(indexHtml);
      expect(html).not.toContain(EDITOR_TELEMETRY_ELEMENT_ID);
    } finally {
      await api.close();
    }
  });

  test("a value can't end the script and run as the page's own", async () => {
    const api = await createTestApi({
      editorDir,
      editorTelemetry: { environment: "</script><script>alert(1)</script>" },
    });
    try {
      const html = await (await api.fetch(`${BASE_URL}/`)).text();
      expect(html).not.toContain("<script>alert(1)");
      expect(telemetryIn(html)).toEqual({ environment: "</script><script>alert(1)</script>" });
    } finally {
      await api.close();
    }
  });
});
