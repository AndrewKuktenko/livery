import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import type { VersionCheck } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { classic } from "./fixtures/classic-layout.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

interface PublishFailure {
  error: { code: string; message: string; checks: VersionCheck[] };
}

async function pushTemplates(api: TestApi): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme", classic);
  const quiet = { write: () => true };
  const exitCode = await runCli(["push", "--file", templatesFile], {
    env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
    fetch: api.fetch,
    stdout: quiet,
    stderr: quiet,
  });
  expect(exitCode).toBe(0);
  return workspace;
}

async function draft(workspace: WorkspaceSession, values: Record<string, string>): Promise<void> {
  for (const [path, value] of Object.entries(values)) {
    const response = await workspace.put(path, { value });
    expect({ path, status: response.status }).toEqual({ path, status: 200 });
  }
}

/** A Workspace whose drafts publish cleanly, plus `values` on top. */
async function workspaceWith(
  api: TestApi,
  values: Record<string, string>,
): Promise<WorkspaceSession> {
  const workspace = await pushTemplates(api);
  await draft(workspace, {
    "/v1/templates/booking.confirmed/slots/subject/en-US": "Booking {{ reference }} is confirmed",
    "/v1/templates/booking.confirmed/slots/preheader/en-US": "See you soon",
    "/v1/templates/booking.confirmed/slots/body/en-US": "<p>Hi {{ firstName }}</p>",
    ...values,
  });
  return workspace;
}

async function publishFailure(workspace: WorkspaceSession): Promise<PublishFailure["error"]> {
  const response = await workspace.owner.post("/v1/publish");
  expect(response.status).toBe(422);
  return ((await response.json()) as PublishFailure).error;
}

describe("publish checks", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("a Slot variable the sample payload doesn't have blocks publish, naming the Template, locale and variable", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/fr": "<p>Salut {{ guestCount }}</p>",
    });

    const error = await publishFailure(workspace);

    expect(error.code).toBe("checks_failed");
    expect(error.checks.filter((check) => check.level === "error")).toEqual([
      {
        check: "render",
        level: "error",
        template: "booking.confirmed",
        locale: "fr",
        message: expect.stringContaining("guestCount"),
      },
    ]);
    expect(error.message).toContain("guestCount");
  });

  test("Liquid outside the allowlist is reported as a check result per Slot and locale", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/fr": '{% include "secrets" %}',
    });

    const error = await publishFailure(workspace);

    expect(error.code).toBe("liquid_not_allowed");
    expect(error.checks).toEqual([
      {
        check: "liquid",
        level: "error",
        template: "booking.confirmed",
        locale: "fr",
        message: expect.stringMatching(
          /^Slot "body" \(fr\) of booking.confirmed: \{% include %\} isn't allowed\. Slots can use if/,
        ),
      },
    ]);
  });

  test("MJML errors block publish", async () => {
    // A developer's Layout with a colour MJML can't read (a Theme colour like it is refused when
    // it's saved, and never reaches MJML).
    const workspace = await workspaceWith(api, {});
    const layout = (await (await workspace.get("/v1/layout")).json()) as { mjml: string };
    const stored = await workspace.put("/v1/layout", {
      mjml: layout.mjml.replace("{{ theme.backgroundColor }}", "not-a-colour"),
    });
    expect(stored.status).toBe(200);

    const error = await publishFailure(workspace);

    expect(error.code).toBe("checks_failed");
    expect(error.checks).toEqual([
      {
        check: "mjml",
        level: "error",
        template: "booking.confirmed",
        message: expect.stringContaining("not-a-colour"),
      },
    ]);
  });

  test("HTML over Gmail's clipping size publishes, with a warning that Gmail will cut it off (ADR 0094)", async () => {
    const paragraph = `<p>{{ firstName }} ${"lorem ipsum ".repeat(100)}</p>`;
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US": `{% for i in (1..100) limit: 100 %}${paragraph}{% endfor %}`,
    });

    const published = await workspace.owner.post("/v1/publish");
    expect(published.status).toBe(201);
    const { checks } = (await published.json()) as { checks: { check: string }[] };
    expect(checks.filter((check) => check.check === "size")).toEqual([
      {
        check: "size",
        level: "warning",
        template: "booking.confirmed",
        locale: "en-US",
        message: expect.stringMatching(
          /^booking\.confirmed \(en-US\): Gmail will cut this email off: it is \d+ KB, and Gmail shows about 102 KB of an email and hides the rest behind "View entire message"\. Remove some blocks or split it into two emails$/,
        ),
      },
    ]);
  });

  test("an email just under the clipping size publishes", async () => {
    const paragraph = `<p>{{ firstName }} ${"lorem ipsum ".repeat(100)}</p>`;
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US": `{% for i in (1..70) limit: 70 %}${paragraph}{% endfor %}`,
    });

    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
  });

  test("relative and non-https image and link URLs block publish, each named", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/theme/logoUrl": "http://acme.example/logo.png",
      "/v1/templates/booking.confirmed/slots/body/en-US": [
        '<p><a href="/bookings/{{ reference }}">Manage</a></p>',
        '<p><a href="https://acme.example/help">Help</a> <a href="mailto:help@acme.example">Mail</a></p>',
        '<img src="images/map.png" alt="Map">',
        '<img src="https://acme.example/ok.png" alt="Fine">',
      ].join(""),
    });

    const error = await publishFailure(workspace);

    expect(error.code).toBe("checks_failed");
    expect(error.checks.map(({ check, level, message }) => ({ check, level, message }))).toEqual([
      {
        check: "urls",
        level: "error",
        message:
          "booking.confirmed (en-US): an image comes from acme.example/logo.png, which mail apps won't load. Its address needs to start with https://",
      },
      {
        check: "urls",
        level: "error",
        message:
          'booking.confirmed (en-US): the link "Manage" goes to "/bookings/B-1042", which isn\'t a full web address. Links need to start with https://',
      },
      {
        check: "urls",
        level: "error",
        message:
          'booking.confirmed (en-US): an image comes from "images/map.png", which mail apps won\'t load. Its address needs to start with https://',
      },
    ]);
  });

  test("image URLs in srcset, CSS url(), stylesheets and Outlook's VML are checked too", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US": [
        '<img src="https://acme.example/ok.png" srcset="https://acme.example/ok@2x.png 2x, /hi@3x.png 3x" alt="A">',
        '<picture><source srcset="http://acme.example/a.webp"><img src="https://acme.example/b.png" alt="B"></picture>',
        "<div style=\"background-image: url('img/bg.png')\">x</div>",
        "<style>.hero { background: url(http://acme.example/hero.png) }</style>",
        '<link rel="stylesheet" href="//fonts.example/font.css">',
        '<!--[if mso]><v:rect><v:fill src="http://acme.example/vml-fill.png" /></v:rect><v:image src="vml.png" /><![endif]-->',
        '<div style="background: url(https://acme.example/fine.png)">fine</div>',
      ].join(""),
    });

    const error = await publishFailure(workspace);

    const urls = error.checks.filter((check) => check.check === "urls").map((c) => c.message);
    expect(urls).toEqual([
      'booking.confirmed (en-US): an image comes from "/hi@3x.png", which mail apps won\'t load. Its address needs to start with https://',
      "booking.confirmed (en-US): an image comes from acme.example/a.webp, which mail apps won't load. Its address needs to start with https://",
      'booking.confirmed (en-US): a background image comes from "img/bg.png", which mail apps won\'t load. Its address needs to start with https://',
      "booking.confirmed (en-US): a background image comes from acme.example/hero.png, which mail apps won't load. Its address needs to start with https://",
      'booking.confirmed (en-US): a stylesheet comes from "//fonts.example/font.css", which mail apps won\'t load. Its address needs to start with https://',
      // Outlook fills a shape with a background image.
      "booking.confirmed (en-US): a background image comes from acme.example/vml-fill.png, which mail apps won't load. Its address needs to start with https://",
      'booking.confirmed (en-US): an image comes from "vml.png", which mail apps won\'t load. Its address needs to start with https://',
    ]);
  });

  test("@import, video posters and VML strokes are checked, and a comma inside a srcset URL isn't a separator", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US": [
        '<img src="https://res.example/w_100,h_100/a.png" srcset="https://res.example/w_200,h_200/a.png 2x,https://res.example/w_300,h_300/a.png 3x" alt="A">',
        "<style>@import \"http://acme.example/fonts.css\"; @import 'https://acme.example/ok.css';</style>",
        '<video poster="http://acme.example/poster.png"></video>',
        '<!--[if mso]><v:rect><v:stroke src="stroke.png" /></v:rect><![endif]-->',
      ].join(""),
    });

    const error = await publishFailure(workspace);

    const urls = error.checks.filter((check) => check.check === "urls").map((c) => c.message);
    expect(urls).toEqual([
      "booking.confirmed (en-US): a stylesheet comes from acme.example/fonts.css, which mail apps won't load. Its address needs to start with https://",
      "booking.confirmed (en-US): a video's image comes from acme.example/poster.png, which mail apps won't load. Its address needs to start with https://",
      'booking.confirmed (en-US): an image comes from "stroke.png", which mail apps won\'t load. Its address needs to start with https://',
    ]);
  });

  test("sender fields that can't be sent from block publish", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/theme/senderName": "Harbour\r\nBcc: x@example.test",
      "/v1/theme/senderAddress": "not an address",
      "/v1/theme/replyTo": "help@acme.example\nBcc: everyone@example.test",
    });

    const error = await publishFailure(workspace);

    expect(error.code).toBe("checks_failed");
    expect(error.checks.filter((check) => check.check === "sender")).toEqual([
      {
        check: "sender",
        level: "error",
        message: "the sender name (senderName) can't have line breaks in it",
      },
      {
        check: "sender",
        level: "error",
        message: 'the sender address (senderAddress) "not an address" isn\'t an email address',
      },
      {
        check: "sender",
        level: "error",
        message: expect.stringContaining("the reply-to address (replyTo)"),
      },
    ]);
  });

  test("an image without alt text is a warning that doesn't block, kept on the Version", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US":
        '<p>Hi</p><img src="https://acme.example/map.png">',
    });

    const response = await workspace.owner.post("/v1/publish");

    expect(response.status).toBe(201);
    const warning = {
      check: "alt_text",
      level: "warning",
      template: "booking.confirmed",
      locale: "en-US",
      message:
        "booking.confirmed (en-US): an image has no description (https://acme.example/map.png): write what it shows, for people who can't see images",
    };
    expect(await response.json()).toEqual({ version: 1, checks: [warning] });
    const version = (await (await workspace.get("/v1/versions/1")).json()) as {
      checks: VersionCheck[];
    };
    expect(version.checks).toEqual([warning]);
  });

  test('a Layout image without alt text is a warning too, though MJML writes alt="" for it', async () => {
    const workspace = await workspaceWith(api, {});
    const { mjml } = (await (await workspace.get("/v1/layout")).json()) as { mjml: string };
    const layout = mjml.replace(
      "<mj-text>{{ slot.body }}</mj-text>",
      '<mj-image src="https://acme.example/logo.png" /><mj-image src="https://acme.example/rule.png" alt="" /><mj-text>{{ slot.body }}</mj-text>',
    );
    expect((await workspace.put("/v1/layout", { mjml: layout })).status).toBe(200);

    const response = await workspace.owner.post("/v1/publish");

    expect(response.status).toBe(201);
    expect(((await response.json()) as { checks: VersionCheck[] }).checks).toEqual([
      {
        check: "alt_text",
        level: "warning",
        template: "booking.confirmed",
        message:
          "booking.confirmed: a Layout image has no description (https://acme.example/logo.png): write what it shows, for people who can't see images",
      },
    ]);
  });

  test("a blocked publish leaves the published bundle and the Version history untouched", async () => {
    const workspace = await workspaceWith(api, {});
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    const before = await (await workspace.get("/v1/bundle")).json();

    await draft(workspace, {
      "/v1/templates/booking.confirmed/slots/body/en-US": "<p>Hi {{ firstName }}</p>",
      "/v1/templates/booking.confirmed/slots/body/fr": '<a href="http://acme.example">Lien</a>',
    });
    await publishFailure(workspace);

    expect(await (await workspace.get("/v1/bundle")).json()).toEqual(before);
    const { versions } = (await (await workspace.get("/v1/versions")).json()) as {
      versions: { number: number }[];
    };
    expect(versions.map((version) => version.number)).toEqual([1]);
  });

  test("optional variables used only in if and default don't block publish", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US":
        "<p>Hi {{ nickname | default: firstName }}</p>{% if coupon %}<p>{{ coupon }}</p>{% endif %}",
    });

    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
  });

  test("one run reports every problem: a refused Slot doesn't hide another locale's render error or another Template's missing en-US", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US":
        "{% for n in (1..3) %}{{ n }}{% endfor %}<p>Hi {{ firstName }}</p>",
      "/v1/templates/booking.confirmed/slots/subject/fr": "Réservation {{ guestCount }}",
    });
    const other = await workspace.put("/v1/templates/booking.cancelled", {
      schema: { type: "object" },
      sample: {},
    });
    expect(other.status).toBe(200);
    await draft(workspace, {
      "/v1/templates/booking.cancelled/slots/subject/en-US": "Cancelled",
      "/v1/templates/booking.cancelled/slots/body/fr": "<p>Annulée</p>",
    });

    const error = await publishFailure(workspace);

    expect(error.code).toBe("liquid_not_allowed");
    expect(error.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          check: "liquid",
          template: "booking.confirmed",
          locale: "en-US",
          message: expect.stringContaining("needs a fixed limit"),
        }),
        expect.objectContaining({
          check: "render",
          template: "booking.confirmed",
          locale: "fr",
          message: expect.stringContaining("guestCount"),
        }),
        expect.objectContaining({
          check: "slots",
          template: "booking.cancelled",
          message: expect.stringContaining('no en-US value for Slot "body"'),
        }),
      ]),
    );
    expect(error.checks.filter((check) => check.level === "error")).toHaveLength(3);
  });

  test("a Template with no en-US subject or no body blocks publish, and its preview says so", async () => {
    const workspace = await workspaceWith(api, {});
    const empty = await workspace.put("/v1/templates/a.b", {
      schema: { type: "object" },
      sample: {},
    });
    expect(empty.status).toBe(200);
    const blankSubject = await workspace.put("/v1/templates/c.d", {
      schema: { type: "object" },
      sample: {},
    });
    expect(blankSubject.status).toBe(200);
    await draft(workspace, {
      "/v1/templates/c.d/slots/subject/en-US": "  ",
      "/v1/templates/c.d/slots/body/en-US": "<p>Hello</p>",
    });

    const error = await publishFailure(workspace);
    expect(error.code).toBe("checks_failed");
    expect(error.checks.filter((check) => check.level === "error")).toEqual([
      {
        check: "slots",
        level: "error",
        template: "a.b",
        message: 'a.b has no en-US subject: write its "subject" Slot',
      },
      {
        check: "slots",
        level: "error",
        template: "a.b",
        message: 'a.b has no en-US body: write its "body" Slot',
      },
      {
        check: "slots",
        level: "error",
        template: "c.d",
        message: 'c.d has no en-US subject: write its "subject" Slot',
      },
    ]);

    const preview = await workspace.post("/v1/preview", { template: "a.b" });
    expect(preview.status).toBe(422);
    const { error: previewError } = (await preview.json()) as PublishFailure;
    expect(previewError.message).toContain("a.b has no en-US subject");
    expect(previewError.message).toContain("a.b has no en-US body");
  });

  test("a Slot the Layout doesn't place, and a variable the schema doesn't declare, are warnings", async () => {
    const workspace = await workspaceWith(api, {
      "/v1/templates/booking.confirmed/slots/body/en-US":
        "<p>Hi {{ firstName }}{% for n in (1..2) limit: 2 %}{{ n }}{% endfor %} {{ nickname | default: locale }}</p>",
      "/v1/templates/booking.confirmed/slots/bogus/en-US": "{{ notAVar }}",
      "/v1/templates/booking.confirmed/slots/subject/fr": "{{ booking.id | default: reference }}",
    });

    const response = await workspace.owner.post("/v1/publish");

    expect(response.status).toBe(201);
    const { checks } = (await response.json()) as { checks: VersionCheck[] };
    expect(checks).toHaveLength(4);
    expect(checks).toEqual(
      expect.arrayContaining([
        {
          check: "slots",
          level: "warning",
          template: "booking.confirmed",
          message:
            'Slot "bogus" of booking.confirmed isn\'t placed by the Layout, so no email shows it',
        },
        {
          check: "variables",
          level: "warning",
          template: "booking.confirmed",
          locale: "en-US",
          message:
            'Slot "body" (en-US) of booking.confirmed uses nickname, which its schema doesn\'t declare',
        },
        {
          check: "variables",
          level: "warning",
          template: "booking.confirmed",
          locale: "en-US",
          message:
            'Slot "bogus" (en-US) of booking.confirmed uses notAVar, which its schema doesn\'t declare',
        },
        {
          check: "variables",
          level: "warning",
          template: "booking.confirmed",
          locale: "fr",
          message:
            'Slot "subject" (fr) of booking.confirmed uses booking.id, which its schema doesn\'t declare',
        },
      ]),
    );
  });
});
