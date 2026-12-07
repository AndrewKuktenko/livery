import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, testEmail, type Person, type TestApi } from "./harness.ts";
import { providerCalls } from "./fake-sign-in-providers.ts";

/**
 * Continue with Google and Continue with GitHub (docs/adr/0115): each is on only when its app is
 * set, signing up with one is signing up, and a provider's sign-in joins an existing person only
 * when the provider verified the email and Livery has it confirmed too.
 */

const PROVIDERS = ["google", "github"] as const;

async function workspacesOf(person: Person) {
  const listed = await person.get("/v1/workspaces");
  expect(listed.status).toBe(200);
  return ((await listed.json()) as { workspaces: { workspaceId: string; name: string }[] })
    .workspaces;
}

async function sessionOf(person: Person) {
  const session = await person.get("/v1/auth/get-session");
  return ((await session.json()) as { user: { id: string; emailVerified: boolean } } | null)?.user;
}

/** Starts Google's sign-in as a browser on the API's origin would, with `body` added. */
function startSignIn(api: TestApi, body: object) {
  return api.fetch(new URL("/v1/auth/sign-in/social", BASE_URL), {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE_URL },
    body: JSON.stringify({ provider: "google", callbackURL: `${BASE_URL}/`, ...body }),
  });
}

/** A numeric ID, as GitHub's are (Google's are digits too). */
function providerId(): string {
  return String(Math.floor(Math.random() * 1e12));
}

describe("continuing with Google or GitHub", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi({ signInProviders: [...PROVIDERS] });
  });
  afterAll(() => api.close());

  test("the editor learns which providers are on, signed out", async () => {
    const options = await api.fetch(new URL("/v1/sign-in-options", BASE_URL));
    expect(options.status).toBe(200);
    expect(await options.json()).toEqual({ providers: ["google", "github"] });
  });

  test.each(PROVIDERS)(
    "%s asks only for the person's email and profile, and comes back to Livery's callback",
    async (provider) => {
      const { start } = await api.continueWith(provider, {
        email: testEmail(provider),
        emailVerified: true,
      });
      expect(start.searchParams.get("redirect_uri")).toBe(
        `${BASE_URL}/v1/auth/callback/${provider}`,
      );
      expect(start.searchParams.get("client_id")).toBe(`${provider}-test-app`);
      const scopes = start.searchParams.get("scope")?.split(" ").toSorted();
      expect(scopes).toEqual(
        provider === "google" ? ["email", "openid", "profile"] : ["read:user", "user:email"],
      );
    },
  );

  test.each(PROVIDERS)(
    "signing up with %s gives the person an Account and a first Workspace, with the email confirmed",
    async (provider) => {
      const email = testEmail(provider);
      const { person, location } = await api.continueWith(provider, {
        email,
        emailVerified: true,
        name: "Maple Court",
      });
      expect(location.href).toBe(`${BASE_URL}/`);
      expect(person).toBeDefined();
      expect(await workspacesOf(person!)).toEqual([
        expect.objectContaining({ name: "Maple Court" }),
      ]);
      const accounts = (await (await person!.get("/v1/accounts")).json()) as {
        accounts: { name: string; role: string }[];
      };
      expect(accounts.accounts).toEqual([
        expect.objectContaining({ name: "Maple Court", role: "owner" }),
      ]);
      // The provider verified the address, so it's proven (docs/adr/0071): no confirmation mail.
      expect((await sessionOf(person!))?.emailVerified).toBe(true);
      expect(api.outbox.filter((mail) => mail.to === email)).toEqual([]);
      const confirming = await person!.post("/v1/email-confirmation", {});
      expect(await confirming.json()).toEqual({ email, confirmed: true });
    },
  );

  test.each(PROVIDERS)("coming back with %s signs the same person in", async (provider) => {
    const profile = { id: providerId(), email: testEmail(provider), emailVerified: true };
    const first = await api.continueWith(provider, profile);
    const again = await api.continueWith(provider, profile);
    expect(again.person).toBeDefined();
    expect((await sessionOf(again.person!))?.id).toBe((await sessionOf(first.person!))?.id);
    expect(await workspacesOf(again.person!)).toHaveLength(1);
  });

  test.each(PROVIDERS)(
    "someone who signed in with an emailed link continues with %s as themselves",
    async (provider) => {
      const email = testEmail(provider);
      const byLink = await api.signInWithMagicLink(email);
      const { person } = await api.continueWith(provider, { email, emailVerified: true });
      expect(person).toBeDefined();
      expect((await sessionOf(person!))?.id).toBe((await sessionOf(byLink))?.id);
      expect(await workspacesOf(person!)).toEqual(await workspacesOf(byLink));
    },
  );

  test.each(PROVIDERS)(
    "a password sign-up under someone else's address never gets their %s sign-in",
    async (provider) => {
      const victim = testEmail("victim");
      // The impostor signs up first with the victim's address and a password; it's unconfirmed.
      const impostor = await api.signUp(victim, "impostor password 123");
      const profile = { id: providerId(), email: victim, emailVerified: true };

      const refused = await api.continueWith(provider, profile);
      expect(refused.person).toBeUndefined();
      expect(refused.location.pathname).toBe("/sign-in");
      expect(refused.location.searchParams.get("via")).toBe(provider);
      expect(refused.location.searchParams.get("error")).toBe("account_not_linked");
      // Nothing was joined: the impostor's session still sees only what it had.
      expect((await impostor.get("/v1/workspaces")).status).toBe(200);

      // The owner of the mailbox signs in with an emailed link, which ends the impostor's
      // password and sessions (docs/adr/0024); after that the provider joins.
      const owner = await api.signInWithMagicLink(victim);
      expect((await impostor.get("/v1/workspaces")).status).toBe(401);
      const joined = await api.continueWith(provider, profile);
      expect(joined.person).toBeDefined();
      expect((await sessionOf(joined.person!))?.id).toBe((await sessionOf(owner))?.id);
    },
  );

  test.each(PROVIDERS)(
    "an email %s hasn't verified signs nobody up and joins nobody",
    async (provider) => {
      const email = testEmail(provider);
      const refused = await api.continueWith(provider, { email, emailVerified: false });
      expect(refused.person).toBeUndefined();
      expect(refused.location.pathname).toBe("/sign-in");
      expect(refused.location.searchParams.get("error")).toBe("email_not_verified");
      // No one was made: the address can still sign up.
      await api.signUp(email);

      const proven = testEmail(provider);
      await api.signInWithMagicLink(proven);
      const notJoined = await api.continueWith(provider, { email: proven, emailVerified: false });
      expect(notJoined.person).toBeUndefined();
      expect(notJoined.location.searchParams.get("error")).toBeTruthy();
    },
  );

  test("a provider's sign-in can't be started with a token from elsewhere, or more scopes", async () => {
    expect((await startSignIn(api, { idToken: { token: "eyJ.e30.x" } })).status).toBe(400);
    const gmail = ["https://www.googleapis.com/auth/gmail.readonly"];
    expect((await startSignIn(api, { scopes: gmail })).status).toBe(400);
  });

  test("the provider's tokens are not kept", async () => {
    const before = providerCalls.length;
    const { person } = await api.continueWith("google", {
      email: testEmail("google"),
      emailVerified: true,
    });
    expect(person).toBeDefined();
    expect(providerCalls.length).toBeGreaterThan(before);
    expect(await api.signInCredentials(person!.email)).toEqual([
      {
        providerId: "google",
        accessToken: null,
        refreshToken: null,
        idToken: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
      },
    ]);
  });
});

describe("with sign-in providers off", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi({ signInProviders: ["github"] });
  });
  afterAll(() => api.close());

  test("the editor learns only the providers that are on", async () => {
    const options = await api.fetch(new URL("/v1/sign-in-options", BASE_URL));
    expect(await options.json()).toEqual({ providers: ["github"] });
  });

  test("a provider that's off refuses its routes", async () => {
    const started = await api.fetch(new URL("/v1/auth/sign-in/social", BASE_URL), {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify({ provider: "google", callbackURL: `${BASE_URL}/` }),
    });
    expect(started.status).toBe(404);
    const callback = await api.fetch(new URL("/v1/auth/callback/google?code=x&state=y", BASE_URL), {
      redirect: "manual",
    });
    expect(callback.status).toBe(404);
  });
});

describe("with no sign-in providers", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("none are offered, and every provider route refuses", async () => {
    const options = await api.fetch(new URL("/v1/sign-in-options", BASE_URL));
    expect(await options.json()).toEqual({ providers: [] });
    for (const path of [
      "/v1/auth/sign-in/social",
      "/v1/auth/callback/google",
      "/v1/auth/callback/github",
    ]) {
      const response = await api.fetch(new URL(path, BASE_URL), {
        method: path.endsWith("social") ? "POST" : "GET",
        headers: { "content-type": "application/json", origin: BASE_URL },
        ...(path.endsWith("social") ? { body: JSON.stringify({ provider: "github" }) } : {}),
      });
      expect(response.status).toBe(404);
    }
  });
});
