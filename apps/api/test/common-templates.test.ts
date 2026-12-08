/**
 * Common Templates (docs/adr/0060): an Account's Owners and Admins design an email once and
 * publish it to its Workspaces, which each send it with their own Theme and details. A Workspace's
 * copy uses the Account's email until someone there changes it; after that the Account's updates
 * never overwrite it, and the Workspace chooses Use theirs or Keep mine. The fan-out runs as the
 * worker's job (here in process, `jobsDone()`), retried, with failures shown to the Admin.
 */
import type {
  BodyDesign,
  CommonPreview,
  CommonTemplate,
  CommonTemplateWithDraft,
  CommonTemplateWorkspace,
  Starter,
  Template,
} from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createMemoryBundleStore, type BundleStore } from "../src/storage/bundle-store.ts";
import {
  BASE_URL,
  createTestApi,
  testEmail,
  type Person,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  const text = await settled.text();
  expect({ status: settled.status, body: text }).toMatchObject({ status });
  return text ? (JSON.parse(text) as unknown) : undefined;
}

/** A Workspace of the Account, as the Account's Owner reaches it, with a send key. */
interface Place {
  workspaceId: string;
  owner: Person;
  sendKey: string;
}

async function placeOf(workspace: WorkspaceSession): Promise<Place> {
  return {
    workspaceId: workspace.workspaceId,
    owner: workspace.owner,
    sendKey: await workspace.sdkKey(),
  };
}

/** A second Workspace in `workspace`'s Account, made by its Owner, with its own Theme colour. */
async function sibling(workspace: WorkspaceSession, name: string): Promise<Place> {
  const { workspaceId } = (await expectStatus(
    workspace.owner.post("/v1/workspaces", { name, accountId: workspace.accountId }),
    201,
  )) as { workspaceId: string };
  const owner = workspace.owner.in(workspaceId);
  const { key } = (await expectStatus(
    owner.post("/v1/keys", { kind: "send", mode: "live", name: "send" }),
    201,
  )) as { key: string };
  return { workspaceId, owner, sendKey: key };
}

/** Someone invited to `place` alone as its Manager, signed in. */
async function managerOf(api: TestApi, place: Place): Promise<Person> {
  const email = testEmail("manager");
  const { invitationId } = (await expectStatus(
    place.owner.post("/v1/invitations", { email, role: "manager" }),
    201,
  )) as { invitationId: string };
  const person = await api.signInWithMagicLink(email);
  await expectStatus(person.post(`/v1/invitations/${invitationId}/accept`), 200);
  return person.in(place.workspaceId);
}

/** Names the first Workspace of `workspace`'s Account, the one its Owner's sign-up made. */
async function nameSignUpWorkspace(workspace: WorkspaceSession, name: string): Promise<void> {
  const { workspaces } = (await expectStatus(
    workspace.owner.in("").get(`/v1/accounts/${workspace.accountId}/workspaces`),
    200,
  )) as { workspaces: { workspaceId: string }[] };
  const first = workspaces.find((w) => w.workspaceId !== workspace.workspaceId)!;
  await expectStatus(workspace.owner.in(first.workspaceId).patch("/v1/workspace", { name }), 200);
}

async function render(
  api: TestApi,
  place: Place,
  template: string,
  data: Record<string, unknown> = {},
) {
  const livery = createLivery({
    apiKey: place.sendKey,
    baseUrl: BASE_URL,
    fetch: api.fetch,
    publicKeys: api.publicKeys,
    cacheDir: false,
  });
  try {
    return await livery.render({ template, data });
  } finally {
    livery.close();
  }
}

async function templateIn(place: Place | Person, key: string): Promise<Template> {
  const caller = "owner" in place ? place.owner : place;
  return (await expectStatus(caller.get(`/v1/templates/${key}`), 200)) as Template;
}

/** A Workspace's design of an email. */
async function designIn(caller: Person, key: string): Promise<BodyDesign> {
  const { design } = (await expectStatus(caller.get(`/v1/templates/${key}/body-design`), 200)) as {
    design: BodyDesign;
  };
  return design;
}

const TITLE = "el_title.text";
const FOOTER = "el_footer.text";

/** A common "Booking confirmed" from the Welcome Starter, with text reading the details. */
async function bookingConfirmed(admin: Person, base: string, title = "Your stay is booked") {
  const made = (await expectStatus(
    admin.post(base, { name: "Booking confirmed", starter: "welcome" }),
    201,
  )) as CommonTemplateWithDraft;
  await expectStatus(admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: title }), 200);
  await expectStatus(
    admin.put(`${base}/${made.id}/texts/${FOOTER}`, {
      value: "<p>{{ workspace.name }} · {{ workspace.phone }}</p>",
    }),
    200,
  );
  return made;
}

/** Each target Workspace's state, by name. */
async function states(admin: Person, base: string, id: string) {
  const { workspaces } = (await expectStatus(admin.get(`${base}/${id}/workspaces`), 200)) as {
    workspaces: CommonTemplateWorkspace[];
  };
  return Object.fromEntries(workspaces.map((w) => [w.name, w.state]));
}

/**
 * An API whose publishes fail in the Workspace `failing.id` names, with a common email live in
 * Maple Court and Harbor Lodge (and the sign-up Workspace, Lakeside Flats).
 */
async function withFailingPublishes() {
  const memory = createMemoryBundleStore();
  const failing: { id?: string } = {};
  const broken: BundleStore = {
    ...memory,
    async put(workspaceId, sha256, body) {
      if (workspaceId === failing.id) throw new Error("R2 is down");
      return memory.put(workspaceId, sha256, body);
    },
  };
  const own = await createTestApi({ bundles: broken });
  const maple = await own.createWorkspace("Maple Court");
  await nameSignUpWorkspace(maple, "Lakeside Flats");
  const harbor = await sibling(maple, "Harbor Lodge");
  const admin = maple.owner.in("");
  const base = `/v1/accounts/${maple.accountId}/common-templates`;
  const made = (await expectStatus(
    admin.post(base, { name: "Booking confirmed", starter: "welcome" }),
    201,
  )) as CommonTemplateWithDraft;
  await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
  await own.jobsDone();
  const listed = async () =>
    (
      (await expectStatus(admin.get(`${base}/${made.id}/workspaces`), 200)) as {
        workspaces: CommonTemplateWorkspace[];
      }
    ).workspaces;
  return { own, maple, harbor, admin, base, made, failing, listed };
}

describe("Common Templates", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /**
   * An Account with three Workspaces: Lakeside Flats (the one signing up made), and Maple Court
   * and Harbor Lodge, each with its own primary colour and phone.
   */
  async function account() {
    const maple = await api.createWorkspace("Maple Court");
    await nameSignUpWorkspace(maple, "Lakeside Flats");
    const first = await placeOf(maple);
    const harbor = await sibling(maple, "Harbor Lodge");
    for (const [place, colour, phone] of [
      [first, "#aa0000", "+1 555 0100"],
      [harbor, "#0000bb", "+1 555 0199"],
    ] as const) {
      await expectStatus(place.owner.put("/v1/theme/primaryColor", { value: colour }), 200);
      await expectStatus(place.owner.patch("/v1/details", { values: { phone } }), 200);
      // Live from their own pages: an email's publish never takes them along (docs/adr/0070).
      await expectStatus(
        place.owner.post("/v1/publish", {
          only: { templates: [], theme: true, layout: false, details: true },
        }),
        201,
      );
    }
    const admin = maple.owner;
    const base = `/v1/accounts/${maple.accountId}/common-templates`;
    return { maple, first, harbor, admin, base, accountId: maple.accountId };
  }

  async function publish(admin: Person, base: string, id: string) {
    const published = (await expectStatus(admin.post(`${base}/${id}/publish`), 201)) as {
      revision: number;
      queued: number;
    };
    await api.jobsDone();
    return published;
  }

  test("published once, every Workspace sends it with its own Theme and details", async () => {
    const { first, harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    expect(made).toMatchObject({
      key: "booking_confirmed",
      name: "Booking confirmed",
      revision: 0,
      unpublishedChanges: true,
      targets: { all: true, workspaces: [] },
    });
    expect(await states(admin, base, made.id)).toEqual({
      "Harbor Lodge": "waiting",
      "Lakeside Flats": "waiting",
      "Maple Court": "waiting",
    });

    expect(await publish(admin, base, made.id)).toEqual({ revision: 1, queued: 3, taken: [] });

    const mine = await render(api, first, made.key);
    const theirs = await render(api, harbor, made.key);
    expect(mine.subject).toBe("Welcome aboard!");
    expect(mine.html).toContain("Your stay is booked");
    expect(mine.html).toContain("Maple Court · +1 555 0100");
    expect(mine.html.toLowerCase()).toContain("#aa0000");
    expect(theirs.html).toContain("Harbor Lodge · +1 555 0199");
    expect(theirs.html.toLowerCase()).toContain("#0000bb");
    expect(theirs.html.toLowerCase()).not.toContain("#aa0000");

    expect((await templateIn(harbor, made.key)).common).toEqual({
      id: made.id,
      account: expect.any(String),
      mode: "common",
      basedOnRevision: 1,
      revision: 1,
      updated: false,
      locked: [],
      languages: [],
    });
    expect(await states(admin, base, made.id)).toEqual({
      "Harbor Lodge": "using",
      "Lakeside Flats": "using",
      "Maple Court": "using",
    });
    const list = (await expectStatus(admin.get(base), 200)) as {
      commonTemplates: CommonTemplate[];
    };
    expect(list.commonTemplates.map((c) => [c.name, c.revision, c.unpublishedChanges])).toEqual([
      ["Booking confirmed", 1, false],
    ]);
    // Nothing new to publish.
    await expectStatus(admin.post(`${base}/${made.id}/publish`), 409);
  });

  test("a changed copy is the Workspace's own: updates skip it until it uses theirs again", async () => {
    const { first, harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    await publish(admin, base, made.id);
    const manager = await managerOf(api, harbor);

    // The Manager changes the email: it's their own version from then on.
    const slot = `/v1/templates/${made.key}/slots/${TITLE}/en-US`;
    await expectStatus(manager.put(slot, { value: "Harbor says hello" }), 200);
    await expectStatus(manager.post("/v1/publish", { only: { templates: [made.key] } }), 201);
    expect((await templateIn(manager, made.key)).common).toMatchObject({
      mode: "own",
      basedOnRevision: 1,
      updated: false,
    });

    // The Admin updates it: the Workspace using it gets it at once, the other keeps its own.
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: "We can't wait to see you" }),
      200,
    );
    expect(await publish(admin, base, made.id)).toEqual({ revision: 2, queued: 3, taken: [] });
    expect((await render(api, first, made.key)).html).toContain("We can't wait to see you");
    const kept = await render(api, harbor, made.key);
    expect(kept.html).toContain("Harbor says hello");
    expect(kept.html).not.toContain("We can't wait to see you");
    expect((await templateIn(manager, made.key)).common).toMatchObject({
      mode: "own",
      basedOnRevision: 1,
      revision: 2,
      updated: true,
    });
    expect(await states(admin, base, made.id)).toEqual({
      "Harbor Lodge": "own",
      "Lakeside Flats": "using",
      "Maple Court": "using",
    });

    // Compare: the Account's update as the Workspace would send it.
    const compare = (await expectStatus(
      manager.get(`/v1/templates/${made.key}/common/preview`),
      200,
    )) as { html: string };
    expect(compare.html).toContain("We can't wait to see you");
    expect(compare.html).toContain("Harbor Lodge · +1 555 0199");

    // Keep mine: still theirs, and no longer "updated".
    const keptMine = (await expectStatus(
      manager.post(`/v1/templates/${made.key}/common/keep`),
      200,
    )) as Template;
    expect(keptMine.common).toMatchObject({ mode: "own", basedOnRevision: 2, updated: false });
    expect((await render(api, harbor, made.key)).html).toContain("Harbor says hello");

    // The next update says "updated" again; Use theirs takes it, live at once.
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: "See you soon" }),
      200,
    );
    await publish(admin, base, made.id);
    expect((await templateIn(manager, made.key)).common).toMatchObject({ updated: true });
    const used = (await expectStatus(
      manager.post(`/v1/templates/${made.key}/common/use`),
      200,
    )) as Template;
    expect(used.common).toMatchObject({ mode: "common", basedOnRevision: 3, updated: false });
    const back = await render(api, harbor, made.key);
    expect(back.html).toContain("See you soon");
    expect(back.html).toContain("Harbor Lodge · +1 555 0199");
    expect(await states(admin, base, made.id)).toEqual({
      "Harbor Lodge": "using",
      "Lakeside Flats": "using",
      "Maple Court": "using",
    });

    // Using it again, the next update reaches it too.
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: "Almost time" }),
      200,
    );
    await publish(admin, base, made.id);
    expect((await render(api, harbor, made.key)).html).toContain("Almost time");
  });

  test("Use theirs closes an Editor's waiting request for the email: its changes are gone", async () => {
    const { harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    await publish(admin, base, made.id);
    const manager = await managerOf(api, harbor);
    const editorEmail = testEmail("editor");
    const { invitationId } = (await expectStatus(
      harbor.owner.post("/v1/invitations", { email: editorEmail, role: "editor" }),
      201,
    )) as { invitationId: string };
    const invitee = await api.signInWithMagicLink(editorEmail);
    await expectStatus(invitee.post(`/v1/invitations/${invitationId}/accept`), 200);
    const editor = invitee.in(harbor.workspaceId);
    const slot = `/v1/templates/${made.key}/slots/${TITLE}/en-US`;
    await expectStatus(editor.put(slot, { value: "Harbor says hello" }), 200);
    const asked = (await expectStatus(
      editor.post("/v1/publish-requests", { only: { templates: [made.key] } }),
      201,
    )) as { requestId: string };

    await expectStatus(manager.post(`/v1/templates/${made.key}/common/use`), 200);

    const { requests } = (await expectStatus(manager.get("/v1/publish-requests"), 200)) as {
      requests: { requestId: string; status: string }[];
    };
    expect(requests.find((r) => r.requestId === asked.requestId)).toMatchObject({
      status: "superseded",
    });
  });

  test("only Managers use theirs; Keep mine needs a version of the Workspace's own", async () => {
    const { harbor, maple, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    await publish(admin, base, made.id);
    const manager = await managerOf(api, harbor);
    const nothingToKeep = (await expectStatus(
      manager.post(`/v1/templates/${made.key}/common/keep`),
      409,
    )) as { error: { code: string } };
    expect(nothingToKeep.error.code).toBe("not_own");

    const editorEmail = testEmail("editor");
    const { invitationId } = (await expectStatus(
      harbor.owner.post("/v1/invitations", { email: editorEmail, role: "editor" }),
      201,
    )) as { invitationId: string };
    const invitee = await api.signInWithMagicLink(editorEmail);
    await expectStatus(invitee.post(`/v1/invitations/${invitationId}/accept`), 200);
    const editor = invitee.in(harbor.workspaceId);
    await expectStatus(editor.post(`/v1/templates/${made.key}/common/use`), 403);

    // A Workspace's own email isn't the Account's.
    await expectStatus(
      maple.owner.put("/v1/templates/welcome", {
        schema: { type: "object", properties: {} },
        sample: {},
      }),
      200,
    );
    await expectStatus(maple.owner.post("/v1/templates/welcome/common/use"), 404);
  });

  test("the fan-out: a Workspace with its own email under the key keeps it, the rest go live", async () => {
    const { first, harbor, admin, base, maple } = await account();
    const seaside = await sibling(maple, "Seaside Inn");
    // Seaside Inn already has an email of its own under the same key.
    await expectStatus(
      seaside.owner.put("/v1/templates/booking_confirmed", {
        schema: { type: "object", properties: {} },
        sample: {},
        name: "Our booking email",
      }),
      200,
    );
    const made = await bookingConfirmed(admin, base);
    // Publish says so, and sends it only where it can land.
    expect(await publish(admin, base, made.id)).toEqual({
      revision: 1,
      queued: 3,
      taken: [
        { workspaceId: seaside.workspaceId, name: "Seaside Inn", email: "Our booking email" },
      ],
    });

    const { workspaces } = (await expectStatus(
      admin.get(`${base}/${made.id}/workspaces`),
      200,
    )) as {
      workspaces: CommonTemplateWorkspace[];
    };
    expect(workspaces.find((w) => w.name === "Seaside Inn")).toMatchObject({
      state: "taken",
      error:
        'It has its own email called "Our booking email", which it keeps. Rename or delete that one there to get this one.',
    });
    expect((await render(api, first, made.key)).html).toContain("Your stay is booked");
    expect((await render(api, harbor, made.key)).html).toContain("Your stay is booked");
    expect((await templateIn(seaside, made.key)).common).toBeNull();

    // Try again sends it once more; it can't land while that email is there.
    const retried = (await expectStatus(
      admin.post(`${base}/${made.id}/workspaces/${seaside.workspaceId}/retry`),
      202,
    )) as CommonTemplateWorkspace;
    expect(retried.state).toBe("taken");
    await api.jobsDone();
    expect(await states(admin, base, made.id)).toMatchObject({ "Seaside Inn": "taken" });
    const other = await api.createWorkspace("Elsewhere");
    expect(other.accountId).not.toBe(maple.accountId);
    await expectStatus(admin.post(`${base}/${made.id}/workspaces/${other.workspaceId}/retry`), 404);
  });

  test("a Workspace whose publish fails says it's retrying until it lands", async () => {
    const memory = createMemoryBundleStore();
    let failing: string | undefined;
    const flaky: BundleStore = {
      ...memory,
      async put(workspaceId, sha256, body) {
        if (workspaceId === failing) {
          failing = undefined;
          throw new Error("R2 is down");
        }
        return memory.put(workspaceId, sha256, body);
      },
    };
    // Between the failed try and the next, the Admin looks.
    let seen: CommonTemplateWorkspace[] = [];
    let look: (() => Promise<void>) | undefined;
    const own = await createTestApi({ bundles: flaky, beforeJobRetry: async () => look?.() });
    try {
      const maple = await own.createWorkspace("Maple Court");
      await nameSignUpWorkspace(maple, "Lakeside Flats");
      const { workspaceId } = (await expectStatus(
        maple.owner.post("/v1/workspaces", { name: "Harbor Lodge", accountId: maple.accountId }),
        201,
      )) as { workspaceId: string };
      const base = `/v1/accounts/${maple.accountId}/common-templates`;
      const made = (await expectStatus(
        maple.owner.post(base, { name: "Booking confirmed", starter: "welcome" }),
        201,
      )) as CommonTemplateWithDraft;
      failing = workspaceId;
      look = async () => {
        seen = (
          (await expectStatus(maple.owner.get(`${base}/${made.id}/workspaces`), 200)) as {
            workspaces: CommonTemplateWorkspace[];
          }
        ).workspaces;
      };
      await expectStatus(maple.owner.post(`${base}/${made.id}/publish`), 201);
      await own.jobsDone();
      expect(seen.find((w) => w.name === "Harbor Lodge")).toMatchObject({
        state: "retrying",
        attempts: 1,
        error: "Livery couldn't publish it there.",
      });

      const { workspaces } = (await expectStatus(
        maple.owner.get(`${base}/${made.id}/workspaces`),
        200,
      )) as { workspaces: CommonTemplateWorkspace[] };
      expect(workspaces.map((w) => [w.name, w.state, w.attempts])).toEqual([
        ["Harbor Lodge", "using", 1],
        ["Lakeside Flats", "using", 0],
        ["Maple Court", "using", 0],
      ]);
    } finally {
      await own.close();
    }
  });

  test("a Workspace whose publish keeps failing is shown failing once the tries run out", async () => {
    const memory = createMemoryBundleStore();
    let failing: string | undefined;
    const broken: BundleStore = {
      ...memory,
      async put(workspaceId, sha256, body) {
        if (workspaceId === failing) throw new Error("R2 is down");
        return memory.put(workspaceId, sha256, body);
      },
    };
    const own = await createTestApi({ bundles: broken });
    try {
      const maple = await own.createWorkspace("Maple Court");
      await nameSignUpWorkspace(maple, "Lakeside Flats");
      const { workspaceId } = (await expectStatus(
        maple.owner.post("/v1/workspaces", { name: "Harbor Lodge", accountId: maple.accountId }),
        201,
      )) as { workspaceId: string };
      const base = `/v1/accounts/${maple.accountId}/common-templates`;
      const made = (await expectStatus(
        maple.owner.post(base, { name: "Booking confirmed", starter: "welcome" }),
        201,
      )) as CommonTemplateWithDraft;
      failing = workspaceId;
      await expectStatus(maple.owner.post(`${base}/${made.id}/publish`), 201);
      await own.jobsDone();
      const { workspaces } = (await expectStatus(
        maple.owner.get(`${base}/${made.id}/workspaces`),
        200,
      )) as { workspaces: CommonTemplateWorkspace[] };
      // The first try and 3 more.
      expect(workspaces.find((w) => w.name === "Harbor Lodge")).toMatchObject({
        state: "failed",
        attempts: 4,
      });
    } finally {
      await own.close();
    }
  });

  test("ticked Workspaces only; one added later gets it, one taken off keeps its copy", async () => {
    const { first, harbor, admin, base, maple } = await account();
    const made = await bookingConfirmed(admin, base);
    await expectStatus(
      admin.put(`${base}/${made.id}/targets`, { all: false, workspaces: [first.workspaceId] }),
      200,
    );
    expect(await publish(admin, base, made.id)).toEqual({ revision: 1, queued: 1, taken: [] });
    await expectStatus(harbor.owner.get(`/v1/templates/${made.key}`), 404);

    await expectStatus(
      admin.put(`${base}/${made.id}/targets`, {
        all: false,
        workspaces: [first.workspaceId, harbor.workspaceId],
      }),
      200,
    );
    await api.jobsDone();
    expect((await render(api, harbor, made.key)).html).toContain("Harbor Lodge · +1 555 0199");

    await expectStatus(
      admin.put(`${base}/${made.id}/targets`, { all: false, workspaces: [harbor.workspaceId] }),
      200,
    );
    expect((await templateIn(first, made.key)).common).toBeNull();
    expect((await render(api, first, made.key)).html).toContain("Your stay is booked");

    // "All" includes the Workspaces made after it.
    await expectStatus(admin.put(`${base}/${made.id}/targets`, { all: true }), 200);
    await api.jobsDone();
    const later = await sibling(maple, "Seaside Inn");
    await api.jobsDone();
    expect((await render(api, later, made.key)).html).toContain("Seaside Inn");

    const stranger = await api.createWorkspace("Elsewhere");
    await expectStatus(
      admin.put(`${base}/${made.id}/targets`, { all: false, workspaces: [stranger.workspaceId] }),
      400,
    );
  });

  /**
   * A common email live in all three Workspaces, with Harbor Lodge on a version of its own.
   * `first` is Maple Court; `lakesideId` names Lakeside Flats.
   */
  async function liveEverywhere() {
    const all = await account();
    const { harbor, admin, base } = all;
    const made = await bookingConfirmed(admin, base);
    await publish(admin, base, made.id);
    const slot = `/v1/templates/${made.key}/slots/${TITLE}/en-US`;
    await expectStatus(harbor.owner.put(slot, { value: "Harbor says hello" }), 200);
    await expectStatus(harbor.owner.post("/v1/publish", { only: { templates: [made.key] } }), 201);
    const { workspaces } = (await expectStatus(
      admin.get(`${base}/${made.id}/workspaces`),
      200,
    )) as {
      workspaces: CommonTemplateWorkspace[];
    };
    const lakesideId = workspaces.find((w) => w.name === "Lakeside Flats")!.workspaceId;
    return { ...all, made, lakesideId };
  }

  test("taken off with remove: Workspaces using the Account's email stop sending it, an own version stays (docs/adr/0085)", async () => {
    const { first, harbor, lakesideId, admin, base, made } = await liveEverywhere();

    await expectStatus(
      admin.put(`${base}/${made.id}/targets`, {
        all: false,
        workspaces: [lakesideId],
        remove: true,
      }),
      200,
    );
    await api.jobsDone();

    // Maple Court used it as it was: gone from its emails, and no longer sent.
    await expectStatus(first.owner.get(`/v1/templates/${made.key}`), 404);
    await expect(render(api, first, made.key)).rejects.toThrow(new RegExp(made.key));
    // Harbor Lodge's own version is its own email now, live as it was.
    expect((await templateIn(harbor, made.key)).common).toBeNull();
    expect((await render(api, harbor, made.key)).html).toContain("Harbor says hello");
    // Lakeside Flats is still ticked: nothing changes there.
    const lakeside = admin.in(lakesideId);
    expect((await templateIn(lakeside, made.key)).common?.mode).toBe("common");
    expect(await states(admin, base, made.id)).toEqual({ "Lakeside Flats": "using" });
  });

  test("deleted with remove: gone where it was used unchanged, kept where a Workspace made it its own", async () => {
    const { first, harbor, lakesideId, admin, base, made } = await liveEverywhere();

    await expectStatus(admin.delete(`${base}/${made.id}?remove=true`), 204);
    await api.jobsDone();

    await expectStatus(first.owner.get(`/v1/templates/${made.key}`), 404);
    await expect(render(api, first, made.key)).rejects.toThrow(new RegExp(made.key));
    await expectStatus(admin.in(lakesideId).get(`/v1/templates/${made.key}`), 404);
    expect((await templateIn(harbor, made.key)).common).toBeNull();
    expect((await render(api, harbor, made.key)).html).toContain("Harbor says hello");
  });

  test("a removal that can't be published says so on the common email, and Try again removes it", async () => {
    const { own, maple, harbor, admin, base, made, failing, listed } = await withFailingPublishes();
    try {
      failing.id = harbor.workspaceId;
      await expectStatus(
        admin.put(`${base}/${made.id}/targets`, {
          all: false,
          workspaces: [maple.workspaceId],
          remove: true,
        }),
        200,
      );
      await own.jobsDone();

      // The first try and 3 more: it's still live there, and the Admin is told.
      expect(await listed()).toEqual([
        {
          workspaceId: maple.workspaceId,
          name: "Maple Court",
          state: "using",
          revision: 1,
          error: null,
          attempts: 0,
        },
        {
          workspaceId: harbor.workspaceId,
          name: "Harbor Lodge",
          state: "remove_failed",
          revision: null,
          error: "Livery couldn't remove it there.",
          attempts: 4,
        },
      ]);
      expect((await render(own, harbor, made.key)).html).toContain("<html");

      failing.id = undefined;
      const again = await expectStatus(
        admin.post(`${base}/${made.id}/workspaces/${harbor.workspaceId}/retry`),
        202,
      );
      expect(again).toMatchObject({ name: "Harbor Lodge", state: "removing", attempts: 0 });
      await own.jobsDone();

      expect((await listed()).map((w) => [w.name, w.state])).toEqual([["Maple Court", "using"]]);
      await expect(render(own, harbor, made.key)).rejects.toThrow(new RegExp(made.key));
    } finally {
      await own.close();
    }
  });

  test("deleted with remove where a removal can't be published: the common email stays, to try again", async () => {
    const { own, maple, harbor, admin, base, made, failing, listed } = await withFailingPublishes();
    try {
      failing.id = harbor.workspaceId;

      const refused = (await expectStatus(admin.delete(`${base}/${made.id}?remove=true`), 409)) as {
        error: { code: string; message: string };
      };

      expect(refused.error).toEqual({
        code: "remove_failed",
        message:
          "Livery couldn't remove it from Harbor Lodge, so this common email is still here. Delete it again to try once more.",
      });
      // Gone where it could be removed; where it couldn't, it's still live and says so.
      await expect(render(own, await placeOf(maple), made.key)).rejects.toThrow(
        new RegExp(made.key),
      );
      expect((await render(own, harbor, made.key)).html).toContain("<html");
      expect((await listed()).map((w) => [w.name, w.state])).toEqual([
        ["Harbor Lodge", "remove_failed"],
      ]);

      failing.id = undefined;
      await expectStatus(admin.delete(`${base}/${made.id}?remove=true`), 204);
      await expect(render(own, harbor, made.key)).rejects.toThrow(new RegExp(made.key));
      await expectStatus(admin.get(`${base}/${made.id}`), 404);
    } finally {
      await own.close();
    }
  });

  test("deleted without remove: every Workspace keeps its copy as its own email, live as it is", async () => {
    const { first, harbor, admin, base, made } = await liveEverywhere();

    await expectStatus(admin.delete(`${base}/${made.id}`), 204);
    await api.jobsDone();

    expect((await templateIn(first, made.key)).common).toBeNull();
    expect((await render(api, first, made.key)).html).toContain("Your stay is booked");
    expect((await render(api, harbor, made.key)).html).toContain("Harbor says hello");
  });

  test("a Workspace can't delete its copy: the Account decides where its email goes", async () => {
    const { harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    await publish(admin, base, made.id);

    const refused = (await expectStatus(harbor.owner.delete(`/v1/templates/${made.key}`), 409)) as {
      error: { code: string };
    };
    expect(refused.error.code).toBe("common_email");
    expect((await templateIn(harbor, made.key)).common?.mode).toBe("common");
  });

  test("only the Account's Owners and Admins reach its common Templates", async () => {
    const { harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    const manager = await managerOf(api, harbor);
    const stranger = await api.createWorkspace("Elsewhere");
    for (const caller of [manager.in(""), stranger.owner]) {
      await expectStatus(caller.get(base), 404);
      await expectStatus(caller.post(`${base}/${made.id}/publish`), 404);
      await expectStatus(caller.put(`${base}/${made.id}/texts/${TITLE}`, { value: "x" }), 404);
    }
    // Another Account's Workspace sees none of this Account's common rows.
    const starters = (await expectStatus(stranger.owner.get("/v1/starters"), 200)) as {
      starters: Starter[];
    };
    expect(starters.starters.some((s) => s.account !== undefined)).toBe(false);
  });

  test("a common template is in every Workspace's gallery, and makes emails there", async () => {
    const { first, harbor, admin, base, accountId } = await account();
    const made = await bookingConfirmed(admin, base, "Welcome to the building");
    const saved = (await expectStatus(
      admin.post(`/v1/accounts/${accountId}/starters`, {
        name: "Building welcome",
        commonTemplate: made.id,
      }),
      201,
    )) as Starter;
    expect(saved).toMatchObject({ name: "Building welcome", saved: true });

    // From an email of a Workspace: Save as template for all workspaces.
    await expectStatus(
      first.owner.put("/v1/templates/house_rules", {
        schema: { type: "object", properties: {} },
        sample: {},
        source: "editor",
        name: "House rules",
        starter: "newsletter",
      }),
      200,
    );
    const fromEmail = (await expectStatus(
      first.owner.post("/v1/starters", {
        name: "House rules",
        template: "house_rules",
        forAllWorkspaces: true,
      }),
      201,
    )) as Starter;
    const manager = await managerOf(api, harbor);
    await expectStatus(
      manager.post("/v1/starters", { name: "Mine", template: made.key, forAllWorkspaces: true }),
      403,
    );

    for (const caller of [harbor.owner, manager]) {
      const { starters } = (await expectStatus(caller.get("/v1/starters"), 200)) as {
        starters: Starter[];
      };
      const fromAccount = starters.filter((s) => s.account !== undefined).map((s) => s.name);
      expect(fromAccount).toEqual(["House rules", "Building welcome"]);
    }
    await expectStatus(
      manager.put("/v1/templates/welcome_note", {
        schema: { type: "object", properties: {} },
        sample: {},
        source: "editor",
        name: "Welcome note",
        starter: saved.id,
      }),
      200,
    );
    const created = (await expectStatus(
      manager.post("/v1/preview", { template: "welcome_note", locale: "en-US" }),
      200,
    )) as { html: string };
    expect(created.html).toContain("Welcome to the building");
    expect(created.html).toContain("Harbor Lodge · +1 555 0199");
    // A Workspace can't take the Account's out of its gallery; the Admin can.
    await expectStatus(manager.delete(`/v1/starters/${fromEmail.id}`), 404);
    await expectStatus(admin.delete(`/v1/accounts/${accountId}/starters/${fromEmail.id}`), 204);
    const listed = (await expectStatus(admin.get(`/v1/accounts/${accountId}/starters`), 200)) as {
      starters: Starter[];
    };
    expect(listed.starters.map((s) => s.name)).toEqual(["Building welcome"]);
  });

  test("the draft says what its Publish sends, block by block, in a manager's words", async () => {
    const { admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    const read = async () =>
      (await expectStatus(admin.get(`${base}/${made.id}`), 200)) as CommonTemplateWithDraft;
    expect((await read()).changes).toEqual([
      { kind: "added", what: "The whole email: workspaces get it for the first time" },
    ]);
    await publish(admin, base, made.id);
    expect((await read()).changes).toEqual([]);

    await expectStatus(admin.put(`${base}/${made.id}/texts/subject`, { value: "Booked!" }), 200);
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: "<h1>See you on {{ date }}</h1>" }),
      200,
    );
    await expectStatus(admin.put(`${base}/${made.id}/locks/el_footer`, {}), 200);
    const { changes } = await read();
    expect(changes).toEqual([
      { kind: "changed", what: "Subject" },
      { kind: "changed", what: "Text “See you on …”" },
      { kind: "locked", what: expect.stringMatching(/^Text “/) },
    ]);
    expect(JSON.stringify(changes)).not.toMatch(/el_|Slot|Element/);
  });

  /** The Welcome Starter's First name, with Resident name and Unit beside it (docs/adr/0105). */
  const RESIDENT = {
    schema: {
      type: "object",
      properties: {
        firstName: { type: "string", title: "First name" },
        residentName: { type: "string", title: "Resident name" },
        unit: { type: "string", title: "Unit" },
      },
    },
    sample: { firstName: "Ada", residentName: "Ana Ruiz", unit: "4B" },
  };

  test("details added to a common email go out with its next revision: copies using it take them, an own version on Use theirs (docs/adr/0105)", async () => {
    const { first, harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    await publish(admin, base, made.id);
    const manager = await managerOf(api, harbor);
    const slot = `/v1/templates/${made.key}/slots/${TITLE}/en-US`;
    await expectStatus(manager.put(slot, { value: "Harbor says hello" }), 200);
    await expectStatus(manager.post("/v1/publish", { only: { templates: [made.key] } }), 201);

    // The Admin adds Resident name and Unit, and uses them.
    expect(await expectStatus(admin.put(`${base}/${made.id}/details`, RESIDENT), 200)).toEqual(
      RESIDENT,
    );
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/${TITLE}`, {
        value: "<h1>A parcel for {{ residentName }} in {{ unit }}</h1>",
      }),
      200,
    );
    const draft = (await expectStatus(
      admin.get(`${base}/${made.id}`),
      200,
    )) as CommonTemplateWithDraft;
    expect(draft.draft).toMatchObject({ schema: RESIDENT.schema, sample: RESIDENT.sample });
    expect(draft.unpublishedChanges).toBe(true);
    expect(draft.changes).toEqual([
      { kind: "added", what: "Field “Resident name”" },
      { kind: "added", what: "Field “Unit”" },
      { kind: "changed", what: "Text “A parcel for … in …”" },
    ]);
    // Its preview shows their examples.
    const preview = (await expectStatus(
      admin.post(`${base}/${made.id}/preview`, { workspace: first.workspaceId }),
      200,
    )) as CommonPreview;
    expect(preview.html).toContain("A parcel for Ana Ruiz in 4B");

    await publish(admin, base, made.id);

    // A copy using the Account's email has them, named, with their examples; its app sends them.
    const copy = await templateIn(first, made.key);
    expect(copy.schema).toEqual(RESIDENT.schema);
    expect(copy.sample).toEqual(RESIDENT.sample);
    expect(copy.common).toMatchObject({ mode: "common", basedOnRevision: 2 });
    const sent = await render(api, first, made.key, { residentName: "Sam Lee", unit: "7C" });
    expect(sent.html).toContain("A parcel for Sam Lee in 7C");

    // An own version keeps its own details until it uses theirs.
    expect(Object.keys((await templateIn(manager, made.key)).schema.properties as object)).toEqual([
      "firstName",
    ]);
    await expectStatus(manager.post(`/v1/templates/${made.key}/common/use`), 200);
    expect((await templateIn(manager, made.key)).schema).toEqual(RESIDENT.schema);
    const theirs = await render(api, harbor, made.key, { residentName: "Kim", unit: "1A" });
    expect(theirs.html).toContain("A parcel for Kim in 1A");

    // Renamed, it's a change the next Publish lists.
    const renamed = structuredClone(RESIDENT);
    renamed.schema.properties.unit.title = "Flat";
    await expectStatus(admin.put(`${base}/${made.id}/details`, renamed), 200);
    const again = (await expectStatus(
      admin.get(`${base}/${made.id}`),
      200,
    )) as CommonTemplateWithDraft;
    expect(again.changes).toEqual([{ kind: "changed", what: "Field “Flat”" }]);
  });

  test("a common email's details: examples that don't fit, and a detail its text still uses, are refused", async () => {
    const { maple, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    const details = `${base}/${made.id}/details`;
    const wrong = structuredClone(RESIDENT) as { schema: object; sample: object };
    wrong.schema = {
      ...RESIDENT.schema,
      properties: { ...RESIDENT.schema.properties, unit: { type: "number", title: "Unit" } },
    };
    expect(await expectStatus(admin.put(details, wrong), 400)).toMatchObject({
      error: { code: "invalid_sample" },
    });

    await expectStatus(admin.put(details, RESIDENT), 200);
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/subject`, { value: "A parcel for {{ residentName }}" }),
      200,
    );
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: "<h1>Unit {{ unit }}</h1>" }),
      200,
    );
    // Removing both, or renaming one, while the text uses them: nothing is stored.
    const firstNameOnly = {
      schema: { type: "object", properties: { firstName: RESIDENT.schema.properties.firstName } },
      sample: { firstName: "Ada" },
    };
    expect(await expectStatus(admin.put(details, firstNameOnly), 409)).toMatchObject({
      error: {
        code: "variables_in_use",
        slots: [
          { slot: TITLE, locale: "en-US", variables: ["unit"] },
          { slot: "subject", locale: "en-US", variables: ["residentName"] },
        ],
      },
    });
    const { residentName, ...others } = RESIDENT.schema.properties;
    const renamedKey = {
      schema: { type: "object", properties: { ...others, resident: residentName } },
      sample: { firstName: "Ada", unit: "4B", resident: "Ana Ruiz" },
    };
    await expectStatus(admin.put(details, renamedKey), 409);
    const read = (await expectStatus(
      admin.get(`${base}/${made.id}`),
      200,
    )) as CommonTemplateWithDraft;
    expect(read.draft.schema).toEqual(RESIDENT.schema);

    // Taken out of the text, it goes.
    await expectStatus(admin.put(`${base}/${made.id}/texts/subject`, { value: "A parcel" }), 200);
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: "<h1>A parcel</h1>" }),
      200,
    );
    expect(await expectStatus(admin.put(details, firstNameOnly), 200)).toEqual(firstNameOnly);

    // Only the Account's Owners and Admins write them.
    const manager = await managerOf(api, await placeOf(maple));
    await expectStatus(manager.in("").put(details, RESIDENT), 404);
    await expectStatus(admin.in("").put(`${base}/${crypto.randomUUID()}/details`, RESIDENT), 404);
    // Signed in, the Admin names no Workspace.
    expect(await expectStatus(admin.in("").put(details, RESIDENT), 200)).toEqual(RESIDENT);
  });

  test("a Locked block reading a new detail: an own version gets that detail with it, and still publishes (docs/adr/0105)", async () => {
    const { harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    await publish(admin, base, made.id);
    const manager = await managerOf(api, harbor);
    const slot = `/v1/templates/${made.key}/slots/${TITLE}/en-US`;
    await expectStatus(manager.put(slot, { value: "Harbor says hello" }), 200);
    await expectStatus(manager.post("/v1/publish", { only: { templates: [made.key] } }), 201);

    await expectStatus(admin.put(`${base}/${made.id}/details`, RESIDENT), 200);
    await expectStatus(
      admin.put(`${base}/${made.id}/texts/${FOOTER}`, {
        value: "<p>{{ workspace.name }} · Unit {{ unit }}</p>",
      }),
      200,
    );
    await expectStatus(admin.put(`${base}/${made.id}/locks/el_footer`, {}), 200);
    await publish(admin, base, made.id);

    // Still its own version, with the Unit the Locked footer reads, and no other of theirs.
    const own = await templateIn(manager, made.key);
    expect(own.common).toMatchObject({ mode: "own", updated: true });
    expect(own.schema.properties).toEqual({
      firstName: RESIDENT.schema.properties.firstName,
      unit: RESIDENT.schema.properties.unit,
    });
    expect(own.sample).toMatchObject({ unit: "4B" });
    await expectStatus(manager.put(slot, { value: "Harbor says hi" }), 200);
    await expectStatus(manager.post("/v1/publish", { only: { templates: [made.key] } }), 201);
    const sent = await render(api, harbor, made.key, { unit: "9A" });
    expect(sent.html).toContain("Harbor says hi");
    expect(sent.html).toContain("Harbor Lodge · Unit 9A");
  });

  test("the Admin previews the draft as each Workspace would send it", async () => {
    const { harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    const preview = (await expectStatus(
      admin.post(`${base}/${made.id}/preview`, { workspace: harbor.workspaceId }),
      200,
    )) as { subject: string; html: string };
    expect(preview.subject).toBe("Welcome aboard!");
    expect(preview.html).toContain("Harbor Lodge · +1 555 0199");
    expect(preview.html.toLowerCase()).toContain("#0000bb");

    // Its Ready to send?: the checks a publish runs, with the preview text to compare.
    const checked = (await expectStatus(
      admin.post(`${base}/${made.id}/preview`, { workspace: harbor.workspaceId, checkLinks: true }),
      200,
    )) as CommonPreview;
    expect(checked.previewText).not.toBe("");
    expect(checked.checks).toContainEqual(
      expect.objectContaining({
        check: "links",
        level: "warning",
        message: expect.stringMatching(/a placeholder address/),
      }),
    );

    // Removing an Element from the design removes its text.
    const without = {
      ...made.draft.design,
      elements: made.draft.design.elements.filter((e) => e.id !== "el_footer"),
    };
    const set = (await expectStatus(
      admin.put(`${base}/${made.id}/design`, { design: without }),
      200,
    )) as { removedSlots: string[] };
    expect(set.removedSlots).toEqual([`templates/${made.key}/slots/${FOOTER}/en-US`]);
    const after = (await expectStatus(
      admin.get(`${base}/${made.id}`),
      200,
    )) as CommonTemplateWithDraft;
    expect(after.draft.texts[FOOTER]).toBeUndefined();
    await expectStatus(admin.put(`${base}/${made.id}/texts/${FOOTER}`, { value: "x" }), 400);
  });

  test("Send test: the draft as the chosen Workspace sends it, to your own proven sign-in email", async () => {
    const { maple, harbor, admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    const sentBefore = api.testSends.length;

    const sent = (await expectStatus(
      admin.post(`${base}/${made.id}/test`, { workspace: harbor.workspaceId }),
      201,
    )) as { to: string; subject: string };
    const mail = api.testSends.at(-1)!;
    expect(api.testSends.length).toBe(sentBefore + 1);
    // To the Admin themselves, marked as a test, as Harbor Lodge would send it.
    expect(sent).toMatchObject({ to: maple.owner.email, subject: "[Test] Welcome aboard!" });
    expect(mail).toMatchObject({ to: maple.owner.email, subject: "[Test] Welcome aboard!" });
    expect(mail.html).toContain("Harbor Lodge · +1 555 0199");
    expect(mail.text).toContain("Your stay is booked");
    // It's the Account's draft: Harbor Lodge's Sent log doesn't list it.
    const { emails } = (await expectStatus(harbor.owner.get("/v1/sent"), 200)) as {
      emails: unknown[];
    };
    expect(emails).toEqual([]);
    // Nowhere but the Account's own Workspaces, and the body names no other recipient.
    const stranger = await api.createWorkspace("Elsewhere");
    await expectStatus(
      admin.post(`${base}/${made.id}/test`, { workspace: stranger.workspaceId }),
      404,
    );
    await expectStatus(
      admin.post(`${base}/${made.id}/test`, {
        workspace: harbor.workspaceId,
        to: "someone@example.com",
      }),
      400,
    );
    // A Workspace's Manager isn't the Account's.
    const manager = await managerOf(api, harbor);
    await expectStatus(
      manager.post(`${base}/${made.id}/test`, { workspace: harbor.workspaceId }),
      404,
    );
  });

  test("Send test waits for a sign-in email proven by an emailed link, and counts as a test send (docs/adr/0071)", async () => {
    const own = await createTestApi({ testSendLimits: { sendsPerMemberPerHour: 2 } });
    try {
      // A password sign-up proves nothing about the address.
      const email = testEmail("pat");
      const pat = await own.signUp(email);
      const [patsAccount] = (
        (await expectStatus(pat.get("/v1/accounts"), 200)) as {
          accounts: { accountId: string }[];
        }
      ).accounts;
      const { workspaces } = (await expectStatus(
        pat.get(`/v1/accounts/${patsAccount!.accountId}/workspaces`),
        200,
      )) as { workspaces: { workspaceId: string }[] };
      const base = `/v1/accounts/${patsAccount!.accountId}/common-templates`;
      const made = (await expectStatus(
        pat.post(base, { name: "Welcome", starter: "welcome" }),
        201,
      )) as CommonTemplateWithDraft;
      const workspace = workspaces[0]!.workspaceId;

      const unproven = (await expectStatus(
        pat.post(`${base}/${made.id}/test`, { workspace }),
        403,
      )) as { error: { code: string } };
      expect(unproven.error.code).toBe("email_not_verified");
      expect(own.testSends).toHaveLength(0);

      const proven = await own.signInWithMagicLink(email);
      await expectStatus(proven.post(`${base}/${made.id}/test`, { workspace }), 201);
      await expectStatus(proven.post(`${base}/${made.id}/test`, { workspace }), 201);
      // The same hourly limit as every test send.
      await expectStatus(proven.post(`${base}/${made.id}/test`, { workspace }), 429);
      expect(own.testSends.filter((mail) => mail.to === email)).toHaveLength(2);
    } finally {
      await own.close();
    }
  });

  test("each Workspace sends it with its own Theme, even one whose Theme was never published (docs/adr/0074)", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const admin = maple.owner;
    const base = `/v1/accounts/${maple.accountId}/common-templates`;
    // The Account's Brand: a Workspace made after it starts with it live.
    await expectStatus(
      admin.in("").put(`/v1/accounts/${maple.accountId}/theme/primaryColor`, { value: "#0a7d5c" }),
      200,
    );
    const harbor = await sibling(maple, "Harbor Lodge");
    // Maple Court changed its own Brand but never published it.
    const first = await placeOf(maple);
    await expectStatus(first.owner.put("/v1/theme/primaryColor", { value: "#aa0000" }), 200);

    const made = await bookingConfirmed(admin, base);
    await publish(admin, base, made.id);

    expect((await render(api, harbor, made.key)).html.toLowerCase()).toContain("#0a7d5c");
    expect((await render(api, first, made.key)).html.toLowerCase()).toContain("#aa0000");
  });

  test("a common email holds a Workspace's Saved sections only as copies (docs/adr/0066)", async () => {
    const { admin, base } = await account();
    const made = await bookingConfirmed(admin, base);
    const synced = {
      ...made.draft.design,
      elements: [
        ...made.draft.design.elements,
        { id: "el_sync", type: "synced", sectionId: "sec_harbor" },
      ],
    };
    expect(
      await expectStatus(admin.put(`${base}/${made.id}/design`, { design: synced }), 400),
    ).toMatchObject({ error: { message: expect.stringMatching(/synced section/) } });
  });

  test("Account sections: saved in a common email, used synced, and Locked in every Workspace (docs/adr/0079)", async () => {
    const { harbor, admin, base, accountId } = await account();
    const sections = `/v1/accounts/${accountId}/sections`;
    const made = await bookingConfirmed(admin, base);
    const footer = made.draft.design.elements.find((e) => e.id === "el_footer")!;
    const content = {
      design: { ...made.draft.design, elements: [{ ...footer, id: "el_legal" }] },
      texts: {
        "el_legal.text": { "en-US": "<p>Riverside Holdings Ltd · Registered in Leeds</p>" },
      },
    };
    // Saved by the Admin, signed in, with no Workspace named.
    const saved = (await expectStatus(
      admin.in("").post(sections, { name: "Legal footer", content }),
      201,
    )) as { id: string };

    // Used synced in the common email: one synced Element in its design.
    const synced = {
      ...made.draft.design,
      elements: [
        ...made.draft.design.elements,
        { id: "el_legalsync", type: "synced", sectionId: saved.id },
      ],
    };
    await expectStatus(admin.put(`${base}/${made.id}/design`, { design: synced }), 200);
    const listed = (await expectStatus(admin.in("").get(sections), 200)) as {
      sections: { id: string; usedIn: { template: string; name: string }[] }[];
    };
    expect(listed.sections).toEqual([
      expect.objectContaining({
        id: saved.id,
        name: "Legal footer",
        usedIn: [{ template: made.key, name: "Booking confirmed" }],
      }),
    ]);
    // Its preview shows the section's text.
    const preview = (await expectStatus(
      admin.post(`${base}/${made.id}/preview`, { workspace: harbor.workspaceId }),
      200,
    )) as CommonPreview;
    expect(preview.html).toContain("Riverside Holdings Ltd");

    await publish(admin, base, made.id);
    expect((await render(api, harbor, made.key)).html).toContain("Riverside Holdings Ltd");
    // In the Workspace it's the Account's content, Locked: no one there changes it.
    const manager = await managerOf(api, harbor);
    const copy = await templateIn(manager, made.key);
    const design = await designIn(manager, made.key);
    const placed = design.elements.filter((e) => copy.common!.locked.includes(e.id));
    expect(placed).toHaveLength(1);
    expect(design.elements.some((e) => e.type === "synced")).toBe(false);
    await expectStatus(
      manager.put(`/v1/templates/${made.key}/body-design`, {
        design: { ...design, elements: design.elements.filter((e) => e.id !== placed[0]!.id) },
      }),
      409,
    );

    // A change to the section waits in each common email holding it, for its publish.
    expect(
      ((await expectStatus(admin.get(`${base}/${made.id}`), 200)) as CommonTemplate)
        .unpublishedChanges,
    ).toBe(false);
    await expectStatus(
      admin.in("").put(`${sections}/${saved.id}`, {
        content: {
          ...content,
          texts: { "el_legal.text": { "en-US": "<p>Riverside Group plc</p>" } },
        },
      }),
      200,
    );
    expect(
      ((await expectStatus(admin.get(`${base}/${made.id}`), 200)) as CommonTemplate)
        .unpublishedChanges,
    ).toBe(true);
    await publish(admin, base, made.id);
    const updated = (await render(api, harbor, made.key)).html;
    expect(updated).toContain("Riverside Group plc");
    expect(updated).not.toContain("Riverside Holdings Ltd");
    // The same block, Locked as before: the Workspace's copy follows it.
    expect((await templateIn(manager, made.key)).common!.locked).toEqual(copy.common!.locked);

    // Deleting it leaves the common email as it was: nothing new to publish.
    await expectStatus(admin.in("").delete(`${sections}/${saved.id}`), 204);
    const after = (await expectStatus(
      admin.get(`${base}/${made.id}`),
      200,
    )) as CommonTemplateWithDraft;
    expect(after.unpublishedChanges).toBe(false);
    expect(after.draft.design.elements.some((e) => e.type === "synced")).toBe(false);

    // Only the Account's Owners and Admins reach them.
    await expectStatus(manager.in("").get(sections), 404);
  });

  describe("Locked Elements", () => {
    test("a design save and a lock change at the same moment lose neither", async () => {
      const { admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const footer = made.draft.design.elements.find((e) => e.id === "el_footer")!;
      // Each round stores a design with one more block while the footer's Lock is switched, and
      // the title reworded: three writers of one draft, each reading it before it writes.
      for (let round = 1; round <= 12; round += 1) {
        const lock = round % 2 === 1;
        const design = {
          ...made.draft.design,
          elements: [
            ...made.draft.design.elements,
            ...Array.from({ length: round }, (_, i) => ({ ...footer, id: `el_more${String(i)}` })),
          ],
        };
        const title = `Booked, round ${String(round)}`;
        const answers = await Promise.all([
          admin.put(`${base}/${made.id}/design`, { design }),
          lock
            ? admin.put(`${base}/${made.id}/locks/el_footer`, {})
            : admin.delete(`${base}/${made.id}/locks/el_footer`),
          admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: title }),
        ]);
        expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
        const { draft } = (await expectStatus(
          admin.get(`${base}/${made.id}`),
          200,
        )) as CommonTemplateWithDraft;
        expect(draft.design.elements.map((e) => e.id)).toEqual(design.elements.map((e) => e.id));
        expect(draft.locked ?? []).toEqual(lock ? ["el_footer"] : []);
        expect(draft.texts[TITLE]).toBe(title);
      }
    });

    test("an Admin locks a block; Workspaces can't change, move or delete it", async () => {
      const { harbor, admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const locked = (await expectStatus(
        admin.put(`${base}/${made.id}/locks/el_footer`, {}),
        200,
      )) as { locked: string[] };
      expect(locked.locked).toEqual(["el_footer"]);
      // A lock is part of the draft: it reaches the Workspaces when it's published.
      const read = (await expectStatus(
        admin.get(`${base}/${made.id}`),
        200,
      )) as CommonTemplateWithDraft;
      expect(read.draft.locked).toEqual(["el_footer"]);
      expect(read.unpublishedChanges).toBe(true);
      // Only Elements the design has.
      await expectStatus(admin.put(`${base}/${made.id}/locks/el_nothing`, {}), 400);
      await publish(admin, base, made.id);

      const manager = await managerOf(api, harbor);
      expect((await templateIn(manager, made.key)).common).toMatchObject({
        locked: ["el_footer"],
      });

      // Its text, at the Workspace.
      const footerText = `/v1/templates/${made.key}/slots/${FOOTER}/en-US`;
      const refused = (await expectStatus(
        manager.put(footerText, { value: "Our own footer" }),
        409,
      )) as { error: { code: string } };
      expect(refused.error.code).toBe("locked");
      await expectStatus(manager.delete(footerText), 409);

      const design = await designIn(manager, made.key);
      const footer = design.elements.find((e) => e.id === "el_footer")!;
      const others = design.elements.filter((e) => e.id !== "el_footer");
      const designPath = `/v1/templates/${made.key}/body-design`;
      // Deleted, changed, or moved into another block.
      for (const changed of [
        { ...design, elements: others },
        {
          ...design,
          elements: design.elements.map((e) =>
            e.id === "el_footer" ? { ...e, style: { padding: "0px" } } : e,
          ),
        },
        {
          ...design,
          elements: others.map((e) =>
            e.type === "section" ? { ...e, children: [...e.children, footer] } : e,
          ),
        },
      ]) {
        const answer = (await expectStatus(manager.put(designPath, { design: changed }), 409)) as {
          error: { code: string };
        };
        expect(answer.error.code).toBe("locked");
      }
      await expectStatus(manager.delete(designPath), 409);
      // Nothing was changed: it's still the Account's email.
      expect((await templateIn(manager, made.key)).common).toMatchObject({ mode: "common" });

      // Everything else stays theirs to change, the blocks around it moved too.
      const reordered = { ...design, elements: [footer, ...others.toReversed()] };
      await expectStatus(manager.put(designPath, { design: reordered }), 200);
      expect((await templateIn(manager, made.key)).common).toMatchObject({ mode: "own" });

      // Unlocked and published again, it's theirs to change too.
      await expectStatus(admin.delete(`${base}/${made.id}/locks/el_footer`), 200);
      await publish(admin, base, made.id);
      await expectStatus(manager.put(footerText, { value: "Our own footer" }), 200);
    });

    test("a Workspace isn't warned about a locked block's links: the Account's own check covers them", async () => {
      const { harbor, admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      await publish(admin, base, made.id);
      const manager = await managerOf(api, harbor);
      const linkWarnings = async () => {
        const { checks } = (await expectStatus(manager.post("/v1/checks"), 200)) as {
          checks: { check: string; template?: string; element?: string }[];
        };
        return checks
          .filter((check) => check.check === "links" && check.template === made.key)
          .map((check) => check.element);
      };
      // The Get started button still goes to example.com.
      expect(await linkWarnings()).toContain("el_start");

      await expectStatus(admin.put(`${base}/${made.id}/locks/el_start`, {}), 200);
      await publish(admin, base, made.id);
      expect(await linkWarnings()).not.toContain("el_start");
      // The Account's own check still says it.
      const checked = (await expectStatus(
        admin.post(`${base}/${made.id}/preview`, { workspace: harbor.workspaceId }),
        200,
      )) as CommonPreview;
      expect(checked.checks).toContainEqual(
        expect.objectContaining({ check: "links", element: "el_start" }),
      );
    });

    test("an own version sends the Account's locked blocks, whatever its drafts held", async () => {
      const { harbor, admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      await publish(admin, base, made.id);
      const manager = await managerOf(api, harbor);
      const slot = (name: string) => `/v1/templates/${made.key}/slots/${name}/en-US`;
      const publishEmail = async () =>
        (
          (await expectStatus(
            manager.post("/v1/publish", { only: { templates: [made.key] } }),
            201,
          )) as {
            version: number;
          }
        ).version;

      // Before anything is locked, Harbor makes the email its own, footer and all.
      await expectStatus(manager.put(slot(TITLE), { value: "Harbor says hello" }), 200);
      await expectStatus(manager.put(slot(FOOTER), { value: "<p>Harbor's own footer</p>" }), 200);
      const ownFooter = await publishEmail();
      expect((await render(api, harbor, made.key)).html).toContain("Harbor's own footer");

      // The Account locks its footer and rewords it.
      await expectStatus(admin.put(`${base}/${made.id}/locks/el_footer`, {}), 200);
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/${FOOTER}`, { value: "<p>© Elevated Living</p>" }),
        200,
      );
      await publish(admin, base, made.id);

      // Harbor's version is still its own, now with the Account's footer in its drafts: its
      // next publish sends it, beside Harbor's own title.
      expect((await templateIn(manager, made.key)).common).toMatchObject({
        mode: "own",
        updated: true,
        locked: ["el_footer"],
      });
      const { locales } = (await expectStatus(
        manager.get(`/v1/templates/${made.key}/slots`),
        200,
      )) as { locales: Record<string, Record<string, { value: string }>> };
      expect(locales["en-US"]![FOOTER]!.value).toBe("<p>© Elevated Living</p>");
      expect(locales["en-US"]![TITLE]!.value).toBe("Harbor says hello");
      await publishEmail();
      const sent = await render(api, harbor, made.key);
      expect(sent.html).toContain("© Elevated Living");
      expect(sent.html).toContain("Harbor says hello");
      expect(sent.html).not.toContain("Harbor's own footer");

      // Going back to the Version with Harbor's footer keeps the Account's: the locked block is
      // taken from the Account's revision whenever the email is published.
      await expectStatus(
        manager.post(`/v1/versions/${String(ownFooter)}/rollback`, {
          only: { templates: [made.key] },
        }),
        201,
      );
      const back = await render(api, harbor, made.key);
      expect(back.html).toContain("© Elevated Living");
      expect(back.html).not.toContain("Harbor's own footer");
      // So does the preview of the drafts.
      const preview = (await expectStatus(
        manager.post("/v1/preview", { template: made.key }),
        200,
      )) as { html: string };
      expect(preview.html).toContain("© Elevated Living");
    });

    test("a locked block an own version had deleted comes back where the Account has it", async () => {
      const { harbor, admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      await publish(admin, base, made.id);
      const manager = await managerOf(api, harbor);
      const design = await designIn(manager, made.key);
      const withoutFooter = {
        ...design,
        elements: design.elements.filter((e) => e.id !== "el_footer" && e.id !== "el_title"),
      };
      await expectStatus(
        manager.put(`/v1/templates/${made.key}/body-design`, { design: withoutFooter }),
        200,
      );

      await expectStatus(admin.put(`${base}/${made.id}/locks/el_footer`, {}), 200);
      await publish(admin, base, made.id);

      const ids = (await designIn(manager, made.key)).elements.map((e) => e.id);
      expect(ids).toEqual([...withoutFooter.elements.map((e) => e.id), "el_footer"]);
      await expectStatus(manager.post("/v1/publish", { only: { templates: [made.key] } }), 201);
      const sent = await render(api, harbor, made.key);
      expect(sent.html).toContain("Harbor Lodge · +1 555 0199");
      expect(sent.html).not.toContain("Your stay is booked");
    });
  });
});
