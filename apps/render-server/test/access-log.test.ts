import { afterEach, describe, expect, test } from "vitest";
import {
  closeRenderServers,
  createFakeBundleServer,
  hostedServer,
  makeBundle,
  selfHostedServer,
} from "./harness.ts";

afterEach(closeRenderServers);

const SECRET_DATA = "ada.lovelace@example.com";

function bundle() {
  return makeBundle(5, {
    welcome: {
      subject: "Welcome {{ email }}",
      html: "<p class='rendered-html'>{{ email }}</p>",
      text: "{{ email }}",
    },
  });
}

describe("the access log", () => {
  test("records each request's metadata: route, status, time, Workspace, Template, Version", async () => {
    const livery = createFakeBundleServer();
    livery.publish(bundle());
    const server = hostedServer(livery);

    await server.render({
      template: "welcome",
      workspace: livery.slug,
      data: { email: SECRET_DATA },
    });
    await server.render({ template: "missing", data: {} });
    await server.fetch("/healthz");

    expect(server.log).toEqual([
      {
        type: "request",
        method: "POST",
        path: "/v1/render",
        status: 200,
        durationMs: expect.any(Number),
        workspace: livery.slug,
        template: "welcome",
        version: 5,
      },
      {
        type: "request",
        method: "POST",
        path: "/v1/render",
        status: 404,
        durationMs: expect.any(Number),
        workspace: livery.workspace,
        template: "missing",
        code: "template_not_found",
      },
      {
        type: "request",
        method: "GET",
        path: "/healthz",
        status: 200,
        durationMs: expect.any(Number),
      },
    ]);
  });

  test("never holds the data, the rendered email or the SDK key, even when a request fails", async () => {
    const livery = createFakeBundleServer();
    livery.publish(bundle());
    const server = hostedServer(livery, { rateLimit: { perSecond: 1, burst: 2 } });
    const strict = { template: "welcome", data: { other: SECRET_DATA }, strict: true };

    await server.render({ template: "welcome", data: { email: SECRET_DATA } });
    await server.render(strict);
    await server.render(strict);
    await server.render({ template: SECRET_DATA, data: [SECRET_DATA] });

    const written = JSON.stringify(server.log);
    expect(server.log.map((entry) => entry.type === "request" && entry.code)).toEqual([
      undefined,
      "invalid_data",
      "rate_limited",
      "rate_limited",
    ]);
    for (const secret of [SECRET_DATA, "rendered-html", livery.apiKey, livery.apiKey.slice(-12)]) {
      expect(written).not.toContain(secret);
    }
  });

  test("a body that isn't a render request logs no Template", async () => {
    const livery = createFakeBundleServer();
    livery.publish(bundle());
    const server = hostedServer(livery);

    await server.render({ template: SECRET_DATA, data: [SECRET_DATA] });

    expect(server.log).toEqual([
      expect.objectContaining({ status: 400, code: "invalid_data", workspace: livery.workspace }),
    ]);
    expect(server.log[0]).not.toHaveProperty("template");
  });

  test("records a poll that failed, with Livery's reason and no key", async () => {
    const livery = createFakeBundleServer();
    livery.goOffline();
    const server = selfHostedServer(livery);

    expect((await server.render({ template: "welcome", data: {} })).status).toBe(503);

    expect(server.log).toContainEqual({
      type: "poll_failed",
      workspace: livery.workspace,
      message: expect.stringContaining("Couldn't reach Livery"),
    });
    expect(JSON.stringify(server.log)).not.toContain(livery.apiKey);
  });
});
