import { randomUUID } from "node:crypto";
import { API_ROUTES } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  BASE_URL,
  createTestApi,
  testEmail,
  type Person,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";

/**
 * Every role against every route in `API_ROUTES` (docs/adr/0048): Viewers read and send
 * themselves tests, Editors draft and send, Managers manage the Workspace, and an Account's
 * Admins and Owners act as Managers everywhere in it and manage the Account. Someone with no role
 * in the Workspace or its Account reaches only their own things. `ACCESS` lists what each route
 * needs; a route the API serves that `ACCESS` doesn't list fails, so every new route is classified.
 */

const ROLE_ORDER = ["viewer", "editor", "manager", "admin", "owner"] as const;
type Role = (typeof ROLE_ORDER)[number];
const EVERYONE = [...ROLE_ORDER, "outsider"] as const;
type Who = (typeof EVERYONE)[number];

/**
 * What a route needs. A Role is the least one that may call it (an outsider never may);
 * `signed-in` is anyone signed in, outsiders included; `credential` routes take the token in the
 * request (an invitation link's), so no Role is checked; `public` routes answer anyone, signed
 * in or not; and `send-key` routes refuse every person, whatever their Role.
 */
type Needs = Role | "signed-in" | "credential" | "public" | "send-key";

interface Fixtures {
  ws: WorkspaceSession;
  /** The Account Owner's user ID. */
  ownerUserId: string;
}

type Call = (person: Person, fixtures: Fixtures) => Promise<Response>;

interface Access {
  needs: Needs;
  /** Which call this is, when a route has more than one. */
  label?: string;
  /** Calls the route; by default its path with stand-in parameters and an empty JSON body. */
  call?: Call;
}

/** A live email, which only a Manager deletes. */
const LIVE_EMAIL = "booking.confirmed";

const ACCESS: Record<string, Access | Access[]> = {
  // The person's own Accounts, Workspaces, assistants and notifications.
  "GET /v1/accounts": { needs: "signed-in" },
  "GET /v1/workspaces": { needs: "signed-in" },
  "GET /v1/assistant-consent": { needs: "signed-in" },
  "POST /v1/assistant-consent": { needs: "signed-in" },
  "GET /v1/connected-assistants": { needs: "signed-in" },
  "DELETE /v1/connected-assistants/{grantId}": { needs: "signed-in" },
  "GET /v1/notification-settings": { needs: "signed-in" },
  "PATCH /v1/notification-settings": { needs: "signed-in" },
  "POST /v1/email-confirmation": { needs: "signed-in" },
  "GET /v1/invitations/{invitationId}": { needs: "signed-in" },
  "POST /v1/invitations/{invitationId}/accept": { needs: "signed-in" },
  "POST /v1/invitations/{invitationId}/open": { needs: "credential" },
  "POST /v1/invitations/{invitationId}/join": { needs: "credential" },
  // The sign-in page asks which sign-in providers are on, signed out (docs/adr/0115).
  "GET /v1/sign-in-options": { needs: "public" },

  // Reading a Workspace.
  "GET /v1/me": { needs: "viewer" },
  "GET /v1/members": { needs: "viewer" },
  "GET /v1/templates": { needs: "viewer" },
  "GET /v1/templates/{key}": { needs: "viewer" },
  "GET /v1/templates/{key}/slots": { needs: "viewer" },
  "GET /v1/templates/{key}/body-design": { needs: "viewer" },
  "GET /v1/templates/{key}/common/preview": { needs: "viewer" },
  "GET /v1/theme": { needs: "viewer" },
  "GET /v1/layout": { needs: "viewer" },
  "GET /v1/layout/slots": { needs: "viewer" },
  "GET /v1/images": { needs: "viewer" },
  "GET /v1/details": { needs: "viewer" },
  "GET /v1/sections": { needs: "viewer" },
  "GET /v1/sections/{id}": { needs: "viewer" },
  "GET /v1/starters": { needs: "viewer" },
  "GET /v1/starters/{id}/preview": { needs: "viewer" },
  "GET /v1/drafts": { needs: "viewer" },
  "GET /v1/drafts/status": { needs: "viewer" },
  "GET /v1/versions": { needs: "viewer" },
  "GET /v1/versions/{number}": { needs: "viewer" },
  "GET /v1/publish-requests": { needs: "viewer" },
  "GET /v1/settings": { needs: "viewer" },
  "GET /v1/keys": { needs: "viewer" },
  "GET /v1/alerts": { needs: "viewer" },
  "GET /v1/bundle": { needs: "viewer" },
  "GET /v1/bundle/files/{sha256}": { needs: "viewer" },
  "GET /v1/sent": { needs: "viewer" },
  "GET /v1/sent/{sentId}": { needs: "viewer" },
  "GET /v1/sending/from": { needs: "viewer" },
  "GET /v1/getting-started": { needs: "viewer" },
  // Writes that only read, and a Viewer's own test sends.
  "POST /v1/preview": { needs: "viewer" },
  "POST /v1/checks": { needs: "viewer" },
  "POST /v1/publish-requests/{requestId}/preview": { needs: "viewer" },
  "GET /v1/test-addresses": { needs: "viewer" },
  "POST /v1/test-addresses": {
    needs: "viewer",
    call: (p) => p.post("/v1/test-addresses", { email: testEmail("inbox") }),
  },
  "DELETE /v1/test-addresses/{addressId}": { needs: "viewer" },
  "POST /v1/test-sends": {
    needs: "viewer",
    call: (p) => p.post("/v1/test-sends", { to: testEmail("inbox"), template: "none" }),
  },

  // Drafting, and sending a published email from the editor.
  "PUT /v1/templates/{key}": {
    needs: "editor",
    call: (p) => p.put("/v1/templates/welcome", { schema: {}, sample: {} }),
  },
  "PUT /v1/templates/{key}/name": { needs: "editor" },
  // Getting started is shown to those who edit: a Viewer has none to dismiss.
  "PUT /v1/getting-started/dismissed": { needs: "editor" },
  "PUT /v1/templates/{key}/slots/{slot}/{locale}": { needs: "editor" },
  "DELETE /v1/templates/{key}/slots/{slot}/{locale}": { needs: "editor" },
  "PUT /v1/templates/{key}/body-design": { needs: "editor" },
  "DELETE /v1/templates/{key}/body-design": { needs: "editor" },
  "DELETE /v1/templates/{key}": [
    { needs: "editor", label: "a draft", call: (p) => p.delete("/v1/templates/never.published") },
    {
      needs: "manager",
      label: "a live email",
      call: (p) => p.delete(`/v1/templates/${LIVE_EMAIL}`),
    },
  ],
  "POST /v1/templates/{key}/common/keep": { needs: "editor" },
  "POST /v1/templates/{key}/send": { needs: "editor" },
  "PUT /v1/theme/{field}": {
    needs: "editor",
    call: (p) => p.put("/v1/theme/primaryColor", { value: "#0a7d5c" }),
  },
  "DELETE /v1/theme/{field}": { needs: "editor" },
  "PUT /v1/layout": { needs: "editor" },
  "PUT /v1/layout/slots/{slot}/{locale}": { needs: "editor" },
  "DELETE /v1/layout/slots/{slot}/{locale}": { needs: "editor" },
  "POST /v1/images": { needs: "editor" },
  "POST /v1/sections": { needs: "editor" },
  "PUT /v1/sections/{id}": { needs: "editor" },
  "DELETE /v1/sections/{id}": { needs: "editor" },
  "POST /v1/starters": [
    { needs: "editor", label: "for this Workspace" },
    {
      needs: "admin",
      label: "for all Workspaces",
      call: (p) =>
        p.post("/v1/starters", { name: "Ours", template: LIVE_EMAIL, forAllWorkspaces: true }),
    },
  ],
  "DELETE /v1/starters/{id}": { needs: "editor" },
  "POST /v1/publish-requests": { needs: "editor" },
  "POST /v1/alerts": { needs: "editor" },
  // An Editor manages their own developer keys: a key that isn't theirs is not found.
  "DELETE /v1/keys/{keyId}": { needs: "editor" },
  "POST /v1/keys/{keyId}/rotate": { needs: "editor" },

  // Managing the Workspace.
  "POST /v1/publish": { needs: "manager" },
  "POST /v1/versions/{number}/rollback": { needs: "manager" },
  "POST /v1/templates/{key}/discard": { needs: "manager" },
  "PUT /v1/templates/{key}/critical": { needs: "manager" },
  "POST /v1/templates/{key}/common/use": { needs: "manager" },
  "POST /v1/publish-requests/{requestId}/approve": { needs: "manager" },
  "POST /v1/publish-requests/{requestId}/reject": { needs: "manager" },
  "PATCH /v1/settings": {
    needs: "manager",
    call: (p) => p.patch("/v1/settings", { agentsMayPublish: false }),
  },
  "PATCH /v1/details": { needs: "manager" },
  "PATCH /v1/workspace": { needs: "manager" },
  "POST /v1/keys": {
    needs: "manager",
    call: (p) => p.post("/v1/keys", { kind: "send", name: "prod" }),
  },
  "GET /v1/audit": { needs: "manager" },
  "POST /v1/invitations": {
    needs: "manager",
    call: (p) => p.post("/v1/invitations", { email: testEmail("invitee"), role: "viewer" }),
  },
  "GET /v1/invitations": { needs: "manager" },
  "DELETE /v1/invitations/{invitationId}": { needs: "manager" },
  "POST /v1/invitations/{invitationId}/resend": { needs: "manager" },
  "PATCH /v1/members/{memberId}": { needs: "manager" },
  "DELETE /v1/members/{memberId}": { needs: "manager" },
  "GET /v1/sending": { needs: "manager" },
  "PATCH /v1/sending": { needs: "manager" },
  "PUT /v1/sending/connection": { needs: "manager" },
  "DELETE /v1/sending/connection": { needs: "manager" },
  "POST /v1/sending/connection/test": { needs: "manager" },
  "GET /v1/sending/domain": { needs: "manager" },
  "PUT /v1/sending/domain": { needs: "manager" },
  "POST /v1/sending/domain/check": { needs: "manager" },
  "DELETE /v1/sending/domain": { needs: "manager" },

  // Managing the Account.
  "POST /v1/workspaces": {
    needs: "admin",
    call: (p, { ws }) => p.post("/v1/workspaces", { name: "Another", accountId: ws.accountId }),
  },
  "GET /v1/accounts/{accountId}/workspaces": { needs: "admin" },
  "GET /v1/accounts/{accountId}/people": { needs: "admin" },
  "GET /v1/accounts/{accountId}/invitations": { needs: "admin" },
  "GET /v1/accounts/{accountId}/audit": { needs: "admin" },
  "PATCH /v1/accounts/{accountId}/people/{userId}": [
    {
      needs: "admin",
      label: "an Admin",
      call: (p, { ws }) =>
        p.patch(`/v1/accounts/${ws.accountId}/people/${randomUUID()}`, { accountRole: "admin" }),
    },
    {
      // The Account's last Owner, so an Owner gets past the role (409) and nothing changes.
      needs: "owner",
      label: "an Owner",
      call: (p, { ws, ownerUserId }) =>
        p.patch(`/v1/accounts/${ws.accountId}/people/${ownerUserId}`, { accountRole: "admin" }),
    },
  ],
  "DELETE /v1/accounts/{accountId}/people/{userId}": [
    {
      needs: "admin",
      label: "an Admin",
      call: (p, { ws }) => p.delete(`/v1/accounts/${ws.accountId}/people/${randomUUID()}`),
    },
    {
      // An Owner, whom only an Owner removes; the caller themselves here, so nothing changes (409).
      needs: "owner",
      label: "an Owner",
      call: (p, { ws, ownerUserId }) =>
        p.delete(`/v1/accounts/${ws.accountId}/people/${ownerUserId}`),
    },
  ],
  "GET /v1/accounts/{accountId}/theme": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/theme/{field}": { needs: "admin" },
  "DELETE /v1/accounts/{accountId}/theme/{field}": { needs: "admin" },
  "GET /v1/accounts/{accountId}/images": { needs: "admin" },
  "POST /v1/accounts/{accountId}/images": { needs: "admin" },
  "GET /v1/accounts/{accountId}/keys": { needs: "admin" },
  "POST /v1/accounts/{accountId}/keys": {
    needs: "admin",
    call: (p, { ws }) => p.post(`/v1/accounts/${ws.accountId}/keys`, { kind: "send", name: "all" }),
  },
  "DELETE /v1/accounts/{accountId}/keys/{keyId}": { needs: "admin" },
  "POST /v1/accounts/{accountId}/keys/{keyId}/rotate": { needs: "admin" },
  "GET /v1/accounts/{accountId}/sending": { needs: "admin" },
  "PATCH /v1/accounts/{accountId}/sending": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/sending/connection": { needs: "admin" },
  "DELETE /v1/accounts/{accountId}/sending/connection": { needs: "admin" },
  "POST /v1/accounts/{accountId}/sending/connection/test": { needs: "admin" },
  "GET /v1/accounts/{accountId}/detail-fields": { needs: "admin" },
  "POST /v1/accounts/{accountId}/detail-fields": {
    needs: "admin",
    call: (p, { ws }) =>
      p.post(`/v1/accounts/${ws.accountId}/detail-fields`, { label: "Office hours" }),
  },
  "DELETE /v1/accounts/{accountId}/detail-fields/{key}": {
    needs: "admin",
    call: (p, { ws }) => p.delete(`/v1/accounts/${ws.accountId}/detail-fields/noSuchField`),
  },
  "GET /v1/accounts/{accountId}/fields": { needs: "admin" },
  "POST /v1/accounts/{accountId}/fields": {
    needs: "admin",
    call: (p, { ws }) => p.post(`/v1/accounts/${ws.accountId}/fields`, { name: "Move-out date" }),
  },
  // No such field: past the role, 404.
  "PATCH /v1/accounts/{accountId}/fields/{key}": { needs: "admin" },
  "DELETE /v1/accounts/{accountId}/fields/{key}": { needs: "admin" },
  "GET /v1/account-fields": { needs: "viewer" },
  "GET /v1/accounts/{accountId}/common-templates": { needs: "admin" },
  "POST /v1/accounts/{accountId}/common-templates": { needs: "admin" },
  "GET /v1/accounts/{accountId}/common-templates/{id}": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/common-templates/{id}/name": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/common-templates/{id}/design": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/common-templates/{id}/details": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/common-templates/{id}/texts/{slot}": { needs: "admin" },
  "DELETE /v1/accounts/{accountId}/common-templates/{id}/texts/{slot}": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/common-templates/{id}/texts/{slot}/{locale}": { needs: "admin" },
  "DELETE /v1/accounts/{accountId}/common-templates/{id}/texts/{slot}/{locale}": {
    needs: "admin",
  },
  "DELETE /v1/accounts/{accountId}/common-templates/{id}/languages/{locale}": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/common-templates/{id}/locks/{elementId}": { needs: "admin" },
  "DELETE /v1/accounts/{accountId}/common-templates/{id}/locks/{elementId}": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/common-templates/{id}/targets": { needs: "admin" },
  "POST /v1/accounts/{accountId}/common-templates/{id}/publish": { needs: "admin" },
  "GET /v1/accounts/{accountId}/common-templates/{id}/workspaces": { needs: "admin" },
  "POST /v1/accounts/{accountId}/common-templates/{id}/workspaces/{workspaceId}/retry": {
    needs: "admin",
  },
  "POST /v1/accounts/{accountId}/common-templates/{id}/preview": { needs: "admin" },
  "POST /v1/accounts/{accountId}/common-templates/{id}/test": { needs: "admin" },
  // The Account's sections for its common emails (docs/adr/0079).
  "GET /v1/accounts/{accountId}/sections": { needs: "admin" },
  "POST /v1/accounts/{accountId}/sections": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/sections/{id}": { needs: "admin" },
  "DELETE /v1/accounts/{accountId}/sections/{id}": { needs: "admin" },
  // The Account's own sending domain (docs/adr/0078).
  "GET /v1/accounts/{accountId}/sending/domain": { needs: "admin" },
  "PUT /v1/accounts/{accountId}/sending/domain": { needs: "owner" },
  "POST /v1/accounts/{accountId}/sending/domain/check": { needs: "owner" },
  "DELETE /v1/accounts/{accountId}/sending/domain": { needs: "owner" },
  // Renaming it: an empty name, so an Owner gets past the role (400) and nothing changes.
  "PATCH /v1/accounts/{accountId}": { needs: "owner" },
  "DELETE /v1/accounts/{accountId}/common-templates/{id}": { needs: "admin" },
  "GET /v1/accounts/{accountId}/starters": { needs: "admin" },
  "POST /v1/accounts/{accountId}/starters": { needs: "admin" },
  "DELETE /v1/accounts/{accountId}/starters/{id}": { needs: "admin" },
  "GET /v1/accounts/{accountId}/plan": { needs: "owner" },
  // "How did you hear about Livery?": no answer is sent, so an Owner gets past the role (400).
  "GET /v1/accounts/{accountId}/heard-from": { needs: "owner" },
  "PUT /v1/accounts/{accountId}/heard-from": { needs: "owner" },
  "DELETE /v1/accounts/{accountId}": {
    // Not the Account's name, so an Owner gets past the role (400) and nothing is deleted.
    needs: "owner",
    call: (p, { ws }) => p.delete(`/v1/accounts/${ws.accountId}`, { name: "Not its name" }),
  },

  // An app sends with a send key, never a person.
  "POST /v1/send": { needs: "send-key" },
};

/** Stand-ins for a path's parameters: the fixtures' own IDs, or ones that name nothing. */
function pathOf(template: string, { ws }: Fixtures): string {
  const standIns: Record<string, string> = {
    accountId: ws.accountId,
    workspaceId: ws.workspaceId,
    key: LIVE_EMAIL,
    field: "primaryColor",
    slot: "body",
    locale: "en",
    number: "1",
    sha256: "0".repeat(64),
  };
  return template.replaceAll(/\{(\w+)\}/g, (_, name: string) => standIns[name] ?? randomUUID());
}

function defaultCall(method: string, template: string): Call {
  return (person, fixtures) => {
    const path = pathOf(template, fixtures);
    if (method === "GET") return person.get(path);
    if (method === "DELETE") return person.delete(path);
    if (method === "PATCH") return person.patch(path, {});
    if (method === "PUT") return person.put(path, {});
    return person.post(path, {});
  };
}

function allowed(who: Who, needs: Needs): boolean {
  if (needs === "signed-in" || needs === "credential" || needs === "public") return true;
  if (needs === "send-key" || who === "outsider") return false;
  return ROLE_ORDER.indexOf(who) >= ROLE_ORDER.indexOf(needs);
}

interface Case {
  name: string;
  needs: Needs;
  call: Call;
  /** Called naming the Workspace; an Account's routes and the person's own name none. */
  inWorkspace: boolean;
}

/** One case per route and label, in `API_ROUTES`'s order. */
const CASES: Case[] = API_ROUTES.flatMap((route) => {
  const method = route.method.toUpperCase();
  const routeName = `${method} ${route.path}`;
  const access = ACCESS[routeName];
  if (!access) return [];
  return [access].flat().map((each) => ({
    name: each.label ? `${routeName} (${each.label})` : routeName,
    needs: each.needs,
    call: each.call ?? defaultCall(method, route.path),
    inWorkspace: !(
      route.path.startsWith("/v1/accounts") ||
      each.needs === "signed-in" ||
      each.needs === "credential" ||
      each.needs === "public"
    ),
  }));
});

/**
 * A Member of each Role in `ws`, its Account's Owner, an Admin of the Account who joined another
 * of its Workspaces and isn't a Member of `ws`, and an outsider: someone signed in with an Account
 * of their own. Publishes `LIVE_EMAIL`, for a rollback and a live email to delete.
 */
async function everyone(
  api: TestApi,
  ws: WorkspaceSession,
): Promise<{ people: Record<Who, Person>; ownerUserId: string }> {
  const manager = await ws.addMember("manager");
  const editor = await ws.addMember("editor");
  const viewer = await ws.addMember("viewer");
  const created = await ws.owner.post("/v1/workspaces", { name: "Back office" });
  const { workspaceId: backOffice } = (await created.json()) as { workspaceId: string };
  const email = testEmail("admin");
  const invited = await ws.owner.in(backOffice).post("/v1/invitations", {
    email,
    role: "viewer",
  });
  const { invitationId } = (await invited.json()) as { invitationId: string };
  const admin = await api.signInWithMagicLink(email);
  expect((await admin.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(200);
  const listed = await ws.owner.get(`/v1/accounts/${ws.accountId}/people`);
  const { people } = (await listed.json()) as { people: { userId: string; email: string }[] };
  const { userId } = people.find((person) => person.email === email)!;
  const made = await ws.owner.patch(`/v1/accounts/${ws.accountId}/people/${userId}`, {
    accountRole: "admin",
  });
  expect(made.status).toBe(200);
  const ownerUserId = people.find((person) => person.email === ws.owner.email)!.userId;
  const outsider = await api.signInWithMagicLink(testEmail("outsider"));
  expect(
    (await ws.put(`/v1/templates/${LIVE_EMAIL}`, { schema: {}, sample: {}, source: "editor" })).ok,
  ).toBe(true);
  for (const [slot, value] of [
    ["subject", "Your booking"],
    ["body", "<p>See you soon.</p>"],
  ]) {
    const put = await ws.put(`/v1/templates/${LIVE_EMAIL}/slots/${slot}/en-US`, { value });
    expect(put.ok).toBe(true);
  }
  expect((await ws.owner.post("/v1/publish")).status).toBe(201);
  return { people: { owner: ws.owner, admin, manager, editor, viewer, outsider }, ownerUserId };
}

/**
 * Whether a role refused the call: 403 `forbidden`, or an Account that isn't there for them.
 * Other 403s (an unconfirmed test address) and 404s (no such email) got past the role.
 */
async function answer(response: Response): Promise<{ refused: boolean; outcome: string }> {
  const body = (await response.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  };
  const refused =
    (response.status === 403 && body.error?.code === "forbidden") ||
    (response.status === 404 && body.error?.message === "No such Account");
  const outcome = `${String(response.status)} ${body.error?.code ?? ""}: ${body.error?.message ?? ""}`;
  return { refused, outcome };
}

describe("every role against every route", () => {
  let api: TestApi;
  let fixtures: Fixtures;
  let people = {} as Record<Who, Person>;

  beforeAll(async () => {
    api = await createTestApi();
    const ws = await api.createWorkspace("Maple Court");
    const made = await everyone(api, ws);
    people = made.people;
    fixtures = { ws, ownerUserId: made.ownerUserId };
  });
  afterAll(() => api.close());

  test("says what every route the API serves needs, and lists no other", () => {
    const served = new Set(API_ROUTES.map((r) => `${r.method.toUpperCase()} ${r.path}`));
    expect([...served].filter((route) => !(route in ACCESS))).toEqual([]);
    expect(Object.keys(ACCESS).filter((route) => !served.has(route))).toEqual([]);
  });

  for (const who of EVERYONE) {
    for (const route of CASES) {
      const expected = allowed(who, route.needs) ? "allowed" : "refused";
      test(`${who}: ${route.name} is ${expected}`, async () => {
        // `in("")` names no Workspace.
        const person = people[who].in(route.inWorkspace ? fixtures.ws.workspaceId : "");
        const { refused, outcome } = await answer(await route.call(person, fixtures));
        expect({ outcome, was: refused ? "refused" : "allowed" }).toEqual({
          outcome,
          was: expected,
        });
      });
    }
  }
});

describe("Viewers", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** Writes a Viewer may make, and those that don't act in a Workspace. */
  const NOT_WORKSPACE_WRITES = [
    "POST /v1/test-sends",
    "POST /v1/test-addresses",
    "DELETE /v1/test-addresses/{addressId}",
    "POST /v1/preview",
    "POST /v1/checks",
    "POST /v1/publish-requests/{requestId}/preview",
    "POST /v1/workspaces",
    "PATCH /v1/accounts/{accountId}/people/{userId}",
    "POST /v1/invitations/{invitationId}/accept",
    // The invitation link's token is the credential there, not a Role (docs/adr/0075).
    "POST /v1/invitations/{invitationId}/open",
    "POST /v1/invitations/{invitationId}/join",
    "POST /v1/assistant-consent",
  ];

  test("are refused every write in the API but their own test sends", async () => {
    const ws = await api.createWorkspace("Maple Court");
    const viewer = await ws.addMember("viewer");
    const doc = (await (await api.fetch(new URL("/openapi.json", BASE_URL))).json()) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const writes = Object.entries(doc.paths).flatMap(([path, operations]) =>
      Object.keys(operations)
        .filter((method) => !["get", "head", "options"].includes(method))
        .map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(writes.length).toBeGreaterThan(40);

    const answers: string[] = [];
    for (const write of writes.filter((w) => !NOT_WORKSPACE_WRITES.includes(w))) {
      const [method, template] = write.split(" ") as [string, string];
      const path = template.replaceAll(/\{\w+\}/g, randomUUID());
      const response =
        method === "DELETE"
          ? await viewer.delete(path)
          : method === "PATCH"
            ? await viewer.patch(path, {})
            : method === "PUT"
              ? await viewer.put(path, {})
              : await viewer.post(path, {});
      const body = (await response.json().catch(() => ({}))) as { error?: { code?: string } };
      if (response.status !== 403 || body.error?.code !== "forbidden") {
        answers.push(`${write}: ${String(response.status)} ${body.error?.code ?? ""}`);
      }
    }
    expect(answers).toEqual([]);
  });
});
