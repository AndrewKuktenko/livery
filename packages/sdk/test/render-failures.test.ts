import {
  MissingEntryError,
  NoBundleError,
  RenderLimitError,
  type LiveryErrorEvent,
  type SendAdapter,
} from "liverymail";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  makeBundle,
  sdkOptions,
  startLivery,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

type OnError = (error: Error, event: LiveryErrorEvent) => void;

/** Breaks at parse: strict filters refuse an unknown filter. */
const broken = "<p>{{ name | no_such_filter }}</p>";
/** Breaks at render: allocates past the memory limit. */
const runaway = "{% for n in (1..1000000000) %}{% break %}{% endfor %}";

function serving(html: string, options: Parameters<typeof sdkOptions>[1] = {}) {
  const server = createFakeBundleServer();
  server.publish(makeBundle(5, { welcome: { subject: "Hi", html } }));
  return startLivery(sdkOptions(server, options));
}

const input = { template: "welcome", data: { name: "Ada" } };

describe("an email that can't render", () => {
  test("render() rejects with the email's own error, whether at parse or at render", async () => {
    await expect(serving(broken).render(input)).rejects.toThrow(/no_such_filter/);
    await expect(serving(runaway).render(input)).rejects.toThrow(RenderLimitError);
  });

  test("a Template the published Version doesn't have rejects with MissingEntryError", async () => {
    const livery = serving("<p>Hi</p>");

    await expect(livery.render({ ...input, template: "nope" })).rejects.toThrow(MissingEntryError);
  });

  test("send() resolves with a render failure and tells onError, naming only the Template", async () => {
    const onError = vi.fn<OnError>();
    const adapter = { deliver: vi.fn<SendAdapter["deliver"]>(async () => ({})) };
    const livery = serving(broken, { onError, adapter });

    const result = await livery.send({ ...input, to: "a@example.com" });

    expect(result).toMatchObject({ ok: false, stage: "render" });
    expect(onError).toHaveBeenCalledWith(expect.any(Error), {
      type: "render",
      template: "welcome",
    });
    expect(adapter.deliver).not.toHaveBeenCalled();
  });

  test("an email that renders has nothing extra on its result", async () => {
    const email = await serving("<p>Hi {{ name }}</p>").render(input);

    expect(email.html).toBe("<p>Hi Ada</p>");
    expect(email.version).toBe(5);
    expect(email).not.toHaveProperty("fallback");
  });
});

const offline: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));

describe("strict mode", () => {
  test("a variable the data lacks throws, unless it's only tested with if or given a default", async () => {
    const server = createFakeBundleServer();
    server.publish(
      makeBundle(2, {
        welcome: {
          subject: "Welcome, {{ name }}",
          html: "<p>You're on the {{ plan }} plan.{% if coupon %} {{ coupon }}{% endif %} {{ nick | default: 'friend' }}</p>",
        },
      }),
    );
    const strict = startLivery(sdkOptions(server, { strict: true }));
    const lenient = startLivery(sdkOptions(server));

    await expect(strict.render({ template: "welcome", data: { name: "Ada" } })).rejects.toThrow(
      /plan/,
    );
    expect(
      (await strict.render({ template: "welcome", data: { name: "Ada", plan: "pro" } })).html,
    ).toBe("<p>You're on the pro plan. friend</p>");
    expect((await lenient.render({ template: "welcome", data: { name: "Ada" } })).html).toBe(
      "<p>You're on the  plan. friend</p>",
    );
  });

  test("send() throws on a render failure or a missing bundle instead of resolving", async () => {
    const server = createFakeBundleServer();
    server.publish(makeBundle(5, { welcome: { subject: "Hi", html: broken } }));
    const adapter = { deliver: vi.fn<SendAdapter["deliver"]>(async () => ({})) };
    const strict = startLivery(sdkOptions(server, { strict: true, adapter }));
    const unreachable = startLivery(sdkOptions(server, { strict: true, adapter, fetch: offline }));

    await expect(strict.send({ ...input, to: "a@example.com" })).rejects.toThrow(/no_such_filter/);
    await expect(unreachable.send({ ...input, to: "a@example.com" })).rejects.toThrow(
      NoBundleError,
    );
    expect(adapter.deliver).not.toHaveBeenCalled();
    strict.close();
    unreachable.close();
  });
});

describe("send() with no usable bundle", () => {
  test("resolves with a render failure and calls onError, without throwing", async () => {
    const onError = vi.fn<OnError>();
    const livery = startLivery(sdkOptions(createFakeBundleServer(), { fetch: offline, onError }));

    const result = await livery.send({ ...input, to: "a@example.com" });

    expect(result).toMatchObject({ ok: false, stage: "render", error: expect.any(NoBundleError) });
    expect(onError).toHaveBeenCalledWith(expect.any(NoBundleError), {
      type: "render",
      template: "welcome",
    });
    livery.close();
  });

  test("an onError hook that throws doesn't make send() throw", async () => {
    const livery = startLivery(
      sdkOptions(createFakeBundleServer(), {
        fetch: offline,
        onError: () => {
          throw new Error("hook bug");
        },
      }),
    );

    await expect(livery.send({ ...input, to: "a@example.com" })).resolves.toMatchObject({
      ok: false,
    });
    livery.close();
  });
});
