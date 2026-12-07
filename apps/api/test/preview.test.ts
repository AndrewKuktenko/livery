import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { classic } from "./fixtures/classic-layout.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

async function draft(workspace: WorkspaceSession, values: Record<string, string>): Promise<void> {
  for (const [path, value] of Object.entries(values)) {
    const response = await workspace.put(path, { value });
    expect({ path, status: response.status }).toEqual({ path, status: 200 });
  }
}

/** A Workspace with `booking.confirmed` pushed and drafts that publish cleanly, plus `values`. */
async function workspaceWith(
  api: TestApi,
  values: Record<string, string> = {},
): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme", classic);
  const quiet = { write: () => true };
  const exitCode = await runCli(["push", "--file", templatesFile], {
    env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
    fetch: api.fetch,
    stdout: quiet,
    stderr: quiet,
  });
  expect(exitCode).toBe(0);
  await draft(workspace, {
    "/v1/templates/booking.confirmed/slots/subject/en-US": "Booking {{ reference }} is confirmed",
    "/v1/templates/booking.confirmed/slots/preheader/en-US": "See you soon",
    "/v1/templates/booking.confirmed/slots/body/en-US": "<p>Hi {{ firstName }}</p>",
    ...values,
  });
  return workspace;
}

describe("preview", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("renders the current draft with the Template's sample payload, before anything is published", async () => {
    const workspace = await workspaceWith(api);

    const response = await workspace.post("/v1/preview", { template: "booking.confirmed" });

    expect(response.status).toBe(200);
    const preview = (await response.json()) as Record<string, unknown>;
    expect(preview).toMatchObject({
      subject: "Booking B-1042 is confirmed",
      locale: "en-US",
      checks: [],
    });
    expect(preview.html).toContain("Hi Ada");
    expect(preview.text).toContain("Hi Ada");
  });

  test("with live, renders what's published rather than the drafts, and is 404 before a publish", async () => {
    const workspace = await workspaceWith(api);
    const before = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      live: true,
    });
    expect(before.status).toBe(404);

    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    await draft(workspace, {
      "/v1/templates/booking.confirmed/slots/body/en-US": "<p>Bye {{ firstName }}</p>",
    });

    const live = (await (
      await workspace.post("/v1/preview", { template: "booking.confirmed", live: true })
    ).json()) as { html: string };
    const drafted = (await (
      await workspace.post("/v1/preview", { template: "booking.confirmed" })
    ).json()) as { html: string };
    expect(live.html).toContain("Hi Ada");
    expect(drafted.html).toContain("Bye Ada");
  });

  test("renders the email in the nearest locale of the chain, with the Workspace's Theme", async () => {
    const workspace = await workspaceWith(api);
    await draft(workspace, {
      "/v1/templates/booking.confirmed/slots/body/fr": "<p>Bonjour {{ firstName }}</p>",
      "/v1/theme/footer": "Harbour footer",
    });

    const response = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      locale: "fr-CA",
    });

    expect(response.status).toBe(200);
    const preview = (await response.json()) as { html: string; locale: string };
    expect(preview.locale).toBe("fr");
    expect(preview.html).toContain("Bonjour Ada");
    expect(preview.html).toContain("Harbour footer");
  });

  test("renders with the payload it is given instead of the sample", async () => {
    const workspace = await workspaceWith(api);

    const response = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      data: { firstName: "Grace", reference: "B-7", date: "1 June" },
    });

    const preview = (await response.json()) as { subject: string; html: string };
    expect(preview.subject).toBe("Booking B-7 is confirmed");
    expect(preview.html).toContain("Hi Grace");
  });

  test("the default Layout sets the language and title from the email, and shows a preheader", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/subject/fr": "Réservation {{ reference }} & co",
      "/v1/templates/booking.confirmed/slots/body/fr": "<p>Salut {{ firstName }}</p>",
      "/v1/templates/booking.confirmed/slots/preheader/en-US": "See you on {{ date }}",
    });

    const french = (await (
      await workspace.post("/v1/preview", { template: "booking.confirmed", locale: "fr-CA" })
    ).json()) as { html: string; text: string };
    expect(french.html).toMatch(/<html lang="fr"/);
    expect(french.html).toContain("<title>Réservation B-1042 &amp; co</title>");
    expect(french.html).toMatch(/<div style="display:none;[^"]*">See you on 12 May/);
    expect(french.text).toBe("Salut Ada");

    const english = (await (
      await workspace.post("/v1/preview", { template: "booking.confirmed" })
    ).json()) as { html: string };
    expect(english.html).toMatch(/<html lang="en-US"/);
    expect(english.html).toContain("<title>Booking B-1042 is confirmed</title>");
  });

  test("without a preheader Slot the email has no preview text", async () => {
    const workspace = await workspaceWith(api);
    await workspace.delete("/v1/templates/booking.confirmed/slots/preheader/en-US");

    const response = await workspace.post("/v1/preview", { template: "booking.confirmed" });

    expect(((await response.json()) as { html: string }).html).not.toContain("display:none");
  });

  test("checks the payload it is given against the Template's schema, as warnings", async () => {
    const workspace = await workspaceWith(api);

    const response = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      data: { firstName: 3, reference: "B-7" },
    });

    expect(response.status).toBe(200);
    const preview = (await response.json()) as { subject: string; html: string; checks: unknown };
    expect(preview.html).toContain("Hi 3");
    expect(preview.checks).toEqual([
      {
        check: "data",
        level: "warning",
        template: "booking.confirmed",
        message: expect.stringMatching(
          /^The data doesn't match booking\.confirmed's schema: date: /,
        ),
      },
      {
        check: "data",
        level: "warning",
        template: "booking.confirmed",
        message: expect.stringMatching(
          /^The data doesn't match booking\.confirmed's schema: firstName: .*string/,
        ),
      },
    ]);

    const sample = await workspace.post("/v1/preview", { template: "booking.confirmed" });
    expect(((await sample.json()) as { checks: unknown[] }).checks).toEqual([]);
  });

  test("a draft a publish would refuse fails with the publish's code and checks", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US":
        '<p><img src="http://x.test/a.png" alt="a"></p>',
    });

    const response = await workspace.post("/v1/preview", { template: "booking.confirmed" });

    expect(response.status).toBe(422);
    const { error } = (await response.json()) as {
      error: { code: string; checks: { check: string; level: string }[] };
    };
    expect(error.code).toBe("checks_failed");
    expect(error.checks).toContainEqual(expect.objectContaining({ check: "urls", level: "error" }));
  });

  test("asked for an unfinished draft, it renders what a publish would refuse, with those checks; a draft that doesn't compile still fails", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US":
        '<p>Hi {{ firstName }}</p><p><a href="http://x.test/book">Book</a></p>',
    });

    const response = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      unfinished: true,
    });

    expect(response.status).toBe(200);
    const preview = (await response.json()) as { html: string; checks: object[] };
    expect(preview.html).toContain("Hi Ada");
    expect(preview.checks).toContainEqual(
      expect.objectContaining({ check: "urls", level: "error" }),
    );

    // What could harm whoever opens it isn't rendered, unfinished or not (docs/adr/0092).
    await draft(workspace, {
      "/v1/templates/booking.confirmed/slots/body/en-US":
        '<p>Hi {{ firstName }}</p><p><img src="http://x.test/a.png" alt="a"></p>',
    });
    const unsafe = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      unfinished: true,
    });
    expect(unsafe.status).toBe(422);
    expect(await unsafe.json()).toMatchObject({
      error: { code: "checks_failed", checks: [{ check: "urls", level: "error", unsafe: true }] },
    });

    await draft(workspace, {
      "/v1/templates/booking.confirmed/slots/body/en-US": "<p>Hi {{ firstName </p>",
    });
    const broken = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      unfinished: true,
    });
    expect(broken.status).toBe(422);
    expect(await broken.json()).toMatchObject({ error: { code: "liquid_syntax" } });
  });

  test("a broken draft of another Template doesn't block this preview", async () => {
    const workspace = await workspaceWith(api);
    const other = await workspace.put("/v1/templates/password.reset", {
      schema: { type: "object", properties: {} },
      sample: {},
    });
    expect(other.status).toBe(200);
    await draft(workspace, {
      "/v1/templates/password.reset/slots/subject/en-US": "Reset",
      "/v1/templates/password.reset/slots/body/en-US": '<a href="http://x.test">Reset</a>',
    });

    const booking = await workspace.post("/v1/preview", { template: "booking.confirmed" });
    const reset = await workspace.post("/v1/preview", { template: "password.reset" });

    expect([booking.status, reset.status]).toEqual([200, 422]);
    expect(((await booking.json()) as { html: string }).html).toContain("Hi Ada");
  });

  test("is exactly what the SDK renders once published", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US":
        '<p>Hi {{ firstName }}, see you on {{ date }}. <a href="https://example.com">Manage</a></p>',
    });
    const previewed = (await (
      await workspace.post("/v1/preview", { template: "booking.confirmed" })
    ).json()) as { subject: string; html: string; text: string };

    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    const sent = await createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    }).render({
      template: "booking.confirmed",
      data: { firstName: "Ada", reference: "B-1042", date: "12 May" },
    });

    expect({ subject: sent.subject, html: sent.html, text: sent.text }).toEqual({
      subject: previewed.subject,
      html: previewed.html,
      text: previewed.text,
    });
  });

  test("an unknown Template is 404", async () => {
    const workspace = await workspaceWith(api);

    const template = await workspace.post("/v1/preview", { template: "booking.cancelled" });

    expect(template.status).toBe(404);
    expect(await template.json()).toEqual({
      error: { code: "not_found", message: 'No Template "booking.cancelled"' },
    });
  });

  test("stores nothing: no Version is published and the audit log stays clean", async () => {
    const workspace = await workspaceWith(api);
    const auditBefore = await (await workspace.owner.get("/v1/audit")).json();

    expect((await workspace.post("/v1/preview", { template: "booking.confirmed" })).status).toBe(
      200,
    );
    expect((await workspace.post("/v1/checks")).status).toBe(200);

    expect((await workspace.get("/v1/bundle")).status).toBe(404);
    expect(await (await workspace.owner.get("/v1/audit")).json()).toEqual(auditBefore);
  });

  test("Editors can preview and run checks", async () => {
    const workspace = await workspaceWith(api);
    const editor = await workspace.addMember("editor");

    const previewed = await editor.post("/v1/preview", { template: "booking.confirmed" });
    const checked = await editor.post("/v1/checks");

    expect([previewed.status, checked.status]).toEqual([200, 200]);
  });

  test("SDK keys can't preview", async () => {
    const workspace = await workspaceWith(api);
    const sdk = workspace.withKey(await workspace.owner.createKey("send"));

    const response = await sdk.post("/v1/preview", { template: "booking.confirmed" });

    expect(response.status).toBe(403);
  });
});

describe("check runs", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("drafts that would publish pass, with their warnings", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US": '<p><img src="https://x.test/a.png"></p>',
    });

    const response = await workspace.post("/v1/checks");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      passed: true,
      checks: [
        {
          check: "alt_text",
          level: "warning",
          template: "booking.confirmed",
          locale: "en-US",
          message: expect.any(String),
        },
      ],
    });
  });

  test("drafts a publish would refuse fail with the publish's code, message and checks", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/fr": "<p>Salut {{ guestCount }}</p>",
    });

    const response = await workspace.post("/v1/checks");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      passed: false,
      checks: [
        {
          check: "variables",
          level: "warning",
          template: "booking.confirmed",
          locale: "fr",
          message: expect.stringContaining("guestCount"),
        },
        {
          check: "render",
          level: "error",
          template: "booking.confirmed",
          locale: "fr",
          message: expect.stringContaining("guestCount"),
        },
      ],
      error: { code: "checks_failed", message: expect.stringContaining("guestCount") },
    });
  });
});
