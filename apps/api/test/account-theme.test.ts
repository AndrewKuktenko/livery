import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createLivery } from "liverymail";
import { BASE_URL, createTestApi, testEmail, type Person, type TestApi } from "./harness.ts";

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function json<T>(response: Promise<Response>, status = 200): Promise<T> {
  const settled = await response;
  expect(settled.status).toBe(status);
  return (await settled.json()) as T;
}

type Fields = Record<string, { value: string; source: string } | undefined>;

/** A new Workspace of `owner`'s Account, and its Theme's fields. */
async function newWorkspace(owner: Person, name: string) {
  const { workspaceId } = await json<{ workspaceId: string }>(
    owner.post("/v1/workspaces", { name }),
    201,
  );
  const { fields } = await json<{ fields: Fields }>(owner.in(workspaceId).get("/v1/theme"));
  return { workspaceId, fields };
}

describe("the Account's Theme", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("is copied into each new Workspace as its own drafts; Workspaces made before keep theirs", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const owner = maple.owner.in("");
    const theme = `/v1/accounts/${maple.accountId}/theme`;
    // Nothing set yet: it says what a field left empty is, Livery's default.
    expect(await json(owner.get(theme))).toEqual({
      fields: {},
      defaults: {
        primaryColor: "#1f2937",
        backgroundColor: "#f3f4f6",
        cardColor: "#ffffff",
        emailWidth: "600",
        cardRadius: "0",
        cardBorderWidth: "0",
        cardBorderColor: "#e5e7eb",
        cardPadding: "20",
        cardMargin: "0",
        textColor: "#111827",
        fontFamily: "Helvetica, Arial, sans-serif",
      },
    });

    for (const [field, value] of [
      ["primaryColor", "#0a7d5c"],
      ["fontFamily", "Georgia, serif"],
      ["senderName", "Maple Hotels"],
    ]) {
      expect(await json(owner.put(`${theme}/${field}`, { value }))).toEqual({ field, value });
    }
    expect(await json(owner.get(theme))).toMatchObject({
      fields: { primaryColor: "#0a7d5c", fontFamily: "Georgia, serif", senderName: "Maple Hotels" },
    });

    const harbor = await newWorkspace(owner, "Harbor Lodge");
    expect(harbor.fields.primaryColor).toMatchObject({ value: "#0a7d5c", source: "workspace" });
    expect(harbor.fields.fontFamily).toMatchObject({ value: "Georgia, serif" });
    expect(harbor.fields.senderName).toMatchObject({ value: "Maple Hotels" });
    // Copied, not linked: the Workspace changes its own, and the Account's stays.
    expect(
      (await owner.in(harbor.workspaceId).put("/v1/theme/primaryColor", { value: "#123456" }))
        .status,
    ).toBe(200);
    expect(await json(owner.get(theme))).toMatchObject({ fields: { primaryColor: "#0a7d5c" } });

    // Maple Court was made before: it keeps the default.
    const before = await json<{ fields: Fields }>(maple.owner.get("/v1/theme"));
    expect(before.fields.primaryColor?.source).toBe("default");

    // A cleared field isn't copied any more.
    expect((await owner.delete(`${theme}/fontFamily`)).status).toBe(204);
    const seaside = await newWorkspace(owner, "Seaside Inn");
    expect(seaside.fields.fontFamily?.source).toBe("default");
    expect(seaside.fields.primaryColor).toMatchObject({ value: "#0a7d5c" });
  });

  test("is the new Workspace's live Theme from the start: nothing waits, and its first email shows it", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const owner = maple.owner.in("");
    await json(
      owner.put(`/v1/accounts/${maple.accountId}/theme/primaryColor`, { value: "#0a7d5c" }),
    );
    const harbor = await newWorkspace(owner, "Harbor Lodge");
    const inHarbor = owner.in(harbor.workspaceId);

    const drafts = await json<{ changes: { added: string[]; changed: string[] } }>(
      inHarbor.get("/v1/drafts"),
    );
    expect(drafts.changes).toMatchObject({ added: [], changed: [] });
    expect(await json(inHarbor.get("/v1/drafts/status"))).toEqual({
      publishedVersion: null,
      unpublishedChanges: false,
    });

    await json(inHarbor.put("/v1/templates/welcome", { schema: {}, sample: {} }));
    for (const [slot, value] of [
      ["subject", "Hi"],
      ["preheader", "Hello there"],
      ["body", "<p>Hello</p>"],
    ]) {
      await json(inHarbor.put(`/v1/templates/welcome/slots/${slot}/en-US`, { value }));
    }
    const published = await json<{ version: number }>(
      inHarbor.post("/v1/publish", { only: { templates: ["welcome"] } }),
      201,
    );
    const version = await json<{ diff: { added: string[]; changed: string[] } }>(
      inHarbor.get(`/v1/versions/${String(published.version)}`),
    );
    // The Brand was live already: the Version changes the email alone.
    expect(
      [...version.diff.added, ...version.diff.changed].some((p) => p.startsWith("theme/")),
    ).toBe(false);
    const { key } = await json<{ key: string }>(
      inHarbor.post("/v1/keys", { kind: "send", mode: "live", name: "send" }),
      201,
    );
    const livery = createLivery({
      apiKey: key,
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      const email = await livery.render({ template: "welcome", data: {} });
      expect(email.html.toLowerCase()).toContain("#0a7d5c");
    } finally {
      livery.close();
    }
  });

  test("takes the logo, colours, font and sender only: a time zone or footer is refused", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const owner = maple.owner.in("");
    for (const field of ["footer", "headerImageUrl", "timeZone", "nonsense"]) {
      expect(
        (await owner.put(`/v1/accounts/${maple.accountId}/theme/${field}`, { value: "x" })).status,
      ).toBe(400);
    }
  });

  test("its logo uploads to the Account and the URL is copied like the rest", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const owner = maple.owner.in("");
    const form = new FormData();
    form.set("file", new File([PNG], "logo.png", { type: "image/png" }));
    const { url } = await json<{ url: string }>(
      owner.postForm(`/v1/accounts/${maple.accountId}/images`, form),
      201,
    );
    expect((await api.fetch(url)).status).toBe(200);
    expect(
      (await owner.put(`/v1/accounts/${maple.accountId}/theme/logoUrl`, { value: url })).status,
    ).toBe(200);

    const harbor = await newWorkspace(owner, "Harbor Lodge");
    expect(harbor.fields.logoUrl).toMatchObject({ value: url, source: "workspace" });
  });

  test("only the Account's Owners and Admins see or change it", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const manager = await maple.addMember("manager");
    const stranger = await api.signUp(testEmail("stranger"));
    const theme = `/v1/accounts/${maple.accountId}/theme`;
    for (const person of [manager.in(""), stranger]) {
      expect((await person.get(theme)).status).toBe(404);
      expect((await person.put(`${theme}/primaryColor`, { value: "#000000" })).status).toBe(404);
      expect((await person.delete(`${theme}/primaryColor`)).status).toBe(404);
      const form = new FormData();
      form.set("file", new File([PNG], "logo.png", { type: "image/png" }));
      expect((await person.postForm(`/v1/accounts/${maple.accountId}/images`, form)).status).toBe(
        404,
      );
    }
    // A key, even the Owner's, isn't a person.
    expect((await maple.get(theme)).status).toBe(403);
  });
});
