import { afterEach, describe, expect, test } from "vitest";
import {
  closeRenderServers,
  createFakeBundleServer,
  hostedServer,
  makeBundle,
  welcomeBundle,
} from "./harness.ts";

afterEach(closeRenderServers);

describe("POST /v1/render", () => {
  test("returns what the SDK's render() returns: subject, HTML, text, sender, Version and locale", async () => {
    const livery = createFakeBundleServer();
    livery.publish(
      makeBundle(
        4,
        {
          "booking.confirmed": {
            locales: {
              "en-US": { subject: "Booking {{ reference }}", html: "<p>Hi {{ firstName }}</p>" },
              fr: {
                subject: "Réservation {{ reference }}",
                html: "<p>Bonjour {{ firstName }}</p>",
                text: "Bonjour {{ firstName }}",
              },
            },
          },
        },
        {
          senderName: "Roomwick",
          senderAddress: "hello@roomwick.test",
          replyTo: "help@roomwick.test",
        },
      ),
    );
    const server = hostedServer(livery);

    const response = await server.render({
      template: "booking.confirmed",
      locale: "fr-CA",
      data: { reference: "B-1042", firstName: "Ada" },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      subject: "Réservation B-1042",
      html: "<p>Bonjour Ada</p>",
      text: "Bonjour Ada",
      from: { name: "Roomwick", address: "hello@roomwick.test" },
      replyTo: { address: "help@roomwick.test" },
      version: 4,
      locale: "fr",
    });
  });

  test("an Account send key renders the Workspace `workspace` names, by ID or slug", async () => {
    const livery = createFakeBundleServer();
    livery.publish(makeBundle(1, { welcome: { subject: "Fernwick House", html: "<p>Maple</p>" } }));
    livery.publish(makeBundle(3, { welcome: { subject: "Harbor Lodge", html: "<p>Harbor</p>" } }), {
      to: livery.otherWorkspace,
    });
    const server = hostedServer(livery);

    const rendered = async (workspace: string) =>
      (await (
        await server.render({ template: "welcome", workspace, data: {} }, livery.accountKey)
      ).json()) as { subject: string; version: number };

    expect(await rendered(livery.workspace)).toMatchObject({
      subject: "Fernwick House",
      version: 1,
    });
    expect(await rendered(livery.otherSlug)).toMatchObject({ subject: "Harbor Lodge", version: 3 });
  });

  test("a Workspace's own key may name its own Workspace, by ID or slug", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(2));
    const server = hostedServer(livery);

    for (const workspace of [livery.workspace, livery.slug]) {
      const response = await server.render({ template: "welcome", workspace, data: {} });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ subject: "Welcome (v2)" });
    }
  });

  test("a locale that isn't a locale tag renders en-US and the result names it", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    const response = await server.render({ template: "welcome", locale: "french", data: {} });

    expect(await response.json()).toMatchObject({ locale: "en-US", unknownLocale: "french" });
  });
});

const strictBundle = () =>
  makeBundle(1, { welcome: { subject: "Welcome, {{ name }}", html: "<p>{{ plan }}</p>" } });

describe("strict", () => {
  test("without it, a variable the data lacks renders blank", async () => {
    const livery = createFakeBundleServer();
    livery.publish(strictBundle());
    const server = hostedServer(livery);

    const response = await server.render({ template: "welcome", data: { name: "Ada" } });

    expect(await response.json()).toMatchObject({ subject: "Welcome, Ada", html: "<p></p>" });
  });

  test("a variable the data lacks is invalid_data (422), naming the variable", async () => {
    const livery = createFakeBundleServer();
    livery.publish(strictBundle());
    const server = hostedServer(livery);

    const response = await server.render({
      template: "welcome",
      data: { name: "Ada" },
      strict: true,
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: { code: "invalid_data", message: expect.stringContaining("undefined variable: plan") },
    });
    const complete = await server.render({
      template: "welcome",
      data: { name: "Ada", plan: "pro" },
      strict: true,
    });
    expect(await complete.json()).toMatchObject({ html: "<p>pro</p>" });
  });

  test("a locale that isn't a locale tag is invalid_data (422)", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    const response = await server.render({
      template: "welcome",
      locale: "french",
      data: {},
      strict: true,
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_data" } });
  });
});
