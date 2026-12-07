/**
 * "Ready to send?" (spec #50, docs/adr/0058): the publish checks the review before a publish
 * lists, in two lists. Must-fix ones (errors) block the publish: a link to a page that isn't
 * there, an image with no description. Worth-a-look ones (warnings) never do: a link whose site
 * fails or can't be reached, a long subject, no preview text, what spam filters look for. Each
 * names the block (`element`) it's about. On the built-in Starters only Blank's instruction text
 * fires (`starter_text`, must-fix).
 */
import { BUILT_IN_STARTERS } from "@livery/compile";
import type { CheckRun, VersionCheck } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createLinkChecker } from "../src/link-checks.ts";
import { startFixtureSites, type FixtureSites } from "./fixtures/sites.ts";
import { createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const schema = {
  type: "object",
  properties: { firstName: { type: "string" }, bookingUrl: { type: "string" } },
};
const sample = { firstName: "Ada", bookingUrl: "https://nowhere.example/b/1" };
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;

/** The checks "Ready to send?" adds. */
const READY_CHECKS: readonly VersionCheck["check"][] = [
  "links",
  "subject_length",
  "preview_text",
  "spam_words",
];

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

let sites: FixtureSites;
let api: TestApi;
beforeAll(async () => {
  sites = await startFixtureSites();
  api = await createTestApi({
    links: createLinkChecker({
      network: sites.network({ "intranet.corp": ["10.0.0.7"] }),
      timeoutMs: 500,
    }),
  });
});
afterAll(async () => {
  await api.close();
  await sites.close();
});

/** The checks a run on the drafts finds (`POST /v1/checks`). */
async function checkRun(workspace: WorkspaceSession): Promise<CheckRun> {
  return (await (await ok(workspace.owner.post("/v1/checks"))).json()) as CheckRun;
}

function ready(checks: VersionCheck[]): VersionCheck[] {
  return checks.filter((check) => READY_CHECKS.includes(check.check));
}

/**
 * A Workspace with one email: its subject, preview text and design, with Element Slots `texts`.
 */
async function designed(
  elements: unknown[],
  texts: Record<string, string> = {},
  { subject = "Your booking", preheader = "See you soon" } = {},
): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Harbour");
  await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
  await ok(workspace.put(slotPath("subject"), { value: subject }));
  if (preheader !== "") await ok(workspace.put(slotPath("preheader"), { value: preheader }));
  await ok(
    workspace.put(`/v1/templates/${template}/body-design`, { design: { version: 1, elements } }),
  );
  for (const [slot, value] of Object.entries(texts)) {
    await ok(workspace.put(slotPath(slot), { value }));
  }
  return workspace;
}

const button = (id: string, url: string) => ({ id, type: "button", url });

describe("broken links", () => {
  test("a link to a page that isn't there must be fixed: the publish is refused", async () => {
    sites.on("/gone", { status: 404 });
    const workspace = await designed([button("el_book", `${sites.https()}/gone`)], {
      "el_book.label": "Book",
    });

    const run = await checkRun(workspace);
    expect(run.passed).toBe(false);
    const broken = {
      check: "links",
      level: "error",
      template,
      element: "el_book",
      message: expect.stringContaining(`${sites.https()}/gone`),
    };
    expect(ready(run.checks)).toEqual([broken]);

    const refused = await workspace.owner.post("/v1/publish");
    expect(refused.status).toBe(422);
    const { error } = (await refused.json()) as { error: { checks: VersionCheck[] } };
    expect(ready(error.checks)).toEqual([broken]);
  });

  test("links in text blocks, images and social icons are checked too, and a 410 is broken", async () => {
    sites.on("/old-terms", { status: 410 });
    sites.on("/missing-photo-page", { status: 404 });
    sites.on("/missing-profile", { status: 404 });
    const workspace = await designed(
      [
        { id: "el_note", type: "text" },
        {
          id: "el_photo",
          type: "image",
          src: "https://cdn.harbour.example/a.jpg",
          href: `${sites.https()}/missing-photo-page`,
        },
        {
          id: "el_follow",
          type: "social",
          items: [{ network: "instagram", href: `${sites.https()}/missing-profile` }],
        },
      ],
      {
        "el_note.text": `<p>Read the <a href="${sites.https()}/old-terms">terms</a>.</p>`,
        "el_photo.alt": "The harbour",
      },
    );

    const found = ready((await checkRun(workspace)).checks);
    expect(found.map(({ check, level, element }) => ({ check, level, element }))).toEqual([
      { check: "links", level: "error", element: "el_note" },
      { check: "links", level: "error", element: "el_photo" },
      { check: "links", level: "error", element: "el_follow" },
    ]);
  });

  test("a site that fails, can't be found, is too slow or is private is worth a look, not a block", async () => {
    sites.on("/down", { status: 503 });
    sites.on("/slow", { status: 200, delay: 2000 });
    const workspace = await designed(
      [
        button("el_down", `${sites.https()}/down`),
        button("el_nowhere", "https://nowhere.invalid/"),
        button("el_slow", `${sites.https()}/slow`),
        button("el_inside", "https://intranet.corp/"),
      ],
      Object.fromEntries(
        ["el_down", "el_nowhere", "el_slow", "el_inside"].map((id) => [`${id}.label`, "Open"]),
      ),
    );

    const run = await checkRun(workspace);
    expect(run.passed).toBe(true);
    expect(
      ready(run.checks).map(({ check, level, element }) => ({ check, level, element })),
    ).toEqual([
      { check: "links", level: "warning", element: "el_down" },
      { check: "links", level: "warning", element: "el_nowhere" },
      { check: "links", level: "warning", element: "el_slow" },
      { check: "links", level: "warning", element: "el_inside" },
    ]);
    await ok(workspace.owner.post("/v1/publish"));
  });

  test("a page that refuses HEAD is asked with GET, and redirects are followed", async () => {
    sites.on("HEAD /no-head", { status: 405 });
    sites.on("GET /no-head", { status: 200, body: "fine" });
    sites.on("/moved", { status: 301, headers: { location: "/here" } });
    sites.on("/here", { status: 200 });
    sites.on("/moved-to-nothing", { status: 302, headers: { location: "/gone-too" } });
    sites.on("/gone-too", { status: 404 });
    const workspace = await designed(
      [
        button("el_get", `${sites.https()}/no-head`),
        button("el_moved", `${sites.https()}/moved`),
        button("el_lost", `${sites.https()}/moved-to-nothing`),
      ],
      { "el_get.label": "A", "el_moved.label": "B", "el_lost.label": "C" },
    );

    expect(
      ready((await checkRun(workspace)).checks).map(({ level, element }) => ({ level, element })),
    ).toEqual([{ level: "error", element: "el_lost" }]);
  });

  test("links built from personal details, mailto: and tel: links aren't fetched", async () => {
    const before = sites.requests.length;
    const workspace = await designed(
      [button("el_mine", "{{ bookingUrl }}"), { id: "el_contact", type: "text" }],
      {
        "el_mine.label": "Your booking",
        "el_contact.text":
          '<p><a href="mailto:hi@harbour.example">Email</a> or <a href="tel:+15550100">call</a> us.</p>',
      },
    );
    expect(ready((await checkRun(workspace)).checks)).toEqual([]);
    expect(sites.requests.length).toBe(before);
  });

  test("each link is fetched once for a run and the publish after it", async () => {
    sites.on("/once", { status: 200 });
    const url = `${sites.https()}/once`;
    const workspace = await designed(
      [button("el_a", url), button("el_b", url), { id: "el_c", type: "text" }],
      { "el_a.label": "A", "el_b.label": "B", "el_c.text": `<p><a href="${url}">C</a></p>` },
    );
    const asked = () => sites.requests.filter((request) => request.endsWith(" /once")).length;

    expect(ready((await checkRun(workspace)).checks)).toEqual([]);
    await ok(workspace.owner.post("/v1/publish"));
    expect(asked()).toBe(1);
  });

  test("an email with very many slow links: at most 50 are fetched, and the checks stop in time", async () => {
    // Each answers after 2 s, within a fetch's time limit; a check run waits 1 s in all here.
    const urls = Array.from({ length: 80 }, (_, n) => `${sites.https()}/slow/${String(n)}`);
    for (const url of urls) sites.on(new URL(url).pathname, { status: 200, delay: 2000 });
    const patient = await createTestApi({
      links: createLinkChecker({ network: sites.network(), timeoutMs: 5000, runTimeoutMs: 1000 }),
    });
    try {
      const workspace = await patient.createWorkspace("Many links");
      await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
      await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
      await ok(workspace.put(slotPath("preheader"), { value: "See you soon" }));
      await ok(
        workspace.put(`/v1/templates/${template}/body-design`, {
          design: { version: 1, elements: [{ id: "el_note", type: "text" }] },
        }),
      );
      const text = urls.map((url) => `<a href="${url}">${url}</a>`).join(" ");
      await ok(workspace.put(slotPath("el_note.text"), { value: `<p>${text}</p>` }));

      const started = performance.now();
      const published = await ok(workspace.owner.post("/v1/publish"));
      expect(performance.now() - started).toBeLessThan(1900);
      const { checks } = (await published.json()) as { checks: VersionCheck[] };
      expect(checks.filter((check) => check.check === "links").length).toBeGreaterThan(0);
      const fetched = new Set(
        sites.requests.filter((request) => request.includes(" /slow/")).map((r) => r.split(" ")[1]),
      );
      expect(fetched.size).toBeLessThanOrEqual(50);
    } finally {
      await patient.close();
    }
  }, 20_000);

  test("an API without a link checker fetches nothing", async () => {
    sites.on("/unasked", { status: 404 });
    const before = sites.requests.length;
    const offline = await createTestApi();
    try {
      const workspace = await offline.createWorkspace("Offline");
      await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
      await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
      await ok(workspace.put(slotPath("preheader"), { value: "See you soon" }));
      await ok(
        workspace.put(`/v1/templates/${template}/body-design`, {
          design: { version: 1, elements: [button("el_book", `${sites.https()}/unasked`)] },
        }),
      );
      await ok(workspace.put(slotPath("el_book.label"), { value: "Book" }));
      const run = (await (await ok(workspace.owner.post("/v1/checks"))).json()) as CheckRun;
      expect(ready(run.checks)).toEqual([]);
      await ok(workspace.owner.post("/v1/publish"));
      expect(sites.requests.length).toBe(before);
    } finally {
      await offline.close();
    }
  });
});

describe("the email's own lines", () => {
  test("a subject over 60 characters is worth a look", async () => {
    const workspace = await designed(
      [{ id: "el_hi", type: "text" }],
      { "el_hi.text": "<p>Hi</p>" },
      {
        subject: "Your booking at the Harbour Hotel is confirmed for {{ firstName }} and guests",
      },
    );
    expect(ready((await checkRun(workspace)).checks)).toEqual([
      {
        check: "subject_length",
        level: "warning",
        template,
        locale: "en-US",
        message: expect.stringMatching(/subject is 65 characters/),
      },
    ]);
  });

  test("an email with no preview text is worth a look", async () => {
    const workspace = await designed(
      [{ id: "el_hi", type: "text" }],
      { "el_hi.text": "<p>Hi</p>" },
      { preheader: "" },
    );
    expect(ready((await checkRun(workspace)).checks)).toEqual([
      {
        check: "preview_text",
        level: "warning",
        template,
        locale: "en-US",
        message: expect.stringMatching(/no preview text/),
      },
    ]);
  });
});

describe("what spam filters look for", () => {
  test("a subject in capitals, or with !!!, is worth a look", async () => {
    for (const subject of ["YOUR BOOKING IS CONFIRMED", "Booked!!!"]) {
      const workspace = await designed(
        [{ id: "el_hi", type: "text" }],
        {
          "el_hi.text": "<p>Hi</p>",
        },
        { subject },
      );
      const found = ready((await checkRun(workspace)).checks);
      expect(found.map(({ check, level, element }) => ({ check, level, element }))).toEqual([
        { check: "spam_words", level: "warning", element: undefined },
      ]);
    }
  });

  test("spam words in a block's text name that block, and never block the publish", async () => {
    const workspace = await designed(
      [{ id: "el_pitch", type: "text" }, button("el_claim", `${sites.https("help.test")}/x`)],
      {
        "el_pitch.text": "<p>Our rooms are <strong>100% guaranteed</strong> to please.</p>",
        "el_claim.label": "Claim your FREE upgrade",
      },
    );
    const run = await checkRun(workspace);
    expect(run.passed).toBe(true);
    expect(ready(run.checks)).toEqual([
      {
        check: "spam_words",
        level: "warning",
        template,
        locale: "en-US",
        element: "el_pitch",
        message: expect.stringContaining("100% guaranteed"),
      },
      {
        check: "spam_words",
        level: "warning",
        template,
        locale: "en-US",
        element: "el_claim",
        message: expect.stringContaining("FREE"),
      },
    ]);
  });

  test("ordinary words aren't flagged: free in lower case, one !, a short word in capitals", async () => {
    const workspace = await designed(
      [{ id: "el_hi", type: "text" }],
      {
        "el_hi.text": "<p>Feel free to reply! Check-in is at 3 PM, near the ATM.</p>",
      },
      { subject: "See you soon, {{ firstName }}!" },
    );
    expect(ready((await checkRun(workspace)).checks)).toEqual([]);
  });
});

describe("the blocks it's about", () => {
  test("an image with no description must be fixed, and names its block", async () => {
    const workspace = await designed([
      { id: "el_photo", type: "image", src: "https://cdn.harbour.example/a.jpg" },
    ]);
    const run = await checkRun(workspace);
    expect(run.passed).toBe(false);
    expect(run.checks.filter((check) => check.check === "alt_text")).toEqual([
      expect.objectContaining({ level: "error", template, element: "el_photo" }),
    ]);
  });

  test("an HTML block's inbox warnings name their block", async () => {
    const workspace = await designed([{ id: "el_raw", type: "html" }], {
      "el_raw.html": "<svg width='4' height='4'></svg><p>Hi</p>",
    });
    expect(
      (await checkRun(workspace)).checks.filter((check) => check.check === "html_support"),
    ).toEqual([expect.objectContaining({ element: "el_raw" })]);
  });
});

test("a new Blank email's untouched instruction text must be fixed before it publishes", async () => {
  const workspace = await api.createWorkspace("Blank");
  await ok(
    workspace.owner.put("/v1/templates/news", {
      schema: { type: "object", properties: {} },
      sample: {},
      source: "editor",
      starter: "blank",
    }),
  );
  // Its preview text starts empty: the editor's field shows the instruction as its placeholder.
  const drafts = (await (await ok(workspace.owner.get("/v1/drafts"))).json()) as {
    values: Record<string, string>;
  };
  expect(Object.keys(drafts.values)).toContain("templates/news/slots/subject/en-US");
  expect(Object.keys(drafts.values)).not.toContain("templates/news/slots/preheader/en-US");

  const run = await checkRun(workspace);
  expect(run.passed).toBe(false);
  expect(run.checks.filter((check) => check.check === "starter_text")).toEqual([
    {
      check: "starter_text",
      level: "error",
      template: "news",
      locale: "en-US",
      message:
        'news (en-US): the subject is still "A message from us", which every new email starts with: write your own subject',
    },
    {
      check: "starter_text",
      level: "error",
      template: "news",
      locale: "en-US",
      element: "el_text",
      message:
        'news (en-US): a block still says "Write your message here.": write your message there, or remove the block',
    },
  ]);
  const refused = await workspace.owner.post("/v1/publish", { only: { templates: ["news"] } });
  expect(refused.status).toBe(422);
  // It still previews, and a test of it can be sent: it's unfinished, not broken.
  const preview = (await (
    await ok(workspace.owner.post("/v1/preview", { template: "news" }))
  ).json()) as { subject: string; checks: VersionCheck[] };
  expect(preview.subject).toBe("A message from us");
  expect(preview.checks.filter((check) => check.check === "starter_text")).toEqual([]);

  // An email made before the preview text started empty still holds the instruction there.
  await ok(
    workspace.put("/v1/templates/news/slots/preheader/en-US", {
      value: "Write the line inboxes show after the subject.",
    }),
  );
  expect(
    (await checkRun(workspace)).checks
      .filter((check) => check.check === "starter_text")
      .map((check) => check.message),
  ).toContainEqual(expect.stringContaining("the preview text is still the instruction"));

  // Their own words: it publishes.
  await ok(workspace.put("/v1/templates/news/slots/subject/en-US", { value: "Spring news" }));
  await ok(workspace.put("/v1/templates/news/slots/preheader/en-US", { value: "What's new" }));
  await ok(
    workspace.put("/v1/templates/news/slots/el_text.text/en-US", { value: "<p>Hello all.</p>" }),
  );
  const fixed = await checkRun(workspace);
  expect(fixed.checks.filter((check) => check.check === "starter_text")).toEqual([]);
  expect(fixed.passed).toBe(true);
  await ok(workspace.owner.post("/v1/publish", { only: { templates: ["news"] } }));
});

test("an email that's already live is never held back by a Starter's instruction text, nor is the Theme", async () => {
  const workspace = await api.createWorkspace("Live already");
  await ok(
    workspace.owner.put("/v1/templates/news", {
      schema: { type: "object", properties: {} },
      sample: {},
      source: "editor",
      starter: "blank",
    }),
  );
  await ok(workspace.put("/v1/templates/news/slots/subject/en-US", { value: "Spring news" }));
  await ok(
    workspace.put("/v1/templates/news/slots/el_text.text/en-US", { value: "<p>Hello all.</p>" }),
  );
  await ok(workspace.owner.post("/v1/publish", { only: { templates: ["news"] } }));

  // Live, and its subject is the instruction again (as an email published before the check
  // existed): a Suggestion, and its other changes publish.
  await ok(workspace.put("/v1/templates/news/slots/subject/en-US", { value: "A message from us" }));
  await ok(
    workspace.put("/v1/templates/news/slots/el_text.text/en-US", { value: "<p>Hello again.</p>" }),
  );
  const run = await checkRun(workspace);
  expect(run.checks.filter((check) => check.check === "starter_text")).toEqual([
    {
      check: "starter_text",
      level: "warning",
      template: "news",
      locale: "en-US",
      message:
        'news (en-US): the subject is still "A message from us", which every new email starts with: write your own subject',
    },
  ]);
  expect(run.passed).toBe(true);
  await ok(workspace.owner.post("/v1/publish", { only: { templates: ["news"] } }));

  // The Theme publishes over it too.
  await ok(workspace.owner.put("/v1/theme/footer", { value: "Maple Court, 1 Main St" }));
  const themed = await ok(workspace.owner.post("/v1/publish", { only: { theme: true } }));
  const { checks } = (await themed.json()) as { checks: VersionCheck[] };
  expect(checks.filter((check) => check.check === "starter_text")).toEqual([
    expect.objectContaining({ level: "warning", template: "news" }),
  ]);
});

test("on the other built-in Starters only their placeholder links fire, links checked", async () => {
  const workspace = await api.createWorkspace("Starters");
  for (const { id } of BUILT_IN_STARTERS.filter((starter) => starter.id !== "blank")) {
    await ok(
      workspace.owner.put(`/v1/templates/${id}`, {
        schema: { type: "object", properties: {} },
        sample: {},
        source: "editor",
        starter: id,
      }),
    );
  }
  const run = await checkRun(workspace);
  expect(run.passed).toBe(true);
  const fired = ready(run.checks);
  expect(fired.length).toBeGreaterThan(0);
  for (const check of fired) {
    expect(check).toMatchObject({ check: "links", level: "warning" });
    expect(check.message).toMatch(
      /the link "[^"]+" still goes to example\.com, a placeholder address/,
    );
  }
});

test("a link still going to a placeholder address (example.com, .example) is worth a look, never fetched", async () => {
  const before = sites.requests.length;
  const workspace = await designed(
    [button("el_a", "https://example.com"), button("el_b", "https://www.example.net/x")],
    { "el_a.label": "A", "el_b.label": "B" },
  );
  expect(ready((await checkRun(workspace)).checks)).toEqual([
    {
      check: "links",
      level: "warning",
      template,
      element: "el_a",
      message: `${template}: the link "A" still goes to example.com, a placeholder address (https://example.com): link it to your own page`,
    },
    {
      check: "links",
      level: "warning",
      template,
      element: "el_b",
      message: `${template}: the link "B" still goes to www.example.net, a placeholder address (https://www.example.net/x): link it to your own page`,
    },
  ]);
  expect(sites.requests.length).toBe(before);
});

test("each placeholder link in a text is its own line, named by its words", async () => {
  const workspace = await designed([{ id: "el_t", type: "text" }], {
    "el_t.text":
      '<p><a href="https://example.com">Read the news</a> or <a href="https://example.com">book a <strong>table</strong></a></p>',
  });
  const said = ready((await checkRun(workspace)).checks).map(({ element, message }) => ({
    element,
    message,
  }));
  expect(said).toEqual([
    {
      element: "el_t",
      message: `${template}: the link "Read the news" still goes to example.com, a placeholder address (https://example.com): link it to your own page`,
    },
    {
      element: "el_t",
      message: `${template}: the link "book a table" still goes to example.com, a placeholder address (https://example.com): link it to your own page`,
    },
  ]);
});

test("a link recipients can't open is named by its words, in plain words", async () => {
  const workspace = await designed(
    [
      button("el_book", "http://localhost:5295/w/01HX/templates/booking.confirmed/edit"),
      { id: "el_note", type: "text" },
    ],
    {
      "el_book.label": "Book now",
      "el_note.text": '<p>Or <a href="/help">read the help</a>.</p>',
    },
  );
  const { checks } = await checkRun(workspace);
  expect(checks.filter((check) => check.check === "urls").map((check) => check.message)).toEqual([
    `${template} (en-US): the link "Book now" goes to localhost:5295/…, which recipients can't open. Links need to start with https://`,
    `${template} (en-US): the link "read the help" goes to "/help", which isn't a full web address. Links need to start with https://`,
  ]);
});

/** What a run says of the subject's length. */
function lengthOf(run: CheckRun): string[] {
  return run.checks
    .filter((check) => check.check === "subject_length")
    .map((check) => check.message);
}

/** The checks of what a publish of `only` would put live. */
async function checksOf(workspace: WorkspaceSession, only: unknown): Promise<CheckRun> {
  return (await (await ok(workspace.owner.post("/v1/checks", { only }))).json()) as CheckRun;
}

describe("the checks of one publish (`only`)", () => {
  const other = "stay.reminder";
  const welcomeOnly = { templates: [template], theme: false, layout: false, details: false };

  /** `template` ready to publish, and `other` as a draft nobody finished (no subject). */
  async function twoEmails(): Promise<WorkspaceSession> {
    const workspace = await designed([{ id: "el_hi", type: "text" }], {
      "el_hi.text": "<p>Hi</p>",
    });
    await ok(workspace.put(`/v1/templates/${other}`, { schema, sample }));
    return workspace;
  }

  test("another email's unfinished draft isn't among an email's checks, as it doesn't hold its publish", async () => {
    const workspace = await twoEmails();
    // Every draft together fails: the other email has no subject.
    expect((await checkRun(workspace)).passed).toBe(false);

    const run = await checksOf(workspace, welcomeOnly);
    expect(run.passed).toBe(true);
    expect(run.checks.filter((check) => check.template === other)).toEqual([]);
    await ok(workspace.owner.post("/v1/publish", { only: welcomeOnly }));
  });

  test("an email's checks read the Workspace's name, as its publish does", async () => {
    // The name is in the subject, which is long with it: the warning counts its letters.
    const workspace = await designed(
      [{ id: "el_hi", type: "text" }],
      { "el_hi.text": "<p>Hi</p>" },
      {
        subject: "{{ workspace.name }}: your booking by the sea is confirmed, see you there soon",
      },
    );
    const all = lengthOf(await checkRun(workspace));
    expect(all).toEqual([
      expect.stringContaining("the subject is 65 characters: most inboxes show about 60"),
    ]);
    expect(lengthOf(await checksOf(workspace, welcomeOnly))).toEqual(all);
  });

  test("a link to a name that only starts like a private address isn't called one recipients can't open", async () => {
    const workspace = await designed(
      [
        button("el_a", "http://10.example.com/rooms"),
        button("el_b", "http://127.0.0.1.nip.example/rooms"),
        button("el_c", "http://10.0.0.5/rooms"),
        button("el_d", "http://172.20.1.1/rooms"),
        button("el_e", "http://printer.local/rooms"),
        button("el_f", "http://[::1]/rooms"),
        button("el_g", "http://192.168.example.org/rooms"),
      ],
      {
        "el_a.label": "A",
        "el_b.label": "B",
        "el_c.label": "C",
        "el_d.label": "D",
        "el_e.label": "E",
        "el_f.label": "F",
        "el_g.label": "G",
      },
    );
    const { checks } = await checkRun(workspace);
    const why = Object.fromEntries(
      checks
        .filter((check) => check.check === "urls")
        .map((check) => [
          /the link "(\w)"/.exec(check.message)?.[1],
          /, (which [^.]+)\./.exec(check.message)?.[1],
        ]),
    );
    expect(why).toEqual({
      A: "which isn't a secure address",
      B: "which isn't a secure address",
      C: "which recipients can't open",
      D: "which recipients can't open",
      E: "which recipients can't open",
      F: "which recipients can't open",
      G: "which isn't a secure address",
    });
  });

  test("a Theme problem that goes live with the email is among its checks, the first time too", async () => {
    const workspace = await twoEmails();
    await ok(workspace.put("/v1/theme/replyTo", { value: "not an address" }));

    // The Theme was never published, so it goes along whatever the selection says (ADR 0074).
    const run = await checksOf(workspace, welcomeOnly);
    expect(run.passed).toBe(false);
    expect(run.checks.filter((check) => check.level === "error")).toEqual([
      expect.objectContaining({ check: "sender" }),
    ]);
    expect((await workspace.owner.post("/v1/publish", { only: welcomeOnly })).status).toBe(422);
  });
});
