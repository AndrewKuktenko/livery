/**
 * Account fields: values an Account's app sends with every email (Move-out date), defined once on
 * the Account by its Owners and Admins, or its developer key, and read by every Workspace of it.
 * A field's key never changes. A field an email, Starter or section uses can't change type or
 * go, and a key an email already has as its own field can't become an Account field's.
 */
import type { AccountField, AccountFieldUse, CreatedApiKey } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { withAccount } from "../src/db/client.ts";
import { accountFields } from "../src/db/schema.ts";
import {
  BASE_URL,
  createTestApi,
  testEmail,
  type Person,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";

async function expectStatus(response: Promise<Response>, status: number): Promise<any> {
  const settled = await response;
  const text = await settled.text();
  // The body shows beside a status that isn't the one expected.
  expect({ status: settled.status, body: text }).toEqual({ status, body: expect.any(String) });
  return text ? (JSON.parse(text) as unknown) : undefined;
}

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const ACCOUNT = "Elevated Living";

interface Place {
  workspaceId: string;
  /** The Account's Owner, in this Workspace. */
  owner: Person;
}

/**
 * An Account named Elevated Living with two Workspaces, Maple Court and Harbor House. `owner`
 * is its Owner naming no Workspace; `fields` its fields' path.
 */
async function account() {
  const maple = await api.createWorkspace("Maple Court");
  const owner = maple.owner.in("");
  await expectStatus(owner.patch(`/v1/accounts/${maple.accountId}`, { name: ACCOUNT }), 200);
  const { workspaceId } = await expectStatus(
    owner.post("/v1/workspaces", { name: "Harbor House", accountId: maple.accountId }),
    201,
  );
  const harbor: Place = { workspaceId, owner: maple.owner.in(workspaceId) };
  return {
    maple,
    harbor,
    owner,
    fields: `/v1/accounts/${maple.accountId}/fields`,
  };
}

const MOVE_OUT: AccountField = {
  key: "move_out_date",
  name: "Move-out date",
  type: "date",
  example: "2027-01-31",
};

/** An email made in the editor, `name`, with a text Element whose words are `words`. */
async function editorEmail(
  caller: Person | WorkspaceSession,
  key: string,
  name: string,
  words: string,
  properties: Record<string, unknown> = {},
  sample: Record<string, unknown> = {},
  source: "editor" | "code" = "editor",
) {
  await expectStatus(
    caller.put(`/v1/templates/${key}`, {
      schema: { type: "object", properties },
      sample,
      source,
      name,
    }),
    200,
  );
  await expectStatus(
    caller.put(`/v1/templates/${key}/body-design`, {
      design: { version: 1, elements: [{ id: "el_note", type: "text" }] },
    }),
    200,
  );
  await expectStatus(
    caller.put(`/v1/templates/${key}/slots/el_note.text/en-US`, { value: `<p>${words}</p>` }),
    200,
  );
}

/** The refusal of a write over a field emails use: its `uses`. */
async function refusedInUse(response: Promise<Response>): Promise<AccountFieldUse[]> {
  const body = await expectStatus(response, 409);
  expect(body.error).toMatchObject({ code: "field_in_use", message: expect.any(String) });
  return body.error.uses;
}

describe("an Account's fields", () => {
  test("an Owner adds a field with a typed key, every Workspace reads it", async () => {
    const { maple, harbor, owner, fields } = await account();

    const made = await expectStatus(owner.post(fields, MOVE_OUT), 201);
    expect(made).toEqual(MOVE_OUT);

    for (const caller of [maple.owner, harbor.owner]) {
      expect(await expectStatus(caller.get("/v1/account-fields"), 200)).toEqual({
        account: ACCOUNT,
        fields: [MOVE_OUT],
      });
    }
    expect(await expectStatus(owner.get(fields), 200)).toEqual({ fields: [MOVE_OUT] });

    const { events } = await expectStatus(owner.get(`/v1/accounts/${maple.accountId}/audit`), 200);
    expect(events.map((e: { summary: string }) => e.summary)).toContain(
      "Added the field “Move-out date” every email can use",
    );
  });

  test("a key is made from the name when none is typed", async () => {
    const { owner, fields } = await account();
    expect(await expectStatus(owner.post(fields, { name: "Resident name" }), 201)).toEqual({
      key: "residentName",
      name: "Resident name",
      type: "text",
      example: "",
    });
    // Another with the same name gets a key of its own.
    expect(await expectStatus(owner.post(fields, { name: "Resident name" }), 201)).toMatchObject({
      key: "residentName2",
    });
    // A long name's key stays a key a field may have, numbered or not.
    const long = "x".repeat(70);
    const first = await expectStatus(owner.post(fields, { name: long.slice(0, 60) }), 201);
    const second = await expectStatus(owner.post(fields, { name: long.slice(0, 60) }), 201);
    expect([first.key, second.key]).toEqual(["x".repeat(60), `${"x".repeat(59)}2`]);
    // A name like one of Livery's own words gets another key.
    expect(await expectStatus(owner.post(fields, { name: "Workspace" }), 201)).toMatchObject({
      key: "workspaceDetail",
    });
  });

  test("a key made from the name passes the keys emails have as their own", async () => {
    const { harbor, owner, fields } = await account();
    await editorEmail(harbor.owner, "letter", "Move-out letter", "Hello {{ moveOutDate }}", {
      moveOutDate: { type: "string", format: "date", title: "Move-out date" },
    });
    // Made from the name, it's numbered past the email's.
    const date = { type: "date", example: "2027-01-31" };
    expect(
      await expectStatus(owner.post(fields, { name: "Move-out date", ...date }), 201),
    ).toMatchObject({ key: "moveOutDate2" });
    // Typed, it's refused, naming the email.
    expect(
      await refusedInUse(owner.post(fields, { name: "Leaving", ...date, key: "moveOutDate" })),
    ).toEqual([{ workspace: "Harbor House", email: "Move-out letter", where: "email" }]);
  });

  test("a change to a field's example or type names it in the account's activity", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await expectStatus(owner.patch(`${fields}/move_out_date`, { example: "2027-03-01" }), 200);
    await expectStatus(owner.patch(`${fields}/move_out_date`, { type: "text" }), 200);
    const { events } = await expectStatus(owner.get(`/v1/accounts/${maple.accountId}/audit`), 200);
    const summaries = events.map((e: { summary: string }) => e.summary);
    expect(summaries.filter((s: string) => s.startsWith("Changed"))).toEqual([
      "Changed the field “Move-out date” every email can use",
      "Changed the field “Move-out date” every email can use",
    ]);
  });

  test("keys are checked", async () => {
    const { owner, fields } = await account();
    for (const key of ["1st", "move-out", "workspace", "theme"]) {
      const body = await expectStatus(owner.post(fields, { ...MOVE_OUT, key }), 400);
      expect({ key, code: body.error.code }).toEqual({ key, code: "invalid_key" });
    }
    // Over 60 characters, the request itself is refused, as the key rule says.
    expect(
      await expectStatus(owner.post(fields, { ...MOVE_OUT, key: "a".repeat(61) }), 400),
    ).toMatchObject({ error: { message: expect.stringContaining("60 at most") } });
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    expect(
      await expectStatus(owner.post(fields, { ...MOVE_OUT, name: "Leaving on" }), 409),
    ).toMatchObject({ error: { code: "field_exists" } });
    expect(
      await expectStatus(
        owner.post(fields, { ...MOVE_OUT, key: "lease_end", example: "tomorrow" }),
        400,
      ),
    ).toMatchObject({ error: { code: "invalid_sample", message: "Pick a date" } });
    expect(await expectStatus(owner.get(fields), 200)).toEqual({ fields: [MOVE_OUT] });
  });

  test("a number, date or link field needs an example: every email that prints it shows one", async () => {
    const { owner, fields } = await account();
    for (const type of ["number", "date", "link"]) {
      const body = await expectStatus(owner.post(fields, { name: `No ${type}`, type }), 400);
      expect({ type, error: body.error }).toEqual({
        type,
        error: { code: "invalid_sample", message: "Add an example" },
      });
    }
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await expectStatus(owner.post(fields, { name: "Unit" }), 201);
    // Emptying one's example is refused, and so is a new type with none.
    for (const [key, change] of [
      ["move_out_date", { example: "  " }],
      ["unit", { type: "link" }],
    ] as const) {
      const body = await expectStatus(owner.patch(`${fields}/${key}`, change), 400);
      expect(body.error).toEqual({ code: "invalid_sample", message: "Add an example" });
    }
    // A text field may have none.
    await expectStatus(owner.patch(`${fields}/unit`, { name: "Flat", example: "" }), 200);
  });

  test("renaming and a new example apply, the key never changes", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    const changed = await expectStatus(
      owner.patch(`${fields}/move_out_date`, { name: "Move out", example: "2027-02-01" }),
      200,
    );
    expect(changed).toEqual({ ...MOVE_OUT, name: "Move out", example: "2027-02-01" });
    expect(await expectStatus(maple.owner.get("/v1/account-fields"), 200)).toMatchObject({
      fields: [changed],
    });

    // The key can't be changed, and an example must be of the field's type.
    await expectStatus(owner.patch(`${fields}/move_out_date`, { key: "leaving" }), 400);
    expect(
      await expectStatus(owner.patch(`${fields}/move_out_date`, { example: "soon" }), 400),
    ).toMatchObject({ error: { code: "invalid_sample" } });
    // A type change needs an example of the new type.
    expect(
      await expectStatus(owner.patch(`${fields}/move_out_date`, { type: "number" }), 400),
    ).toMatchObject({ error: { code: "invalid_sample" } });
    // Unused, its type may change.
    expect(
      await expectStatus(
        owner.patch(`${fields}/move_out_date`, { type: "number", example: "3" }),
        200,
      ),
    ).toEqual({ key: "move_out_date", name: "Move out", type: "number", example: "3" });
    await expectStatus(owner.patch(`${fields}/nothing_here`, { name: "Nothing" }), 404);

    const { events } = await expectStatus(owner.get(`/v1/accounts/${maple.accountId}/audit`), 200);
    expect(events.map((e: { summary: string }) => e.summary)).toContain(
      "Changed the field “Move out” every email can use",
    );
  });

  test("a field nothing uses goes", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await expectStatus(owner.delete(`${fields}/move_out_date`), 204);
    expect(await expectStatus(owner.get(fields), 200)).toEqual({ fields: [] });
    await expectStatus(owner.delete(`${fields}/move_out_date`), 404);
    const { events } = await expectStatus(owner.get(`/v1/accounts/${maple.accountId}/audit`), 200);
    expect(events.map((e: { summary: string }) => e.summary)).toContain(
      "Removed a field every email could use",
    );
  });
});

describe("a field in use", () => {
  test("a field in use can't change type or go", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await editorEmail(
      maple.owner,
      "move.reminder",
      "Move-out reminder",
      "See you {{ move_out_date }}",
    );

    const where = [{ workspace: "Maple Court", email: "Move-out reminder", where: "email" }];
    expect(await refusedInUse(owner.patch(`${fields}/move_out_date`, { type: "text" }))).toEqual(
      where,
    );
    expect(await refusedInUse(owner.delete(`${fields}/move_out_date`))).toEqual(where);
    // A rename and a new example are fine while it's used.
    await expectStatus(owner.patch(`${fields}/move_out_date`, { name: "Leaving on" }), 200);

    // Once the text doesn't read it, it can go.
    await expectStatus(
      maple.owner.put("/v1/templates/move.reminder/slots/el_note.text/en-US", {
        value: "<p>See you soon</p>",
      }),
      200,
    );
    await expectStatus(owner.delete(`${fields}/move_out_date`), 204);
  });

  test("a use only in an Account section", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await expectStatus(
      owner.post(`/v1/accounts/${maple.accountId}/sections`, {
        name: "Leaving",
        content: {
          design: { version: 1, elements: [{ id: "el_leaving", type: "text" }] },
          texts: { "el_leaving.text": { "en-US": "<p>Until {{ move_out_date }}</p>" } },
        },
      }),
      201,
    );
    const where = [{ workspace: ACCOUNT, email: "Leaving", where: "section" }];
    expect(await refusedInUse(owner.patch(`${fields}/move_out_date`, { type: "text" }))).toEqual(
      where,
    );
    expect(await refusedInUse(owner.delete(`${fields}/move_out_date`))).toEqual(where);
  });

  test("a use only in a saved Starter", async () => {
    const { harbor, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await editorEmail(
      harbor.owner,
      "promo",
      "Promo",
      "Leaving {{ move_out_date | date: '%b %d' }}",
    );
    await expectStatus(
      harbor.owner.post("/v1/starters", { name: "Move-out promo", template: "promo" }),
      201,
    );
    await expectStatus(harbor.owner.delete("/v1/templates/promo"), 200);

    const where = [{ workspace: "Harbor House", email: "Move-out promo", where: "starter" }];
    expect(await refusedInUse(owner.patch(`${fields}/move_out_date`, { type: "text" }))).toEqual(
      where,
    );
    expect(await refusedInUse(owner.delete(`${fields}/move_out_date`))).toEqual(where);
  });

  test("a use in a Workspace section, an Account template and a common email's draft", async () => {
    const { maple, harbor, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await expectStatus(
      maple.owner.post("/v1/sections", {
        name: "Footer",
        content: {
          design: { version: 1, elements: [{ id: "el_foot", type: "text" }] },
          texts: { "el_foot.text": { "en-US": "<p>{% if move_out_date %}Bye{% endif %}</p>" } },
        },
      }),
      201,
    );
    await editorEmail(harbor.owner, "promo", "Promo", "Leaving {{ move_out_date }}");
    await expectStatus(
      harbor.owner.post("/v1/starters", {
        name: "Ours",
        template: "promo",
        forAllWorkspaces: true,
      }),
      201,
    );
    await expectStatus(harbor.owner.delete("/v1/templates/promo"), 200);
    const common = `/v1/accounts/${maple.accountId}/common-templates`;
    const made = await expectStatus(
      owner.post(common, { name: "Booking confirmed", starter: "welcome" }),
      201,
    );
    await expectStatus(
      owner.put(`${common}/${made.id}/texts/subject`, { value: "Out on {{ move_out_date }}" }),
      200,
    );

    expect(await refusedInUse(owner.delete(`${fields}/move_out_date`))).toEqual([
      { workspace: "Maple Court", email: "Footer", where: "section" },
      { workspace: ACCOUNT, email: "Ours", where: "starter" },
      { workspace: ACCOUNT, email: "Booking confirmed", where: "common" },
    ]);
  });

  test("a condition or a repeat on the field, and the code around every email, are uses", async () => {
    const { maple, harbor, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await editorEmail(maple.owner, "move.when", "When you move", "Hello");
    await expectStatus(
      maple.owner.put("/v1/templates/move.when/body-design", {
        design: {
          version: 1,
          elements: [
            {
              id: "el_if",
              type: "conditional",
              condition: { variable: "move_out_date" },
              children: [{ id: "el_note", type: "text" }],
            },
          ],
        },
      }),
      200,
    );
    await editorEmail(harbor.owner, "move.each", "Each move", "Hello");
    await expectStatus(
      harbor.owner.put("/v1/templates/move.each/body-design", {
        design: {
          version: 1,
          elements: [
            {
              id: "el_each",
              type: "repeat",
              variable: "move_out_date.days",
              children: [{ id: "el_note", type: "text" }],
            },
          ],
        },
      }),
      200,
    );
    await expectStatus(
      harbor.owner.put("/v1/layout/slots/footer/en-US", { value: "Until {{ move_out_date }}" }),
      200,
    );
    expect(await refusedInUse(owner.delete(`${fields}/move_out_date`))).toEqual([
      { workspace: "Maple Court", email: "When you move", where: "email" },
      { workspace: "Harbor House", email: null, where: "email" },
      { workspace: "Harbor House", email: "Each move", where: "email" },
    ]);
  });

  test("the live Version counts: an email gone from the drafts is live until the next publish", async () => {
    const { maple, owner, fields } = await account();
    // Made in the editor with a field of its own by that key, which its text reads, and published.
    await editorEmail(
      maple.owner,
      "move.notice",
      "Move-out notice",
      "Leaving {{ move_out_date }}",
      { move_out_date: { type: "string", format: "date", title: "Move-out date" } },
      { move_out_date: "2027-01-31" },
    );
    await expectStatus(
      maple.owner.put("/v1/templates/move.notice/slots/subject/en-US", { value: "Moving out" }),
      200,
    );
    await expectStatus(maple.owner.post("/v1/publish"), 201);
    expect(await expectStatus(maple.owner.delete("/v1/templates/move.notice"), 200)).toEqual({
      template: "move.notice",
      live: true,
    });

    // Only the live Version has it now, by its key.
    expect(await refusedInUse(owner.post(fields, MOVE_OUT))).toEqual([
      { workspace: "Maple Court", email: "move.notice", where: "email" },
    ]);
    // Published again, it's gone.
    await expectStatus(maple.owner.post("/v1/publish"), 201);
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
  });

  test("a pending publish request is approved only as its drafts are, and they are uses", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await editorEmail(maple.owner, "move.notice", "Move-out notice", "Leaving {{ move_out_date }}");
    await expectStatus(
      maple.owner.put("/v1/templates/move.notice/slots/subject/en-US", { value: "Moving out" }),
      200,
    );
    const { requestId } = await expectStatus(maple.post("/v1/publish-requests", {}), 201);

    // The request's drafts read the field, so it stays.
    expect(await refusedInUse(owner.delete(`${fields}/move_out_date`))).toEqual([
      { workspace: "Maple Court", email: "Move-out notice", where: "email" },
    ]);
    // Drafts that stop reading it free it, and the request can't be approved as it was.
    await expectStatus(
      maple.owner.put("/v1/templates/move.notice/slots/el_note.text/en-US", {
        value: "<p>Leaving soon</p>",
      }),
      200,
    );
    await expectStatus(owner.delete(`${fields}/move_out_date`), 204);
    const approved = await expectStatus(
      maple.owner.post(`/v1/publish-requests/${requestId}/approve`),
      409,
    );
    expect(approved.error.code).toBe("drafts_changed");
  });

  test("a rollback that resets the drafts leaves an email's own fields as they are", async () => {
    const { maple, owner, fields } = await account();
    // Version 1 has an email with a field of its own by the key, which its text reads.
    await editorEmail(
      maple.owner,
      "move.notice",
      "Move-out notice",
      "Leaving {{ move_out_date }}",
      { move_out_date: { type: "string", format: "date", title: "Move-out date" } },
      { move_out_date: "2027-01-31" },
    );
    await expectStatus(
      maple.owner.put("/v1/templates/move.notice/slots/subject/en-US", { value: "Moving out" }),
      200,
    );
    await expectStatus(maple.owner.post("/v1/publish"), 201);
    // Its text stops reading the field, then the field goes from it: Versions 2 and 3.
    await expectStatus(
      maple.owner.put("/v1/templates/move.notice/slots/el_note.text/en-US", {
        value: "<p>Leaving soon</p>",
      }),
      200,
    );
    await expectStatus(maple.owner.post("/v1/publish"), 201);
    await editorEmail(maple.owner, "move.notice", "Move-out notice", "Leaving soon");
    await expectStatus(maple.owner.post("/v1/publish"), 201);
    await expectStatus(owner.post(fields, MOVE_OUT), 201);

    await expectStatus(maple.owner.post("/v1/versions/1/rollback", { resetDrafts: true }), 201);
    // The email's words are Version 1's again; its own fields aren't drafts a rollback resets.
    const email = await expectStatus(maple.owner.get("/v1/templates/move.notice"), 200);
    expect(email.schema.properties).toEqual({});
  });
});

describe("creating a key an email already declares", () => {
  test("an email made in the editor with a field of that key", async () => {
    const { harbor, owner, fields } = await account();
    await editorEmail(harbor.owner, "letter", "Move-out letter", "Hello", {
      move_out_date: { type: "string", title: "Move-out date" },
    });
    expect(await refusedInUse(owner.post(fields, MOVE_OUT))).toEqual([
      { workspace: "Harbor House", email: "Move-out letter", where: "email" },
    ]);
    expect(await expectStatus(owner.get(fields), 200)).toEqual({ fields: [] });
  });

  test("an email's own field of the same name and another key is no clash", async () => {
    const { harbor, owner, fields } = await account();
    await editorEmail(harbor.owner, "letter", "Move-out letter", "Hello {{ moveOutDate }}", {
      moveOutDate: { type: "string", format: "date", title: "Move-out date" },
    });
    expect(await expectStatus(owner.post(fields, MOVE_OUT), 201)).toEqual(MOVE_OUT);
  });

  test("an email pushed from code declares it as another type, then as the same", async () => {
    const { maple, owner, fields } = await account();
    const push = (property: Record<string, unknown>, sample: unknown) =>
      expectStatus(
        maple.put("/v1/templates/move.notice", {
          schema: { type: "object", properties: { move_out_date: property } },
          sample: { move_out_date: sample },
        }),
        200,
      );

    await push({ type: "number" }, 3);
    expect(await refusedInUse(owner.post(fields, MOVE_OUT))).toEqual([
      { workspace: "Maple Court", email: "move.notice", where: "email" },
    ]);
    await push({ type: "array", items: { type: "string" } }, ["2027-01-31"]);
    await refusedInUse(owner.post(fields, MOVE_OUT));

    await push({ type: "string", format: "date" }, "2027-01-31");
    expect(await expectStatus(owner.post(fields, MOVE_OUT), 201)).toEqual(MOVE_OUT);
  });
});

/** Someone invited to `place` alone, with `role`, signed in there. */
async function invited(place: Place, role: "manager" | "editor"): Promise<Person> {
  const email = testEmail(role);
  const { invitationId } = await expectStatus(
    place.owner.post("/v1/invitations", { email, role }),
    201,
  );
  const person = await api.signInWithMagicLink(email);
  await expectStatus(person.post(`/v1/invitations/${invitationId}/accept`), 200);
  return person.in(place.workspaceId);
}

describe("who writes them", () => {
  test("only Owners and Admins write", async () => {
    const { maple, harbor, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    const manager = await invited(harbor, "manager");
    const editor = await invited(harbor, "editor");

    expect(await expectStatus(manager.post(fields, { name: "Resident name" }), 403)).toMatchObject({
      error: { code: "forbidden" },
    });
    await expectStatus(manager.patch(`${fields}/move_out_date`, { name: "Out" }), 403);
    await expectStatus(manager.delete(`${fields}/move_out_date`), 403);
    for (const reader of [manager, editor]) {
      expect(await expectStatus(reader.get("/v1/account-fields"), 200)).toEqual({
        account: ACCOUNT,
        fields: [MOVE_OUT],
      });
    }
    // Naming no Workspace, the Account isn't theirs to see.
    await expectStatus(manager.in("").get(fields), 404);
    await expectStatus(manager.in("").post(fields, { name: "Resident name" }), 404);

    // The Account's developer key writes them, naming no Workspace.
    const created = (await expectStatus(
      owner.post(`/v1/accounts/${maple.accountId}/keys`, {
        kind: "developer",
        mode: "live",
        name: "platform",
      }),
      201,
    )) as CreatedApiKey;
    const platform = maple.withKey(created.key);
    expect(await expectStatus(platform.post(fields, { name: "Resident name" }), 201)).toMatchObject(
      { key: "residentName" },
    );
    await expectStatus(platform.patch(`${fields}/residentName`, { example: "Ana" }), 200);
    expect(await expectStatus(platform.get(fields), 200)).toMatchObject({
      fields: [MOVE_OUT, { key: "residentName", example: "Ana" }],
    });
    await expectStatus(platform.delete(`${fields}/residentName`), 204);

    // Another Account's Owner is told there's no such Account.
    const other = await api.createWorkspace("Elsewhere");
    await expectStatus(other.owner.in("").post(fields, { name: "Resident name" }), 404);
  });
});

describe("every email inherits them", () => {
  const READS = 'Move out by {{ move_out_date | format_date: "long" }}';

  /** `editorEmail` that is ready to publish: with its subject too. */
  const email: typeof editorEmail = async (caller, key, ...rest) => {
    await editorEmail(caller, key, ...rest);
    await expectStatus(
      caller.put(`/v1/templates/${key}/slots/subject/en-US`, { value: "Moving out" }),
      200,
    );
  };

  test("an email reads an Account field and publishes", async () => {
    const { maple, harbor, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    // No `variables` of its own: the field is the Account's, in Maple Court and Harbor House alike.
    await email(maple.owner, "move.reminder", "Move-out reminder", READS);
    await email(harbor.owner, "move.reminder", "Move-out reminder", READS);
    await expectStatus(maple.owner.post("/v1/publish"), 201);
    await expectStatus(harbor.owner.post("/v1/publish"), 201);

    const livery = createLivery({
      apiKey: await maple.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      const sent = await livery.render({
        template: "move.reminder",
        data: { move_out_date: "2027-03-01" },
      });
      expect(sent.text).toContain("March 1, 2027");
    } finally {
      livery.close();
    }
  });

  test("a stale sample value for the key gives way to the Account's example", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    // The sample holds the key but the email's schema doesn't declare it.
    await email(
      maple.owner,
      "move.reminder",
      "Move-out reminder",
      READS,
      {},
      {
        move_out_date: "abc",
      },
    );
    const preview = await expectStatus(
      maple.owner.post("/v1/preview", { template: "move.reminder" }),
      200,
    );
    expect(preview.text).toContain("January 31, 2027");
  });

  test("a stale sample value goes even when the Account's field has no example", async () => {
    const { maple } = await account();
    // A date field from before every date field needed an example: only the database has one.
    await withAccount(api.db, maple.accountId, (tx) =>
      tx.insert(accountFields).values({
        accountId: maple.accountId,
        key: "move_out_date",
        name: "Move-out date",
        type: "date",
        example: "",
        position: 0,
      }),
    );
    expect(await expectStatus(maple.owner.get("/v1/account-fields"), 200)).toMatchObject({
      fields: [{ key: "move_out_date", example: "" }],
    });
    await email(
      maple.owner,
      "move.reminder",
      "Move-out reminder",
      "{% if move_out_date %}Leaving {{ move_out_date }}{% else %}No date yet{% endif %}",
      {},
      { move_out_date: "abc" },
    );
    const preview = await expectStatus(
      maple.owner.post("/v1/preview", { template: "move.reminder" }),
      200,
    );
    expect(preview.text).toContain("No date yet");
  });

  test("a common email reading a field shows the Account's example in a target Workspace", async () => {
    const { maple, harbor, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    const base = `/v1/accounts/${maple.accountId}/common-templates`;
    const made = await expectStatus(
      owner.post(base, { name: "Move-out reminder", starter: "welcome" }),
      201,
    );
    await expectStatus(owner.put(`${base}/${made.id}/texts/el_title.text`, { value: READS }), 200);
    const preview = await expectStatus(
      owner.post(`${base}/${made.id}/preview`, { workspace: harbor.workspaceId }),
      200,
    );
    expect(preview.html).toContain("January 31, 2027");
  });

  test("an email's own declaration of the key stays", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await email(
      maple.owner,
      "move.reminder",
      "Move-out reminder",
      READS,
      { move_out_date: { type: "string", format: "date", title: "Own" } },
      { move_out_date: "2028-02-02" },
      "code",
    );
    const preview = await expectStatus(
      maple.owner.post("/v1/preview", { template: "move.reminder" }),
      200,
    );
    expect(preview.text).toContain("February 2, 2028");
    await expectStatus(maple.owner.post("/v1/publish"), 201);
  });

  test("preview and test send show the Account's example", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await email(maple.owner, "move.reminder", "Move-out reminder", READS);

    const preview = await expectStatus(
      maple.owner.post("/v1/preview", { template: "move.reminder" }),
      200,
    );
    expect(preview.text).toContain("January 31, 2027");

    await expectStatus(
      maple.owner.post("/v1/test-sends", { to: maple.owner.email, template: "move.reminder" }),
      201,
    );
    expect(api.testSends.at(-1)!.text).toContain("January 31, 2027");
  });

  test("a rename doesn't change any email", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await email(maple.owner, "move.reminder", "Move-out reminder", READS);
    await expectStatus(maple.owner.post("/v1/publish"), 201);

    await expectStatus(owner.patch(`${fields}/move_out_date`, { name: "Leaving on" }), 200);
    expect(await expectStatus(maple.owner.get("/v1/drafts/status"), 200)).toEqual({
      publishedVersion: 1,
      unpublishedChanges: false,
    });
  });
});

/** The refusal of an email write that takes an Account field's key. */
const refusal = (text: string) => ({ error: { code: "account_field", message: text } });

describe("an email's own fields and the Account's keys", () => {
  const OWN_DATE = { type: "string", format: "date", title: "Move-out date" };
  const TAKEN = `${ACCOUNT} already has a field called “Move-out date”: use that one`;

  test("an email made in the editor may not declare an Account field's key", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    const written = await expectStatus(
      maple.owner.put("/v1/templates/move.reminder", {
        schema: { type: "object", properties: { move_out_date: OWN_DATE } },
        sample: { move_out_date: "2027-01-31" },
        source: "editor",
      }),
      409,
    );
    expect(written).toEqual(refusal(TAKEN));
    await expectStatus(maple.owner.get("/v1/templates/move.reminder"), 404);
  });

  test("a code push may declare it as the Account's type, not as another", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    const push = (property: Record<string, unknown>, sample: unknown) =>
      maple.put("/v1/templates/move.notice", {
        schema: { type: "object", properties: { move_out_date: property } },
        sample: { move_out_date: sample },
      });

    await expectStatus(push({ type: "string", format: "date" }, "2027-01-31"), 200);
    const number = await expectStatus(push({ type: "number" }, 3), 409);
    expect(number.error.code).toBe("account_field");
    expect(number.error.message).toBe(
      `${ACCOUNT}'s field “Move-out date” (move_out_date) is a date, and this email declares move_out_date as a number: declare it as a date, or leave it out`,
    );
    const list = await expectStatus(push({ type: "array", items: { type: "string" } }, []), 409);
    expect(list.error.message).toContain("as a list or an object");
    expect(
      (await expectStatus(maple.get("/v1/templates/move.notice"), 200)).schema.properties
        .move_out_date,
    ).toEqual({ type: "string", format: "date" });
  });

  test("a common email's details may not declare it", async () => {
    const { owner, fields, maple } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    const base = `/v1/accounts/${maple.accountId}/common-templates`;
    const made = await expectStatus(
      owner.post(base, { name: "Booking confirmed", starter: "welcome" }),
      201,
    );
    const refused = await expectStatus(
      owner.put(`${base}/${made.id}/details`, {
        schema: { type: "object", properties: { move_out_date: OWN_DATE } },
        sample: { move_out_date: "2027-01-31" },
      }),
      409,
    );
    expect(refused).toEqual(refusal(TAKEN));
  });

  test("developers read the Account's fields beside an email's own, never inside them", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await editorEmail(maple.owner, "letter", "Letter", "Hi", { unit: { type: "string" } });

    const list = await expectStatus(maple.owner.get("/v1/templates"), 200);
    expect(list.accountFields).toEqual([MOVE_OUT]);
    expect(list.templates[0].schema.properties).toEqual({ unit: { type: "string" } });
    const one = await expectStatus(maple.owner.get("/v1/templates/letter"), 200);
    expect(one.accountFields).toEqual([MOVE_OUT]);
    expect(one.schema.properties).toEqual({ unit: { type: "string" } });
  });
});

describe("Starters and Account fields", () => {
  const FIRST_NAME = { name: "First name", type: "text", example: "Ada" };

  test("a new email from a built-in Starter works when the Account has its field", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, FIRST_NAME), 201);
    const made = await expectStatus(
      maple.owner.put("/v1/templates/welcome.note", {
        schema: { type: "object", properties: {} },
        sample: {},
        source: "editor",
        starter: "welcome",
      }),
      200,
    );
    expect(made.schema.properties ?? {}).not.toHaveProperty("firstName");
  });

  test("a common email from a Starter doesn't declare the Account's field", async () => {
    const { owner, fields, maple } = await account();
    await expectStatus(owner.post(fields, FIRST_NAME), 201);
    const base = `/v1/accounts/${maple.accountId}/common-templates`;
    const made = await expectStatus(
      owner.post(base, { name: "Booking confirmed", starter: "welcome" }),
      201,
    );
    expect(made.draft.schema.properties ?? {}).not.toHaveProperty("firstName");
  });

  test("a Starter saved from an email pushed from code loses the Account's key, required or not", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    // Pushed from code with the Account's key as its own, of the Account field's type, required.
    await expectStatus(
      maple.put("/v1/templates/move.notice", {
        schema: {
          type: "object",
          properties: {
            move_out_date: { type: "string", format: "date" },
            unit: { type: "string" },
          },
          required: ["move_out_date", "unit"],
        },
        sample: { move_out_date: "2027-01-31", unit: "4B" },
      }),
      200,
    );
    await expectStatus(
      maple.put("/v1/templates/move.notice/body-design", {
        design: { version: 1, elements: [{ id: "el_note", type: "text" }] },
      }),
      200,
    );
    const starter = await expectStatus(
      maple.owner.post("/v1/starters", { name: "Move notice", template: "move.notice" }),
      201,
    );

    const made = await expectStatus(
      maple.owner.put("/v1/templates/move.copy", {
        schema: { type: "object", properties: {} },
        sample: {},
        source: "editor",
        starter: starter.id,
      }),
      200,
    );
    expect({ schema: made.schema, sample: made.sample }).toEqual({
      schema: { type: "object", properties: { unit: { type: "string" } }, required: ["unit"] },
      sample: { unit: "4B" },
    });
  });
});

describe("an email that had a field of its own by the key before the Account did", () => {
  test("keeps it as it is: a write that leaves it unchanged is accepted, one that changes it refused", async () => {
    const { maple } = await account();
    const own = { type: "string", format: "date", title: "Move-out date" };
    await editorEmail(
      maple.owner,
      "move.notice",
      "Move-out notice",
      "Leaving {{ move_out_date }}",
      { move_out_date: own },
      { move_out_date: "2027-01-31" },
    );
    // The Account's field came after it, as only an Account from before the rule can have: the
    // database is the only way to make it so now.
    await withAccount(api.db, maple.accountId, (tx) =>
      tx.insert(accountFields).values({ accountId: maple.accountId, ...MOVE_OUT, position: 0 }),
    );
    const write = (property: Record<string, unknown>) =>
      maple.owner.put("/v1/templates/move.notice", {
        schema: {
          type: "object",
          properties: { move_out_date: property, unit: { type: "string" } },
        },
        sample: { move_out_date: "2027-01-31", unit: "4B" },
        source: "editor",
      });

    // Unchanged, whatever the order of its keys: the email's other fields may change beside it.
    await expectStatus(write({ title: "Move-out date", format: "date", type: "string" }), 200);
    expect(await expectStatus(write({ ...own, title: "Leaving on" }), 409)).toEqual(
      refusal(`${ACCOUNT} already has a field called “Move-out date”: use that one`),
    );
  });
});

describe("a code push against an Account field's type", () => {
  test("plain text for a date field, and a date for a text field, are refused", async () => {
    const { maple, owner, fields } = await account();
    await expectStatus(owner.post(fields, MOVE_OUT), 201);
    await expectStatus(owner.post(fields, { name: "Unit", type: "text", example: "4B" }), 201);
    const push = (key: string, property: Record<string, unknown>) =>
      maple.put("/v1/templates/move.notice", {
        schema: { type: "object", properties: { [key]: property } },
        sample: {},
      });
    expect(
      (await expectStatus(push("move_out_date", { type: "string" }), 409)).error.message,
    ).toContain("declares move_out_date as a text");
    expect(
      (await expectStatus(push("unit", { type: "string", format: "date" }), 409)).error.message,
    ).toContain("declares unit as a date");
    expect((await expectStatus(push("unit", { type: "boolean" }), 409)).error.message).toContain(
      "as another type",
    );
  });
});
