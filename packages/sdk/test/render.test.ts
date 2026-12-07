import { afterEach, describe, expect, test } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  makeBundle,
  sdkOptions,
  startLivery,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

describe("render()", () => {
  test("returns the published subject, HTML and plain text with the Slot's Liquid filled from the data", async () => {
    const server = createFakeBundleServer();
    server.publish(
      makeBundle(4, {
        "booking.confirmed": {
          subject: "Booking {{ reference }} is confirmed",
          html: '<p style="color:#0a7d5c">Hi {{ firstName }},</p>',
          text: "Hi {{ firstName }},",
        },
      }),
    );
    const livery = startLivery(sdkOptions(server));

    const email = await livery.render({
      template: "booking.confirmed",
      data: { reference: "B-1042", firstName: "Ada" },
    });

    expect(email).toEqual({
      subject: "Booking B-1042 is confirmed",
      html: '<p style="color:#0a7d5c">Hi Ada,</p>',
      text: "Hi Ada,",
      version: 4,
      locale: "en-US",
    });
  });

  test("HTML-escapes data in the body, but not in the plain-text subject", async () => {
    const server = createFakeBundleServer();
    server.publish(
      makeBundle(1, { welcome: { subject: "Welcome, {{ name }}", html: "<p>{{ name }}</p>" } }),
    );
    const livery = startLivery(sdkOptions(server));

    const email = await livery.render({ template: "welcome", data: { name: "Tom & <Jerry>" } });

    expect(email.subject).toBe("Welcome, Tom & <Jerry>");
    expect(email.html).toBe("<p>Tom &amp; &lt;Jerry&gt;</p>");
  });

  test("sends the API key and fetches the bundle once for many renders", async () => {
    const server = createFakeBundleServer();
    server.publish(makeBundle(1, { welcome: { subject: "Hi", html: "<p>Hi</p>" } }));
    const livery = startLivery(sdkOptions(server));

    await livery.render({ template: "welcome", data: {} });
    await livery.render({ template: "welcome", data: {} });

    expect(server.requests.map((r) => new URL(r.url).pathname)).toEqual([
      "/v1/bundle",
      expect.stringMatching(/^\/v1\/bundle\/files\/[0-9a-f]{64}$/),
    ]);
    expect(
      server.requests.every((r) => r.headers.get("authorization") === `Bearer ${server.apiKey}`),
    ).toBe(true);
  });

  test("accepts locales as apps send them, and falls back to en-US for one it can't read", async () => {
    const server = createFakeBundleServer();
    server.publish(
      makeBundle(1, {
        welcome: {
          locales: {
            "en-US": { subject: "Welcome", html: "<p>Welcome</p>" },
            "fr-CA": { subject: "Bienvenue", html: "<p>Bienvenue</p>" },
            "zh-Hant": { subject: "歡迎", html: "<p>歡迎</p>" },
          },
        },
      }),
    );
    const livery = startLivery(sdkOptions(server));
    const render = (locale: string) => livery.render({ template: "welcome", locale, data: {} });

    expect((await render("fr_ca")).locale).toBe("fr-CA");
    expect((await render("FR-ca")).subject).toBe("Bienvenue");
    expect((await render("zh-Hant-TW")).subject).toBe("歡迎");
    expect((await render("not a locale!")).locale).toBe("en-US");
    expect((await render("")).locale).toBe("en-US");
  });

  test("a locale that isn't a locale tag renders en-US and the result names it; strict mode throws", async () => {
    const server = createFakeBundleServer();
    server.publish(
      makeBundle(1, {
        welcome: {
          locales: {
            "en-US": { subject: "Welcome", html: "<p>Welcome</p>" },
            fr: { subject: "Bienvenue", html: "<p>Bienvenue</p>" },
          },
        },
      }),
    );
    const livery = startLivery(sdkOptions(server));
    const strict = startLivery(sdkOptions(server, { strict: true }));
    const render = (locale?: string) => livery.render({ template: "welcome", locale, data: {} });

    expect(await render("french")).toMatchObject({ locale: "en-US", unknownLocale: "french" });
    expect(await render("not a locale!")).toMatchObject({ unknownLocale: "not a locale!" });
    for (const locale of ["fr_ca", "de", "zh-Hant-TW", "es-419", "", undefined]) {
      expect(await render(locale)).not.toHaveProperty("unknownLocale");
    }
    await expect(
      strict.render({ template: "welcome", locale: "french", data: {} }),
    ).rejects.toThrow(
      `locale "french" isn't a locale tag. Use one such as fr, en-US, zh-Hant or es-419.`,
    );
    expect((await strict.render({ template: "welcome", locale: "fr-CA", data: {} })).subject).toBe(
      "Bienvenue",
    );
  });
});

const datesBundle = (theme: Record<string, string> = {}) =>
  makeBundle(
    1,
    {
      "booking.confirmed": {
        subject: '{{ checkIn | date: "%b %d, %Y" }} at {{ arrives | date: "%H:%M" }}',
        html: "<p>x</p>",
      },
    },
    theme,
  );

describe("dates", () => {
  const data = { checkIn: "2026-01-01", arrives: "2026-01-01T15:30:00Z" };

  test("render in UTC by default, whatever the host's timezone, and a date with no time shows as written", async () => {
    const server = createFakeBundleServer();
    server.publish(datesBundle());
    const livery = startLivery(sdkOptions(server));

    const email = await livery.render({ template: "booking.confirmed", data });

    expect(email.subject).toBe("Jan 01, 2026 at 15:30");
  });

  test("follow the Theme's timeZone, and a render's own timeZone over it", async () => {
    const server = createFakeBundleServer();
    server.publish(datesBundle({ timeZone: "America/New_York" }));
    const livery = startLivery(sdkOptions(server));

    const byTheme = await livery.render({ template: "booking.confirmed", data });
    const byRender = await livery.render({
      template: "booking.confirmed",
      data,
      timeZone: "Asia/Tokyo",
    });

    expect(byTheme.subject).toBe("Jan 01, 2026 at 10:30");
    expect(byRender.subject).toBe("Jan 01, 2026 at 00:30");
  });
});
