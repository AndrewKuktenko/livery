/**
 * Sentry must never receive recipient data or SDK keys (ADR 0019). This runs the Render server on
 * loopback with Sentry initialised from `sentryOptions()`, sends a render request carrying marked
 * secrets in the body, the `authorization` header, another header and the query string, makes
 * the request fail with an internal error, and reads what Sentry would have sent from a
 * capturing transport.
 */
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import * as Sentry from "@sentry/node";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createRenderServer, type RenderServer } from "../src/index.ts";
import { sentryOptions } from "../src/sentry.ts";
import { createFakeBundleServer, welcomeBundle } from "./harness.ts";

const SECRETS = {
  body: "BODY-SECRET-ada@example.com",
  header: "HEADER-SECRET-value",
  query: "QUERY-SECRET-value",
};

const sent: string[] = [];
const livery = createFakeBundleServer();
let renderServer: RenderServer;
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

  livery.publish(welcomeBundle(1));
  renderServer = createRenderServer({
    mode: "hosted",
    apiUrl: livery.baseUrl,
    publicKeys: livery.publicKeys,
    fetch: livery.fetch,
    // A bug after the render: the access log fails to write.
    log: (entry) => {
      if (entry.type === "request" && entry.status === 200) {
        throw new Error("The access log is unwritable");
      }
    },
  });
  server = await new Promise<ServerType>((resolve) => {
    const s = serve({ fetch: renderServer.fetch, port: 0, hostname: "127.0.0.1" }, () =>
      resolve(s),
    );
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  renderServer.close();
  await Sentry.close(2000);
  await new Promise((resolve) => server.close(resolve));
});

describe("Sentry", () => {
  test("reports an internal error without the request's body, key, headers or query", async () => {
    const response = await fetch(`${origin}/v1/render?token=${SECRETS.query}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${livery.apiKey}`,
        "x-livery-note": SECRETS.header,
      },
      body: JSON.stringify({ template: "welcome", data: { name: SECRETS.body } }),
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "internal", message: "Internal error" },
    });
    await Sentry.flush(2000);

    const everything = sent.join("\n");
    expect(everything).toContain("The access log is unwritable");
    for (const [where, secret] of Object.entries({ ...SECRETS, key: livery.apiKey })) {
      expect(everything, `the ${where} reached Sentry`).not.toContain(secret);
    }
    // Nor the rendered email.
    expect(everything).not.toContain("Welcome (v1)");
  });

  test("without a DSN Sentry stays off", () => {
    expect(sentryOptions({})).toBeUndefined();
  });
});
