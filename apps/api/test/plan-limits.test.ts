import { createMcpServer } from "@liverymail/cli";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { runPlanScript } from "../src/plans.ts";
import {
  BASE_URL,
  createTestApi,
  testEmail,
  type Caller,
  type Person,
  type TestApi,
} from "./harness.ts";
import { withData, type McpToolResult } from "./oauth-flow.ts";
import { json, setPlan } from "./sending-fixtures.ts";

/**
 * A plan's emails and editors (docs/adr/0116, 0124): Free has at most 10 emails in each
 * Workspace and no limit on editors. A Workspace's own emails count in that Workspace, common
 * emails among themselves, never a Workspace's copy of a common email. Editors are the Account's Owners and Admins and every
 * Workspace's Managers and Editors, with the invitations waiting to make someone one; Viewers
 * don't count. Only making one more is refused: what's there already is never blocked.
 */

let api: TestApi;
beforeAll(async () => {
  // As in production: signing up puts the Account on Free.
  api = await createTestApi({ accountPlan: "free" });
});
afterAll(() => api.close());

/** Someone who just signed up: their Account, on Free, and its one Workspace. */
async function signedUp(): Promise<{ owner: Person; here: Person; accountId: string }> {
  const owner = await api.signUp(testEmail("owner"));
  const { accounts } = (await json(owner.get("/v1/accounts"))).body;
  const { workspaces } = (await json(owner.get("/v1/workspaces"))).body;
  return {
    owner,
    here: owner.in(workspaces[0].workspaceId as string),
    accountId: accounts[0].accountId as string,
  };
}

/** New email in the editor: blank, as `name`'s key. */
function newEmail(caller: Caller, key: string) {
  return caller.put(`/v1/templates/${key}`, {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    name: key,
    starter: "blank",
  });
}

async function newEmails(caller: Caller, keys: string[]) {
  const statuses: number[] = [];
  for (const key of keys) statuses.push((await newEmail(caller, key)).status);
  return statuses;
}

const five = ["one", "two", "three", "four", "five"];
const ten = [...five, "six", "seven", "eight", "nine", "ten"];
const MORE = "Need more? Write to support@liverymail.com, or self-host Livery with no limits.";

/** Defines a plan of 5 Workspaces with these limits, as the operator's plan script would. */
async function onPlan(accountId: string, name: string, limits: string[]) {
  await runPlanScript(api.db, [
    "define",
    name,
    "--monthly",
    "3000",
    "--daily",
    "100",
    "--workspaces",
    "5",
    ...limits,
  ]);
  await setPlan(api.db, name, [accountId]);
}

describe("a plan's emails", () => {
  test("Free has 10 in each Workspace: the 11th is refused, an existing one still changes, deleting one makes room, and another Workspace has 10 of its own", async () => {
    const { here, owner, accountId } = await signedUp();
    expect(await newEmails(here, ten)).toEqual(ten.map(() => 200));

    const refused = await json(newEmail(here, "eleven"));
    expect(refused).toMatchObject({
      status: 409,
      body: { error: { code: "template_limit_reached" } },
    });
    expect(refused.body.error.message).toBe(
      `This plan includes up to 10 emails in each workspace, and this one has 10. ${MORE}`,
    );
    // A push of a new one, as `livery push` does, is refused the same way.
    const pushed = await json(
      here.put("/v1/templates/eleven", {
        schema: { type: "object", properties: { firstName: { type: "string" } } },
        sample: { firstName: "Ada" },
      }),
    );
    expect(pushed).toMatchObject({
      status: 409,
      body: { error: { code: "template_limit_reached" } },
    });

    // Changing one that's there isn't making one.
    expect(
      (
        await here.put("/v1/templates/one", {
          schema: { type: "object", properties: { firstName: { type: "string" } } },
          sample: { firstName: "Ada" },
          source: "editor",
        })
      ).status,
    ).toBe(200);

    expect((await here.delete("/v1/templates/ten")).status).toBe(200);
    expect((await newEmail(here, "eleven")).status).toBe(200);

    // A second Workspace counts its own.
    const second = await json(owner.post("/v1/workspaces", { name: "Second" }));
    expect(second.status).toBe(201);
    const there = owner.in(second.body.workspaceId as string);
    expect(await newEmails(there, ten)).toEqual(ten.map(() => 200));
    expect((await json(newEmail(there, "eleven"))).body.error.code).toBe("template_limit_reached");

    expect((await json(owner.get(`/v1/accounts/${accountId}/plan`))).body).toMatchObject({
      plan: { name: "free", workspaces: 5, templates: 10, editors: null },
      workspaces: 2,
      templates: 20,
      editors: 1,
    });
  });

  test("common emails count among themselves, a Workspace's copy not at all, and its publish is never refused", async () => {
    const { here, owner, accountId } = await signedUp();
    await onPlan(accountId, "two-each", ["--templates", "2"]);
    const base = `/v1/accounts/${accountId}/common-templates`;
    expect(await newEmails(here, ["one", "two"])).toEqual([200, 200]);
    // The Workspace's 2 don't stop a common one.
    const common = await json(owner.post(base, { name: "Booking confirmed", starter: "welcome" }));
    expect(common.status).toBe(201);
    expect((await owner.post(base, { name: "Booking moved", starter: "welcome" })).status).toBe(
      201,
    );
    const another = await json(owner.post(base, { name: "Booking cancelled", starter: "welcome" }));
    expect(another).toMatchObject({
      status: 409,
      body: { error: { code: "template_limit_reached" } },
    });
    expect(another.body.error.message).toBe(
      `This plan includes up to 2 common emails, and this account has 2. ${MORE}`,
    );

    // Its publish puts a copy in the full Workspace, which takes no place of its own.
    expect((await owner.post(`${base}/${common.body.id as string}/publish`)).status).toBe(201);
    await api.jobsDone();
    const { templates } = (await json(here.get("/v1/templates"))).body;
    expect(templates.map((t: { key: string }) => t.key)).toContain(common.body.key);
    expect(templates).toHaveLength(3);
    expect((await json(newEmail(here, "three"))).body.error.code).toBe("template_limit_reached");

    // Deleting one of the Workspace's own makes room for one more there.
    expect((await here.delete("/v1/templates/two")).status).toBe(200);
    expect((await newEmail(here, "three")).status).toBe(200);
  });

  test("an Account over its plan's emails still edits and publishes them, and makes no more", async () => {
    // On a bigger plan first: 6 emails, published.
    const { here, owner, accountId } = await signedUp();
    await runPlanScript(api.db, [
      "define",
      "roomy",
      "--monthly",
      "3000",
      "--daily",
      "100",
      "--workspaces",
      "1",
    ]);
    await setPlan(api.db, "roomy", [accountId]);
    const keys = [...five, "six"];
    for (const key of keys) {
      const pushed = await here.put(`/v1/templates/${key}`, {
        schema: { type: "object", properties: { firstName: { type: "string" } } },
        sample: { firstName: "Ada" },
      });
      expect(pushed.status).toBe(200);
      const texts = await Promise.all([
        here.put(`/v1/templates/${key}/slots/subject/en-US`, { value: `About ${key}` }),
        here.put(`/v1/templates/${key}/slots/body/en-US`, { value: "<p>Hi {{ firstName }}</p>" }),
      ]);
      expect(texts.map((r) => r.status)).toEqual([200, 200]);
    }
    expect((await here.put("/v1/theme/senderName", { value: "Acme" })).status).toBe(200);
    expect((await here.post("/v1/publish")).status).toBe(201);

    // Moved to a plan of 5, with 6.
    await onPlan(accountId, "tight", ["--templates", "5"]);
    expect(
      (await here.put("/v1/templates/six/slots/subject/en-US", { value: "Still six" })).status,
    ).toBe(200);
    expect((await here.post("/v1/publish")).status).toBe(201);
    const refused = await json(newEmail(here, "seven"));
    expect(refused).toMatchObject({
      status: 409,
      body: { error: { code: "template_limit_reached" } },
    });
    expect(refused.body.error.message).toContain("this one has 6");
    expect((await json(owner.get(`/v1/accounts/${accountId}/plan`))).body.templates).toBe(6);
  });

  test("a plan with no number of emails or editors defined has no limit on either", async () => {
    const { here, owner, accountId } = await signedUp();
    expect(
      await runPlanScript(api.db, [
        "define",
        "open",
        "--monthly",
        "3000",
        "--daily",
        "100",
        "--workspaces",
        "1",
      ]),
    ).toEqual({
      defined: {
        name: "open",
        monthlyAllowance: 3000,
        dailyCap: 100,
        workspaces: 1,
        templates: null,
        editors: null,
      },
    });
    await setPlan(api.db, "open", [accountId]);
    expect(await newEmails(here, [...five, "six", "seven"])).toEqual(
      Array.from({ length: 7 }, () => 200),
    );
    for (const role of ["editor", "manager"]) {
      expect((await here.post("/v1/invitations", { email: testEmail(role), role })).status).toBe(
        201,
      );
    }
    expect((await json(owner.get(`/v1/accounts/${accountId}/plan`))).body).toMatchObject({
      plan: { templates: null, editors: null },
      templates: 7,
      editors: 3,
    });
  });

  test("an agent's create_email over MCP gets the same refusal", async () => {
    const { here } = await signedUp();
    expect(await newEmails(here, ten)).toEqual(ten.map(() => 200));
    const { key } = (await json(here.post("/v1/keys", { kind: "developer", name: "agent" }))).body;

    const handler = createMcpHandler(() =>
      createMcpServer({ baseUrl: BASE_URL, apiKey: key as string, fetch: api.fetch }),
    );
    const transport = new StreamableHTTPClientTransport(new URL("http://mcp.test/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    });
    const session = new Client(
      { name: "livery-test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await session.connect(transport);
    try {
      const result = withData(
        (await session.callTool({
          name: "create_email",
          arguments: { name: "Spring sale" },
        })) as McpToolResult,
      );
      expect(result.isError).toBe(true);
      expect(result.data).toEqual({
        error: {
          code: "template_limit_reached",
          message: `This plan includes up to 10 emails in each workspace, and this one has 10. ${MORE}`,
        },
      });
    } finally {
      await session.close();
      await handler.close();
    }
  });
});

describe("a plan's editors", () => {
  const EDITOR_LIMIT = `This account's plan includes 1 editor, and it has 1. Owners, admins, managers and editors count, and invitations to be one; viewers don't. ${MORE}`;

  test("a plan of 1, its Owner: inviting an editor, a manager or an admin is refused, a viewer isn't", async () => {
    const { here, accountId } = await signedUp();
    await onPlan(accountId, "solo", ["--editors", "1"]);
    for (const invite of [
      { email: testEmail("editor"), role: "editor" },
      { email: testEmail("manager"), role: "manager" },
      { email: testEmail("admin"), role: "manager", accountRole: "admin" },
    ]) {
      const refused = await json(here.post("/v1/invitations", invite));
      expect(refused).toMatchObject({
        status: 409,
        body: { error: { code: "editor_limit_reached", message: EDITOR_LIMIT } },
      });
    }
    expect((await json(here.get("/v1/invitations"))).body.invitations).toEqual([]);

    const viewer = testEmail("viewer");
    const invited = await json(here.post("/v1/invitations", { email: viewer, role: "viewer" }));
    expect(invited.status).toBe(201);

    // Once they've joined, making them an editor, a manager or an admin is refused too.
    const joined = await api.signInWithMagicLink(viewer);
    const accepted = await json(
      joined.post(`/v1/invitations/${invited.body.invitationId as string}/accept`),
    );
    expect(accepted.status).toBe(200);
    const memberId = accepted.body.memberId as string;
    for (const role of ["editor", "manager"]) {
      expect(await json(here.patch(`/v1/members/${memberId}`, { role }))).toMatchObject({
        status: 409,
        body: { error: { code: "editor_limit_reached" } },
      });
    }
    const people = (await json(here.get(`/v1/accounts/${accountId}/people`))).body.people as {
      userId: string;
      email: string;
    }[];
    const them = people.find((p) => p.email === viewer)!;
    expect(
      await json(
        here.patch(`/v1/accounts/${accountId}/people/${them.userId}`, { accountRole: "admin" }),
      ),
    ).toMatchObject({ status: 409, body: { error: { code: "editor_limit_reached" } } });
    expect((await json(here.get("/v1/members"))).body.members).toContainEqual(
      expect.objectContaining({ memberId, role: "viewer" }),
    );
  });

  test("an invitation waiting takes a place until it's cancelled, and one already counted can be sent again", async () => {
    const { here, owner, accountId } = await signedUp();
    await runPlanScript(api.db, [
      "define",
      "pair",
      "--monthly",
      "3000",
      "--daily",
      "100",
      "--workspaces",
      "1",
      "--templates",
      "5",
      "--editors",
      "2",
    ]);
    await setPlan(api.db, "pair", [accountId]);
    const ada = await json(
      here.post("/v1/invitations", { email: testEmail("ada"), role: "editor" }),
    );
    expect(ada.status).toBe(201);
    expect((await json(owner.get(`/v1/accounts/${accountId}/plan`))).body.editors).toBe(2);
    const grace = await json(
      here.post("/v1/invitations", { email: testEmail("grace"), role: "editor" }),
    );
    expect(grace).toMatchObject({
      status: 409,
      body: { error: { code: "editor_limit_reached" } },
    });
    expect(grace.body.error.message).toContain("includes 2 editors, and it has 2");

    // Sending Ada's again doesn't make another editor.
    const again = await here.post(`/v1/invitations/${ada.body.invitationId as string}/resend`);
    expect(again.status).toBe(201);
    const { invitationId } = (await again.json()) as { invitationId: string };

    expect((await here.delete(`/v1/invitations/${invitationId}`)).status).toBe(204);
    expect(
      (await here.post("/v1/invitations", { email: testEmail("grace"), role: "editor" })).status,
    ).toBe(201);
  });

  test("an Account already over its plan's editors keeps them, and they keep editing", async () => {
    const { here, accountId } = await signedUp();
    await runPlanScript(api.db, [
      "define",
      "crowd",
      "--monthly",
      "3000",
      "--daily",
      "100",
      "--workspaces",
      "1",
    ]);
    await setPlan(api.db, "crowd", [accountId]);
    const email = testEmail("editor");
    const invited = await json(here.post("/v1/invitations", { email, role: "editor" }));
    const joined = await api.signInWithMagicLink(email);
    const accepted = await json(
      joined.post(`/v1/invitations/${invited.body.invitationId as string}/accept`),
    );
    expect(accepted.status).toBe(200);

    await onPlan(accountId, "solo", ["--editors", "1"]);
    const editor = joined.in(accepted.body.workspaceId as string);
    expect((await newEmail(editor, "welcome")).status).toBe(200);
    // Their role can change between the ones that edit, since they're counted already.
    expect(
      (await here.patch(`/v1/members/${accepted.body.memberId as string}`, { role: "manager" }))
        .status,
    ).toBe(200);
    expect(
      (await here.post("/v1/invitations", { email: testEmail("third"), role: "editor" })).status,
    ).toBe(409);
  });
});
