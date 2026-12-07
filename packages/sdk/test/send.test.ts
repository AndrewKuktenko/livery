import { afterEach, describe, expect, test } from "vitest";
import type { OutgoingEmail, SendAdapter } from "liverymail";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  makeBundle,
  startLivery,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

const acmeTheme = {
  senderName: "Acme Bookings",
  senderAddress: "bookings@acme.example",
  replyTo: "help@acme.example",
};

const bookingConfirmed = {
  subject: "Booking {{ reference }} is confirmed",
  html: "<p>Hi {{ firstName }},</p>",
  text: "Hi {{ firstName }},",
};

/** Records every delivery, like a provider that accepts everything. */
function recordingAdapter(): SendAdapter & { deliveries: OutgoingEmail[] } {
  const deliveries: OutgoingEmail[] = [];
  return {
    deliveries,
    async deliver(email) {
      deliveries.push(email);
      return { id: `<${deliveries.length}@recording.test>` };
    },
  };
}

function liveryWith(theme: Record<string, string>, adapter?: SendAdapter) {
  const server = createFakeBundleServer();
  server.publish(makeBundle(3, { "booking.confirmed": bookingConfirmed }, theme));
  return startLivery({
    apiKey: server.apiKey,
    baseUrl: server.baseUrl,
    fetch: server.fetch,
    publicKeys: server.publicKeys,
    cacheDir: false,
    ...(adapter && { adapter }),
  });
}

const data = { reference: "B-1042", firstName: "Ada" };

/** A well-formed SDK key, for SDKs that never reach a bundle server. */
const anyWorkspaceKey = createFakeBundleServer().apiKey;

/** A Livery API that answers every request with truncated JSON. */
const corrupt: typeof fetch = async () =>
  new Response("{ not json", { headers: { "content-type": "application/json" } });

describe("send()", () => {
  test("renders the Template and delivers its HTML and plain text through the adapter with the Theme's sender fields", async () => {
    const adapter = recordingAdapter();
    const livery = liveryWith(acmeTheme, adapter);

    const result = await livery.send({
      template: "booking.confirmed",
      data,
      to: "ada@example.com",
    });

    expect(adapter.deliveries).toEqual([
      {
        from: { name: "Acme Bookings", address: "bookings@acme.example" },
        replyTo: { address: "help@acme.example" },
        to: ["ada@example.com"],
        subject: "Booking B-1042 is confirmed",
        html: "<p>Hi Ada,</p>",
        text: "Hi Ada,",
      },
    ]);
    expect(result).toEqual({
      ok: true,
      version: 3,
      delivery: { id: "<1@recording.test>" },
    });
  });

  test("accepts several recipients", async () => {
    const adapter = recordingAdapter();
    const livery = liveryWith(acmeTheme, adapter);

    await livery.send({
      template: "booking.confirmed",
      data,
      to: ["ada@example.com", "grace@example.com"],
    });

    expect(adapter.deliveries[0]?.to).toEqual(["ada@example.com", "grace@example.com"]);
  });

  test("leaves out the sender name and reply-to when the Theme doesn't set them", async () => {
    const adapter = recordingAdapter();
    const livery = liveryWith({ senderAddress: "bookings@acme.example" }, adapter);

    await livery.send({ template: "booking.confirmed", data, to: "ada@example.com" });

    const [delivered] = adapter.deliveries;
    expect(delivered?.from).toEqual({ address: "bookings@acme.example" });
    expect(delivered).not.toHaveProperty("replyTo");
  });

  test("renders in the recipient's locale, falling back along its chain", async () => {
    const adapter = recordingAdapter();
    const server = createFakeBundleServer();
    server.publish(
      makeBundle(
        3,
        {
          "booking.confirmed": {
            locales: {
              "en-US": bookingConfirmed,
              fr: { subject: "Réservation {{ reference }} confirmée", html: "<p>Bonjour</p>" },
            },
          },
        },
        acmeTheme,
      ),
    );
    const livery = startLivery({
      apiKey: server.apiKey,
      baseUrl: server.baseUrl,
      fetch: server.fetch,
      publicKeys: server.publicKeys,
      cacheDir: false,
      adapter,
    });

    await livery.send({
      template: "booking.confirmed",
      data,
      locale: "fr-CA",
      to: "ada@example.com",
    });

    expect(adapter.deliveries[0]).toMatchObject({
      from: { name: "Acme Bookings", address: "bookings@acme.example" },
      subject: "Réservation B-1042 confirmée",
      html: "<p>Bonjour</p>",
    });
  });

  test("a locale that isn't a locale tag sends en-US, and the result names it", async () => {
    const adapter = recordingAdapter();
    const livery = liveryWith(acmeTheme, adapter);

    const result = await livery.send({
      template: "booking.confirmed",
      data,
      locale: "french",
      to: "ada@example.com",
    });

    expect(result).toMatchObject({ ok: true, unknownLocale: "french" });
    expect(adapter.deliveries[0]?.subject).toBe("Booking B-1042 is confirmed");
  });

  test("render() on its own returns the sender fields without delivering anything", async () => {
    const adapter = recordingAdapter();
    const livery = liveryWith(acmeTheme, adapter);

    const email = await livery.render({ template: "booking.confirmed", data });

    expect(email).toMatchObject({
      from: { name: "Acme Bookings", address: "bookings@acme.example" },
      replyTo: { address: "help@acme.example" },
    });
    expect(adapter.deliveries).toEqual([]);
  });
});

describe("send() never throws", () => {
  test("a Livery outage resolves with a render failure and nothing is delivered", async () => {
    const adapter = recordingAdapter();
    const livery = startLivery({
      apiKey: anyWorkspaceKey,
      baseUrl: "https://api.livery.test",
      fetch: () => Promise.reject(new TypeError("fetch failed")),
      cacheDir: false,
      adapter,
    });

    const result = await livery.send({ template: "booking.confirmed", data, to: "a@example.com" });

    expect(result).toMatchObject({ ok: false, stage: "render" });
    expect(result.ok || result.error).toBeInstanceOf(Error);
    expect(adapter.deliveries).toEqual([]);
  });

  test("a corrupt bundle resolves with a render failure", async () => {
    const livery = startLivery({
      apiKey: anyWorkspaceKey,
      baseUrl: "https://api.livery.test",
      fetch: corrupt,
      cacheDir: false,
      adapter: recordingAdapter(),
    });

    const result = await livery.send({ template: "booking.confirmed", data, to: "a@example.com" });

    expect(result).toMatchObject({ ok: false, stage: "render" });
  });

  test("an unknown Template resolves with a render failure", async () => {
    const livery = liveryWith(acmeTheme, recordingAdapter());

    const result = await livery.send({ template: "nope", data, to: "a@example.com" });

    expect(result).toMatchObject({ ok: false, stage: "render" });
  });

  test("a Theme with no sender address resolves with a failure before reaching the adapter", async () => {
    const adapter = recordingAdapter();
    const livery = liveryWith({}, adapter);

    const result = await livery.send({ template: "booking.confirmed", data, to: "a@example.com" });

    expect(result).toMatchObject({ ok: false, stage: "deliver" });
    expect(result.ok || result.error.message).toMatch(/sender address/);
    expect(adapter.deliveries).toEqual([]);
  });

  test("an adapter that rejects or throws resolves with a deliver failure", async () => {
    const rejecting: SendAdapter = { deliver: () => Promise.reject(new Error("550 rejected")) };
    const throwing: SendAdapter = {
      deliver: () => {
        throw new Error("boom");
      },
    };

    for (const adapter of [rejecting, throwing]) {
      const result = await liveryWith(acmeTheme, adapter).send({
        template: "booking.confirmed",
        data,
        to: "a@example.com",
      });
      expect(result).toMatchObject({ ok: false, stage: "deliver", version: 3 });
    }
  });

  test("no recipients, or one that isn't an email address, resolves with a deliver failure before reaching the adapter", async () => {
    const adapter = recordingAdapter();
    const livery = liveryWith(acmeTheme, adapter);
    const send = (to: string | string[]) =>
      livery.send({ template: "booking.confirmed", data, to });

    expect(await send([])).toMatchObject({
      ok: false,
      stage: "deliver",
      version: 3,
      error: { message: "send() needs at least one recipient in `to`." },
    });
    for (const to of [
      "not an email",
      "",
      ["ada@example.com", "grace"],
      "a@example.com\r\nBcc: x@y",
    ]) {
      const result = await send(to);
      expect(result).toMatchObject({ ok: false, stage: "deliver" });
      expect(result.ok || result.error.message).toMatch(/^`to(\[1\])?` isn't an email address/);
    }
    expect(adapter.deliveries).toEqual([]);
    expect(await send(["Ada Lovelace <ada@example.com>"])).toMatchObject({ ok: true });
  });

  test("with no adapter configured, send() resolves with a deliver failure", async () => {
    const result = await liveryWith(acmeTheme).send({
      template: "booking.confirmed",
      data,
      to: "a@example.com",
    });

    expect(result).toMatchObject({ ok: false, stage: "deliver" });
    expect(result.ok || result.error.message).toMatch(/adapter/);
  });
});
