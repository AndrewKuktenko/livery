/**
 * The dev API (`pnpm dev`): its seeded person keeps the same password on every start, so a
 * restart (the API runs under `node --watch`) doesn't sign anyone out for good.
 */
import { expect, test } from "vitest";
import { DEV_PASSWORD, devRequestHandler, startDevApi } from "../src/dev.ts";
import { createMemoryOutbox } from "../src/mail/mail.ts";

const baseUrl = "http://localhost";

async function signIn(fetch: typeof globalThis.fetch, email: string, password: string) {
  return fetch(new URL("/v1/auth/sign-in/email", baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ email, password }),
  });
}

test("the dev person has the same password on every start, and it signs in", async () => {
  const first = await startDevApi({ baseUrl });
  const second = await startDevApi({ baseUrl });
  try {
    expect(first.dev.password).toBe(DEV_PASSWORD);
    expect(second.dev.password).toBe(DEV_PASSWORD);
    expect((await signIn(second.fetch, second.dev.email, DEV_PASSWORD)).status).toBe(200);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test("the dev person owns an Account, Dev, whose one Workspace is the dev Workspace", async () => {
  const api = await startDevApi({ baseUrl });
  try {
    const signedIn = await signIn(api.fetch, api.dev.email, DEV_PASSWORD);
    const cookie = signedIn.headers
      .getSetCookie()
      .map((header) => header.split(";")[0])
      .join("; ");
    const get = async (path: string) =>
      (await api.fetch(new URL(path, baseUrl), { headers: { cookie } })).json();

    const { accounts } = (await get("/v1/accounts")) as {
      accounts: { accountId: string; name: string; role: string }[];
    };
    expect(accounts).toEqual([{ accountId: expect.any(String), name: "Dev", role: "owner" }]);
    expect(await get("/v1/workspaces")).toEqual({
      workspaces: [
        {
          workspaceId: api.dev.workspaceId,
          name: "Dev",
          role: "manager",
          accountId: accounts[0]!.accountId,
          accountRole: "owner",
        },
      ],
    });
  } finally {
    await api.close();
  }
});

test("in development, GET /dev/outbox lists the mail sent so far", async () => {
  const api = await startDevApi({ baseUrl });
  const outbox = createMemoryOutbox();
  await outbox.send({ from: "a@example.test", to: "b@example.test", subject: "Hi", text: "Hello" });
  try {
    const response = await devRequestHandler(api, outbox)(new Request(`${baseUrl}/dev/outbox`));
    expect(await response.json()).toMatchObject({
      mail: [{ to: "b@example.test", subject: "Hi", text: "Hello" }],
    });
  } finally {
    await api.close();
  }
});

test("in development, own domains are in memory and POST /dev/sending-domains/verify verifies one", async () => {
  const api = await startDevApi({ baseUrl });
  const handle = devRequestHandler(api, createMemoryOutbox());
  const verify = (domain: string) =>
    handle(
      new Request(`${baseUrl}/dev/sending-domains/verify?domain=${domain}`, { method: "POST" }),
    );
  try {
    expect((await verify("acme.example")).status).toBe(404);
    await api.identities.create("acme.example", "livery.acme.example");
    expect(await (await verify("acme.example")).json()).toEqual({ verified: true });
    expect((await api.identities.get("acme.example"))?.verified).toBe(true);
  } finally {
    await api.close();
  }
});

test("in development, Accounts start on the development plan, and POST /dev/plan puts one on another", async () => {
  const api = await startDevApi({ baseUrl });
  const handle = devRequestHandler(api, createMemoryOutbox());
  try {
    const signedIn = await signIn(api.fetch, api.dev.email, DEV_PASSWORD);
    const cookie = signedIn.headers
      .getSetCookie()
      .map((header) => header.split(";")[0])
      .join("; ");
    const get = async (path: string) =>
      (await (await api.fetch(new URL(path, baseUrl), { headers: { cookie } })).json()) as {
        accounts: { accountId: string }[];
        plan: unknown;
      };
    const accountId = (await get("/v1/accounts")).accounts[0]!.accountId;
    expect((await get(`/v1/accounts/${accountId}/plan`)).plan).toEqual({
      name: "development",
      monthlyAllowance: 100_000,
      dailyCap: 10_000,
      workspaces: 100,
      templates: null,
      editors: null,
    });

    const small = {
      name: "e2e-small",
      monthlyAllowance: 5,
      dailyCap: 100,
      workspaces: 3,
      templates: 2,
      editors: 1,
    };
    const moved = await handle(
      new Request(`${baseUrl}/dev/plan`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId, plan: small }),
      }),
    );
    expect(moved.status).toBe(200);
    expect((await get(`/v1/accounts/${accountId}/plan`)).plan).toEqual(small);
  } finally {
    await api.close();
  }
});

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");

async function emailVerified(fetch: typeof globalThis.fetch, cookie: string): Promise<boolean> {
  const session = await fetch(new URL("/v1/auth/get-session", baseUrl), { headers: { cookie } });
  return ((await session.json()) as { user: { emailVerified: boolean } }).user.emailVerified;
}

test("the dev person's sign-in email is proven, so they send themselves tests, and their password still works", async () => {
  const api = await startDevApi({ baseUrl });
  try {
    const signedIn = await signIn(api.fetch, api.dev.email, DEV_PASSWORD);
    expect(signedIn.status).toBe(200);
    expect(await emailVerified(api.fetch, cookieOf(signedIn))).toBe(true);
  } finally {
    await api.close();
  }
});

test("in development, POST /dev/proven-emails proves a person's sign-in email and keeps their password", async () => {
  const api = await startDevApi({ baseUrl });
  const handle = devRequestHandler(api, createMemoryOutbox());
  const prove = (email: string) =>
    handle(
      new Request(`${baseUrl}/dev/proven-emails`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      }),
    );
  try {
    const email = "pat@example.test";
    const password = "correct horse battery staple";
    const signedUp = await api.fetch(new URL("/v1/auth/sign-up/email", baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl },
      body: JSON.stringify({ email, password, name: "Pat" }),
    });
    expect(await emailVerified(api.fetch, cookieOf(signedUp))).toBe(false);

    expect(await (await prove("Pat@Example.test")).json()).toEqual({ proven: true });

    const signedIn = await signIn(api.fetch, email, password);
    expect(signedIn.status).toBe(200);
    expect(await emailVerified(api.fetch, cookieOf(signedIn))).toBe(true);
    expect((await prove("nobody@example.test")).status).toBe(404);
  } finally {
    await api.close();
  }
});

test("a chosen dev password replaces the default", async () => {
  const api = await startDevApi({ baseUrl, password: "my-own-dev-password" });
  try {
    expect(api.dev.password).toBe("my-own-dev-password");
    expect((await signIn(api.fetch, api.dev.email, "my-own-dev-password")).status).toBe(200);
  } finally {
    await api.close();
  }
});

test("with examples, the dev Account also has two ready Workspaces whose emails are published, and an Account send key", async () => {
  const api = await startDevApi({ baseUrl, examples: true });
  try {
    expect(api.examples?.sendKey).toMatch(/^lv_live_send_/);
    expect(api.examples?.workspaces.map(({ name, slug }) => [name, slug])).toEqual([
      ["Maple Court", "maple-court"],
      ["Corner Café", "corner-cafe"],
    ]);
    const get = async (path: string) => {
      const response = await api.fetch(new URL(path, baseUrl), {
        headers: { authorization: `Bearer ${api.examples!.sendKey}` },
      });
      expect(response.status).toBe(200);
      return response.json();
    };
    for (const { slug, templates } of api.examples!.workspaces) {
      const { sha256 } = (await get(`/v1/bundle?workspace=${slug}`)) as { sha256: string };
      const bundle = (await get(`/v1/bundle/files/${sha256}?workspace=${slug}`)) as {
        default: { templates: object };
      };
      expect(Object.keys(bundle.default.templates).toSorted()).toEqual([...templates].toSorted());
    }
  } finally {
    await api.close();
  }
});
