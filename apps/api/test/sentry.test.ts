/**
 * Sentry must never receive request bodies, cookies or headers: on Livery's API they hold
 * preview payloads (recipient data), session cookies and API keys. Sentry v11 collects all of
 * them by default, so this runs a real HTTP server on loopback with Sentry initialised from
 * `sentryOptions()`, sends a request carrying marked secrets in every place, makes the route
 * fail, and reads what Sentry would have sent from a capturing transport.
 */
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import * as Sentry from "@sentry/node";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { handleAppError } from "../src/app.ts";
import { sentryOptions } from "../src/sentry.ts";

const SECRETS = {
  body: "BODY-SECRET-ada@example.com",
  cookie: "COOKIE-SECRET-session",
  authorization: "lv_sdk_AUTHORIZATION-SECRET",
  header: "HEADER-SECRET-value",
  query: "QUERY-SECRET-value",
};

const sent: string[] = [];
let server: ServerType;
let origin: string;

function capturingTransport(): ReturnType<NonNullable<Sentry.NodeOptions["transport"]>> {
  return Sentry.createTransport({ recordDroppedEvent: () => {} }, async (request) => {
    sent.push(
      typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body),
    );
    return { statusCode: 200 };
  });
}

beforeAll(async () => {
  const options = sentryOptions({
    SENTRY_DSN: "https://public@o0.ingest.sentry.io/1",
    SENTRY_ENVIRONMENT: "test",
    SENTRY_TRACES_SAMPLE_RATE: "1",
  });
  Sentry.init({ ...options, transport: capturingTransport });

  const app = new Hono();
  app.post("/v1/preview", async (c) => {
    const body: unknown = await c.req.json();
    throw new Error(`Preview failed for a payload of ${JSON.stringify(body).length} characters`);
  });
  app.onError(handleAppError);

  server = await new Promise<ServerType>((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await Sentry.close(2000);
  await new Promise((resolve) => server.close(resolve));
});

describe("Sentry", () => {
  test("reports an API error without the request's body, cookies, headers or query", async () => {
    const response = await fetch(`${origin}/v1/preview?token=${SECRETS.query}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${SECRETS.authorization}`,
        cookie: `livery.session_token=${SECRETS.cookie}`,
        "x-livery-note": SECRETS.header,
      },
      body: JSON.stringify({ data: { email: SECRETS.body } }),
    });
    expect(response.status).toBe(500);
    await Sentry.flush(2000);

    const everything = sent.join("\n");
    expect(everything).toContain("Preview failed for a payload of");
    for (const [where, secret] of Object.entries(SECRETS)) {
      expect(everything, `the ${where} reached Sentry`).not.toContain(secret);
    }
  });

  test("without a DSN Sentry stays off", () => {
    expect(sentryOptions({})).toBeUndefined();
  });
});
