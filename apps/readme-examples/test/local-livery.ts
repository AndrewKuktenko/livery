/**
 * What the README examples run against: the dev API that `pnpm dev` serves (in memory, with its
 * seeded Owner, CLI key, SDK key and throwaway signing key), called through `fetch` without a
 * port, at the URL the READMEs give for it.
 */
import { fileURLToPath } from "node:url";
import { startDevApi, type DevApi } from "@livery/api";
import { runCli } from "@liverymail/cli";
import { expect } from "vitest";

/** Where the READMEs say `pnpm dev` serves the API. */
export const LOCAL_URL = "http://localhost:8787";
/** Livery's hosted API, which the SDK and CLI call when given no URL. */
export const HOSTED_URL = "https://api.liverymail.com";

export interface LocalLivery {
  api: DevApi;
  /**
   * A global `fetch` for the examples: the hosted and the local API both reach the dev API, and
   * `others` answers for any other origin (a fake Mailgun or Postmark).
   */
  fetch(others?: Record<string, (request: Request) => Promise<Response>>): typeof fetch;
  /** From now on every `fetch` made by `fetch()` fails, as if Livery were unreachable. */
  goOffline(): void;
  /** Runs the real `livery` program with the dev Owner's CLI key. */
  cli(args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  /** Calls the API with the CLI key and expects a 2xx answer. */
  asCli(method: string, path: string, body?: unknown): Promise<unknown>;
  /** Calls the API as the dev Owner, signed in, as the editor does. */
  asOwner(method: string, path: string, body?: unknown): Promise<Response>;
  close(): Promise<void>;
}

export async function startLocalLivery(): Promise<LocalLivery> {
  const api = await startDevApi({ baseUrl: LOCAL_URL, mailer: { send: async () => {} } });
  const toDevApi = (request: Request) => {
    const url = new URL(request.url);
    return api.fetch(new Request(`${LOCAL_URL}${url.pathname}${url.search}`, request));
  };
  let cookie: string | undefined;
  let offline = false;

  async function call(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ) {
    return api.fetch(`${LOCAL_URL}${path}`, {
      method,
      headers: { ...headers, ...(body !== undefined && { "content-type": "application/json" }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  }

  return {
    api,
    fetch(others = {}) {
      return async (input, init) => {
        const request = new Request(input, init);
        const { origin } = new URL(request.url);
        if (offline) throw new TypeError("fetch failed");
        if (origin === LOCAL_URL || origin === HOSTED_URL) return toDevApi(request);
        const other = others[origin];
        if (!other) throw new TypeError(`fetch failed: nothing answers at ${origin}`);
        return other(request);
      };
    },
    goOffline() {
      offline = true;
    },
    async cli(args) {
      let stdout = "";
      let stderr = "";
      const exitCode = await runCli(args, {
        env: { LIVERY_CLI_KEY: api.dev.cliKey, LIVERY_API_URL: LOCAL_URL },
        fetch: api.fetch,
        stdout: { write: (chunk: string) => void (stdout += chunk) },
        stderr: { write: (chunk: string) => void (stderr += chunk) },
      });
      return { exitCode, stdout, stderr };
    },
    async asCli(method, path, body) {
      const response = await call(
        method,
        path,
        { authorization: `Bearer ${api.dev.cliKey}` },
        body,
      );
      const text = await response.text();
      expect({ method, path, status: response.status, text }).toMatchObject({
        status: expect.toSatisfy((status: number) => status < 300),
      });
      return text ? JSON.parse(text) : undefined;
    },
    async asOwner(method, path, body) {
      if (!cookie) {
        const signIn = await call(
          "POST",
          "/v1/auth/sign-in/email",
          { origin: LOCAL_URL },
          { email: api.dev.email, password: api.dev.password },
        );
        expect(signIn.status).toBe(200);
        cookie = signIn.headers
          .getSetCookie()
          .map((header) => header.split(";")[0])
          .join("; ");
      }
      return call(
        method,
        path,
        { cookie, origin: LOCAL_URL, "livery-workspace": api.dev.workspaceId },
        body,
      );
    },
    close: () => api.close(),
  };
}

const SDK_TEMPLATES = fileURLToPath(new URL("../src/sdk/livery.templates.ts", import.meta.url));

/**
 * The Workspace the SDK examples describe, published as Version 1: `booking.confirmed` from
 * src/sdk/livery.templates.ts, with en-US and fr copy, and Roomwick's sender and reply-to.
 */
export async function publishBookingWorkspace(local: LocalLivery): Promise<void> {
  const pushed = await local.cli(["push", "--file", SDK_TEMPLATES]);
  expect(pushed.stderr).toBe("");

  const theme: [string, string][] = [
    ["senderName", "Roomwick"],
    ["senderAddress", "bookings@roomwick.example"],
    ["replyTo", "help@roomwick.example"],
  ];
  for (const [field, value] of theme) {
    await local.asCli("PUT", `/v1/theme/${field}`, { value });
  }
  const slots: [string, string, string][] = [
    ["subject", "en-US", "Booking {{ reference }} is confirmed"],
    [
      "body",
      "en-US",
      '<p>Hi {{ firstName }}, see you on {{ checkIn | date: "%B %-d, %Y" }} for {{ nights }} nights.</p>',
    ],
    ["subject", "fr", "Réservation {{ reference }} confirmée"],
    ["body", "fr", "<p>Bonjour {{ firstName }}, à bientôt pour {{ nights }} nuits.</p>"],
  ];
  for (const [slot, locale, value] of slots) {
    await local.asCli("PUT", `/v1/templates/booking.confirmed/slots/${slot}/${locale}`, { value });
  }

  const published = await local.asOwner("POST", "/v1/publish");
  expect(published.status).toBe(201);
}
