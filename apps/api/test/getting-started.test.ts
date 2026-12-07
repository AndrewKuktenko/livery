/**
 * Getting started on Emails is each person's own (spec #50, #83): dismissed, it stays gone on
 * every device; "Create your first email" ticks for what they did, not for emails made before
 * they joined.
 */
import { afterAll, beforeAll, expect, test } from "vitest";
import { createTestApi, type TestApi } from "./harness.ts";

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const template = "welcome";
const sample = { firstName: "Ada" };
const schema = { type: "object", properties: { firstName: { type: "string" } } };

test("a dismissed checklist stays dismissed for that person only", async () => {
  const workspace = await api.createWorkspace("Corner Bakery");
  const manager = await workspace.addMember("manager");
  expect(await (await workspace.owner.get("/v1/getting-started")).json()).toEqual({
    dismissed: false,
    editedAnEmail: false,
  });

  const dismissed = await workspace.owner.put("/v1/getting-started/dismissed", {});
  expect(dismissed.status).toBe(200);
  expect(await dismissed.json()).toMatchObject({ dismissed: true });
  // Read again, as another device would.
  expect(await (await workspace.owner.get("/v1/getting-started")).json()).toMatchObject({
    dismissed: true,
  });
  expect(await (await manager.get("/v1/getting-started")).json()).toMatchObject({
    dismissed: false,
  });
  // Dismissing changes nothing in the Workspace: it isn't in the audit log.
  const audit = (await (await workspace.owner.get("/v1/audit")).json()) as {
    events: { path: string }[];
  };
  expect(audit.events.map((event) => event.path)).not.toContain("/v1/getting-started/dismissed");
});

test("an email someone made before you joined isn't one you made", async () => {
  const workspace = await api.createWorkspace("Riverside Towers");
  const made = await workspace.owner.put(`/v1/templates/${template}`, {
    schema,
    sample,
    source: "editor",
    name: "Welcome",
  });
  expect(made.status).toBeLessThan(300);
  expect(await (await workspace.owner.get("/v1/getting-started")).json()).toMatchObject({
    editedAnEmail: true,
  });

  const joined = await workspace.addMember("manager");
  expect(await (await joined.get("/v1/getting-started")).json()).toMatchObject({
    editedAnEmail: false,
  });
  const edited = await joined.put(`/v1/templates/${template}/slots/subject/en-US`, {
    value: "Welcome to Riverside",
  });
  expect(edited.status).toBe(200);
  expect(await (await joined.get("/v1/getting-started")).json()).toMatchObject({
    editedAnEmail: true,
  });
});

test("keys have no checklist", async () => {
  const workspace = await api.createWorkspace("Keys only");
  const response = await api.fetch(
    new Request("http://livery.test/v1/getting-started", {
      headers: { authorization: `Bearer ${workspace.apiKey}` },
    }),
  );
  expect(response.status).toBe(403);
});
