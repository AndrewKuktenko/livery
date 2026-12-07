/**
 * The editor's error reports (Sentry) and product events (PostHog), docs/adr/0112. The suite's
 * API sets no telemetry, so the editor must load neither SDK. With settings in the page (put
 * there here as the API would), what the SDKs would send is read from intercepted requests:
 * the person by their opaque ID only, the environment on everything, and none of the page's
 * content, the person's email, or an address's query and fragment.
 */
import { gunzipSync } from "node:zlib";
import { expect, test, type Page, type Request } from "@playwright/test";
import { EDITOR_TELEMETRY_ELEMENT_ID, type EditorTelemetry } from "@livery/contract";
import { linkIn, seedPerson, signIn } from "./seed.ts";
import { openTemplateNamed } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada Lovelace-SAMPLE" },
  slots: { subject: "Your booking SLOT-TEXT", body: "<p>Hi {{ firstName }}</p>" },
};

/** Sends the test the email's own Send test offers: to the person's own address. */
async function sendTest(page: Page): Promise<void> {
  await page.getByRole("main").getByRole("button", { name: "Send test" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await dialog.getByRole("button", { name: "Send test" }).click();
  await expect(dialog.getByRole("status")).toContainText("Sent a test to");
  await page.keyboard.press("Escape");
}

test("with no telemetry settings, the editor loads neither SDK and reports nothing", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  const person = await seedPerson({ Acme: booking });

  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await sendTest(page);

  expect(await page.locator(`#${EDITOR_TELEMETRY_ELEMENT_ID}`).count()).toBe(0);
  expect(requests.filter((url) => /sentry|posthog/i.test(url))).toEqual([]);
  expect(await page.evaluate(() => "__SENTRY__" in window)).toBe(false);
});

const SENTRY_HOST = "https://o1.ingest.us.sentry.io";
const POSTHOG_HOST = "https://posthog.livery.test";
const TELEMETRY: EditorTelemetry = {
  environment: "staging",
  release: "livery@e2e",
  sentryDsn: `${SENTRY_HOST}/2`.replace("https://", "https://browserkey@"),
  posthog: { key: "phc_e2e_token", host: POSTHOG_HOST },
};

/** A PostHog request's events, whatever the SDK packed them in. */
function postHogEvents(request: Request): { event: string; properties: Record<string, unknown> }[] {
  const raw = request.postDataBuffer();
  if (!raw) return [];
  const gzipped = raw[0] === 0x1f && raw[1] === 0x8b;
  let text = (gzipped ? gunzipSync(raw) : raw).toString();
  const form = text.startsWith("data=") ? new URLSearchParams(text).get("data") : null;
  if (form) text = Buffer.from(form, "base64").toString();
  const body = JSON.parse(text) as unknown;
  const list = Array.isArray(body) ? body : ((body as { batch?: unknown[] }).batch ?? [body]);
  return list as { event: string; properties: Record<string, unknown> }[];
}

test("with settings, errors and events name the person by ID only, and carry nothing they saw", async ({
  page,
}) => {
  // As the API does in production (apps/api/src/editor-telemetry.ts).
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const script = `<script type="application/json" id="${EDITOR_TELEMETRY_ELEMENT_ID}">${JSON.stringify(TELEMETRY)}</script>`;
    await route.fulfill({
      response,
      body: (await response.text()).replace("</head>", `${script}</head>`),
    });
  });
  const sentry: string[] = [];
  await page.route(`${SENTRY_HOST}/**`, async (route) => {
    sentry.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, body: "{}" });
  });
  const events: { event: string; properties: Record<string, unknown> }[] = [];
  const posthogUrls: string[] = [];
  await page.route(`${POSTHOG_HOST}/**`, async (route) => {
    posthogUrls.push(route.request().url());
    events.push(...postHogEvents(route.request()));
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });

  // PostHog drops a browser driven by automation as a bot: this one reads as a person's.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    Object.defineProperty(navigator, "userAgentData", { get: () => undefined });
  });
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  const personId = await page.evaluate(async () => {
    const session = (await (await fetch("/v1/auth/get-session")).json()) as {
      user: { id: string };
    };
    return session.user.id;
  });
  await openTemplateNamed(page, "booking.confirmed");
  await sendTest(page);
  // An address with a query and a fragment, then an error the editor didn't catch.
  await page.evaluate(() => {
    history.pushState({}, "", "/probe?email=QUERY-SECRET#HASH-SECRET");
    setTimeout(() => {
      throw new Error("telemetry probe");
    });
  });

  await expect.poll(() => sentry.join("\n")).toContain("telemetry probe");
  // PostHog sends in batches, a few seconds apart.
  await expect
    .poll(() => events.map((e) => `${e.event} ${String(e.properties.$pathname)}`), {
      timeout: 20_000,
    })
    .toEqual(
      expect.arrayContaining(
        ["signed in /sign-in", "test sent /w/", "$pageview /probe"].map(
          (start) => expect.stringContaining(start) as unknown,
        ),
      ),
    );
  expect(events.find((e) => e.properties.$pathname === "/probe")?.properties.$current_url).toMatch(
    /\/probe$/,
  );

  const error = sentry
    .flatMap((envelope) => envelope.split("\n"))
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .find((item) => JSON.stringify(item.exception ?? "").includes("telemetry probe")) as {
    environment: string;
    release: string;
    user: unknown;
    request: { url: string; headers?: unknown };
    breadcrumbs?: { category?: string }[];
  };
  expect(error).toMatchObject({ environment: "staging", release: "livery@e2e" });
  expect(error.user).toEqual({ id: personId });
  expect(error.request).toEqual({ url: expect.stringMatching(/\/probe$/) as unknown });
  expect(
    (error.breadcrumbs ?? []).filter(
      (b) => b.category === "console" || b.category?.startsWith("ui."),
    ),
  ).toEqual([]);

  for (const event of events) {
    expect(event.properties.environment).toBe("staging");
    if (!event.event.startsWith("$")) expect(event.properties.distinct_id).toBe(personId);
  }
  // No profile, recording, survey or flag requests: only the events themselves.
  expect(posthogUrls.filter((url) => !/\/(e|i\/v0\/e|batch)\//.test(url))).toEqual([]);

  const everything = [...sentry, JSON.stringify(events)].join("\n");
  for (const secret of [
    person.email,
    person.password,
    "QUERY-SECRET",
    "HASH-SECRET",
    "Ada Lovelace-SAMPLE",
    "SLOT-TEXT",
    "livery.session_token",
  ]) {
    expect(everything).not.toContain(secret);
  }
});

/** The page with telemetry set, as the API serves it in production, and the events it sends. */
async function watchEvents(page: Page) {
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const script = `<script type="application/json" id="${EDITOR_TELEMETRY_ELEMENT_ID}">${JSON.stringify(TELEMETRY)}</script>`;
    await route.fulfill({
      response,
      body: (await response.text()).replace("</head>", `${script}</head>`),
    });
  });
  await page.route(`${SENTRY_HOST}/**`, (route) => route.fulfill({ status: 200, body: "{}" }));
  const events: { event: string; properties: Record<string, unknown> }[] = [];
  await page.route(`${POSTHOG_HOST}/**`, async (route) => {
    events.push(...postHogEvents(route.request()));
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  // PostHog drops a browser driven by automation as a bot: this one reads as a person's.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    Object.defineProperty(navigator, "userAgentData", { get: () => undefined });
  });
  return events;
}

test("a sign-in by an emailed link is counted, though its page opens signed in", async ({
  page,
}) => {
  const events = await watchEvents(page);
  const person = await seedPerson({ Acme: booking });
  await page.goto("/");
  await page.getByLabel("Email").fill(person.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    `We emailed a sign-in link to ${person.email}`,
  );
  // The link is the API's and redirects to the editor. A page reached through a redirect can't
  // be given the settings here, so the link is opened with the browser's cookies and the page
  // it leads to is opened after it, as the browser would.
  const link = await linkIn(person.email, "Sign in to Livery");
  const opened = await page.request.get(link, { maxRedirects: 0 });
  await page.goto(opened.headers().location ?? "/");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();

  await expect
    .poll(() => events.filter((event) => event.event === "signed in").length, { timeout: 20_000 })
    .toBe(1);
});

test("analytics keep nothing in the browser, and a page loaded again isn't a second sign-in", async ({
  page,
  context,
}) => {
  const events = await watchEvents(page);
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  const personId = await page.evaluate(async () => {
    const session = (await (await fetch("/v1/auth/get-session")).json()) as {
      user: { id: string };
    };
    return session.user.id;
  });
  // What the editor kept there before (an ID in localStorage) goes on the next page load.
  await page.evaluate(() => localStorage.setItem("ph_phc_e2e_posthog", '{"distinct_id":"old"}'));
  const signIns = () => events.filter((event) => event.event === "signed in").length;
  await expect.poll(signIns, { timeout: 20_000 }).toBe(1);

  // The same person, the same session, the page loaded again: they are still named, by their
  // ID, and it isn't counted as signing in.
  await page.reload();
  await openTemplateNamed(page, "booking.confirmed");
  await expect
    .poll(() => events.filter((event) => event.event === "$pageview").length, { timeout: 20_000 })
    .toBeGreaterThan(2);
  const afterReload = events.slice(
    events.findLastIndex((event) => event.event === "signed in") + 1,
  );
  expect(afterReload.some((event) => event.properties.distinct_id === personId)).toBe(true);
  expect(signIns()).toBe(1);

  // Nothing of the analytics is written to the device: no cookie, and nothing in storage.
  const stored = await page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }));
  expect([...stored.local, ...stored.session].filter((key) => /^ph_|posthog/i.test(key))).toEqual(
    [],
  );
  expect(
    (await context.cookies()).map((cookie) => cookie.name).filter((name) => name.startsWith("ph_")),
  ).toEqual([]);
});
