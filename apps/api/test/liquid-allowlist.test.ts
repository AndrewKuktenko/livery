import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { classic } from "./fixtures/classic-layout.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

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

async function setSlot(
  workspace: WorkspaceSession,
  slot: string,
  value: string,
  locale = "en-US",
): Promise<void> {
  const response = await workspace.put(`/v1/templates/booking.confirmed/slots/${slot}/${locale}`, {
    value,
  });
  expect(response.status).toBe(200);
}

async function replaceInLayout(workspace: WorkspaceSession, from: string, to: string) {
  const { mjml } = (await (await workspace.get("/v1/layout")).json()) as { mjml: string };
  const response = await workspace.put("/v1/layout", { mjml: mjml.replace(from, to) });
  expect(response.status).toBe(200);
}

async function publishError(
  workspace: WorkspaceSession,
  code = "liquid_not_allowed",
): Promise<string> {
  const response = await workspace.owner.post("/v1/publish");
  expect(response.status).toBe(422);
  const body = (await response.json()) as { error: { code: string; message: string } };
  expect(body.error.code).toBe(code);
  return body.error.message;
}

describe("publish rejects Slot Liquid outside the allowlist", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test.each(["include", "render", "layout"])(
    "rejects the %s tag with an error naming the Slot and the tag",
    async (tag) => {
      const workspace = await pushTemplates(api);
      await setSlot(workspace, "body", `<p>Hi</p>{% ${tag} "secrets" %}`);

      const message = await publishError(workspace);
      expect(message).toContain('Slot "body"');
      expect(message).toContain("booking.confirmed");
      expect(message).toContain(`{% ${tag} %}`);
    },
  );

  test("checks every locale's value, naming the locale", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(workspace, "subject", "Booking");
    await setSlot(workspace, "body", "<p>Hi</p>");
    await setSlot(workspace, "body", '<p>Salut</p>{% include "secrets" %}', "fr");

    const message = await publishError(workspace);
    expect(message).toBe(
      'Slot "body" (fr) of booking.confirmed: {% include %} isn\'t allowed. Slots can use if, elsif, else, unless, case, when and for (with a limit:).',
    );
  });

  test("rejects custom and unlisted tags, naming the Slot and the tag", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(workspace, "subject", "{% assign who = firstName %}Hi {{ who }}");
    await setSlot(workspace, "body", "{% liquid echo firstName %}{% exploit %}");

    const message = await publishError(workspace);
    expect(message).toContain('Slot "subject" (en-US) of booking.confirmed: {% assign %}');
    expect(message).toContain('Slot "body" (en-US) of booking.confirmed: {% liquid %}');
    expect(message).toContain('Slot "body" (en-US) of booking.confirmed: {% exploit %}');
  });

  test("rejects filters outside the fixed list, naming the Slot and the filter", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(workspace, "body", "<p>{{ firstName | upcase | json }}{{ date | sort }}</p>");

    const message = await publishError(workspace);
    expect(message).toContain('Slot "body" (en-US) of booking.confirmed: the "json" filter');
    expect(message).toContain('Slot "body" (en-US) of booking.confirmed: the "sort" filter');
    expect(message).not.toContain('the "upcase" filter');
  });

  test("rejects unlisted filters inside tag arguments too", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(workspace, "subject", "{% unless reference | json %}Hi{% endunless %}");
    await setSlot(workspace, "body", "{% case firstName | sort %}{% when 'A' %}A{% endcase %}");

    const message = await publishError(workspace);
    expect(message).toContain('Slot "subject" (en-US) of booking.confirmed: the "json" filter');
    expect(message).toContain('Slot "body" (en-US) of booking.confirmed: the "sort" filter');
  });

  test("rejects a for loop without a literal limit of at most 100", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(
      workspace,
      "body",
      [
        "{% for a in (1..5) %}{{ a }}{% endfor %}",
        "{% for b in (1..5) limit: reference %}{{ b }}{% endfor %}",
        "{% for c in (1..500) limit: 101 %}{{ c }}{% endfor %}",
      ].join(""),
    );

    const message = await publishError(workspace);
    expect(message).toContain(
      'Slot "body" (en-US) of booking.confirmed: {% for a in (1..5) %} needs',
    );
    expect(message).toContain("{% for b in (1..5) limit: reference %} needs");
    expect(message).toContain("{% for c in (1..500) limit: 101 %} needs");
  });

  test("rejects Liquid that doesn't parse as a syntax error, naming the Slot", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(workspace, "subject", "Booking {{ reference");
    await setSlot(workspace, "body", "{% if firstName %}<p>Hi</p>");

    const message = await publishError(workspace, "liquid_syntax");
    expect(message).toMatch(
      /Slot "subject" \(en-US\) of booking.confirmed: Liquid syntax error: .*not closed/,
    );
    expect(message).toMatch(/Slot "body" \(en-US\) of booking.confirmed: .*not closed/);
  });

  test("a refused tag or filter comes with what Slots can use instead", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(workspace, "subject", "{% assign who = firstName %}{{ who }}");
    await setSlot(workspace, "body", "<p>{{ reference | money }}</p>");

    const message = await publishError(workspace);
    expect(message).toContain(
      "{% assign %} isn't allowed. Slots can use if, elsif, else, unless, case, when and for (with a limit:).",
    );
    expect(message).toMatch(
      /the "money" filter isn't allowed\. Slots can use: abs, append, .*upcase/,
    );
  });

  test("rejects a Slot over 20,000 characters, naming the Slot", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(workspace, "subject", "x".repeat(20_000));
    await setSlot(workspace, "body", `<p>${"x".repeat(19_994)}</p>`);

    const message = await publishError(workspace);
    expect(message).toContain('Slot "body" (en-US) of booking.confirmed: 20001 characters');
    expect(message).not.toContain('Slot "subject"');
  });

  test("publishes Slots that stay inside the allowlist", async () => {
    const workspace = await pushTemplates(api);
    await setSlot(
      workspace,
      "subject",
      "{% if reference %}Booking {{ reference | upcase }}{% endif %}",
    );
    await setSlot(
      workspace,
      "body",
      [
        '<p>Hi {{ firstName | default: "there" | capitalize }},</p>',
        "{% unless date == blank %}<p>{{ date | escape }}</p>{% else %}<p>Soon</p>{% endunless %}",
        "{% case reference %}{% when 'B-1' %}First{% else %}Other{% endcase %}",
        "{% for n in (1..3) limit: 3 %}{{ n | plus: 1 }}{% else %}none{% endfor %}",
        "{% if firstName contains 'A' %}A{% elsif firstName %}B{% endif %}",
      ].join("\n"),
    );

    const response = await workspace.owner.post("/v1/publish");
    expect(response.status).toBe(201);
  });
});

describe("Theme values and the Layout can't smuggle Liquid past the allowlist", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function readyToPublish(): Promise<WorkspaceSession> {
    const workspace = await pushTemplates(api);
    await setSlot(workspace, "subject", "Booking {{ reference }}");
    await setSlot(workspace, "body", "<p>Hi {{ firstName }}</p>");
    return workspace;
  }

  test("a Theme value is text: Liquid in it is shown as written, never run", async () => {
    const workspace = await readyToPublish();
    const footer =
      "{% assign n = 7 | times: 7 %}{{ n }}{{ firstName }}{% for i in (1..3) %}x{% endfor %}";
    expect((await workspace.put("/v1/theme/footer", { value: footer })).status).toBe(200);

    const response = await workspace.post("/v1/preview", { template: "booking.confirmed" });

    expect(response.status).toBe(200);
    const { html, text } = (await response.json()) as { html: string; text: string };
    expect(html).toContain(footer);
    expect(text).toContain(footer);
    expect(html).not.toContain("49");
    expect(html).not.toContain("xxx");
  });

  test("Liquid the Layout outputs literally is shown as written, never run at send", async () => {
    const workspace = await readyToPublish();
    await replaceInLayout(
      workspace,
      "{{ theme.footer }}",
      `{{ theme.footer }}{{ "{{ firstName }}" }}`,
    );

    const response = await workspace.post("/v1/preview", { template: "booking.confirmed" });

    expect(response.status).toBe(200);
    const { html } = (await response.json()) as { html: string };
    expect(html).toContain("{{ firstName }}");
  });

  test.each([
    ["an unlimited loop", "{% for i in (1..300) %}x{% endfor %}", "needs a fixed limit"],
    [
      "a tag outside the allowlist",
      "{% raw %}{{ firstName }}{% endraw %}",
      "{% raw %} isn't allowed",
    ],
    ["a filter outside the allowlist", "{{ theme.footer | json }}", 'the "json" filter'],
  ])("the Layout can't use %s, in preview or publish", async (_, liquid, problem) => {
    const workspace = await readyToPublish();
    await replaceInLayout(workspace, "{{ theme.footer }}", liquid);

    const preview = await workspace.post("/v1/preview", { template: "booking.confirmed" });
    expect(preview.status).toBe(422);
    const message = await publishError(workspace);
    expect(message).toContain("Layout");
    expect(message).toContain(problem);
  });
});
