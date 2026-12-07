import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  BASE_URL,
  EDITOR_URL,
  createTestApi,
  testEmail,
  type Person,
  type TestApi,
} from "./harness.ts";

/**
 * Confirming a sign-in email (docs/adr/0086): signing up with a password emails a "Confirm your
 * email" link, and opening it in the browser that's signed in proves the address and keeps the
 * password. Anywhere else the link proves nothing.
 */
/** Whether the person's session says their sign-in email is proven; null when signed out. */
async function proven(person: Person): Promise<boolean | null> {
  const session = (await (await person.get("/v1/auth/get-session")).json()) as {
    user: { emailVerified: boolean };
  } | null;
  return session ? session.user.emailVerified : null;
}

describe("Confirm your email", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  const PASSWORD = "correct horse battery staple";

  function linkTo(email: string): string {
    const mail = api.outbox.findLast((m) => m.to === email && m.subject === "Confirm your email");
    const link = mail?.text.match(/https?:\/\/\S+/)?.[0];
    if (!link) throw new Error(`No confirmation link was sent to ${email}`);
    return link;
  }

  test("signing up emails the link, and opening it where you're signed in proves the address and keeps the password", async () => {
    const email = testEmail();
    const ada = await api.signUp(email, PASSWORD);

    const mail = api.outbox.findLast((m) => m.to === email)!;
    expect(mail.subject).toBe("Confirm your email");
    expect(mail.text).toContain("Your password stays the same");
    expect(mail.text).not.toContain("you sign in with a link");
    expect(await proven(ada)).toBe(false);

    const opened = await api.fetch(linkTo(email), {
      redirect: "manual",
      headers: { cookie: ada.cookie },
    });
    expect(opened.status).toBe(302);
    expect(opened.headers.get("location")).toBe(`${EDITOR_URL}/`);
    // The same session, now proven: nobody was signed out.
    expect(await proven(ada)).toBe(true);
    const again = await api.fetch(new URL("/v1/auth/sign-in/email", BASE_URL), {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    expect(again.status).toBe(200);
  });

  test("opened by someone who isn't signed in as that person, the link proves nothing", async () => {
    // Signing up as a stranger's address sends the stranger the link: their opening it mustn't
    // prove the impostor's session.
    const email = testEmail("stranger");
    const impostor = await api.signUp(email, PASSWORD);
    const link = linkTo(email);

    const signedOut = await api.fetch(link, { redirect: "manual" });
    expect(signedOut.status).toBe(200);
    expect(await signedOut.text()).toContain("Sign in to confirm your email");
    const other = await api.signUp(testEmail("other"), PASSWORD);
    const asOther = await api.fetch(link, {
      redirect: "manual",
      headers: { cookie: other.cookie },
    });
    expect(asOther.status).toBe(200);
    expect(await proven(impostor)).toBe(false);
    expect(await proven(other)).toBe(false);

    const tampered = await api.fetch(`${link.slice(0, -2)}xx`, {
      redirect: "manual",
      headers: { cookie: impostor.cookie },
    });
    expect(tampered.status).toBe(400);
    expect(await proven(impostor)).toBe(false);
  });

  test("a signed-in person asks for the link again, and it lands back where they asked from", async () => {
    const email = testEmail();
    const grace = await api.signUp(email, PASSWORD);
    const before = api.outbox.length;

    const asked = await grace.post("/v1/email-confirmation", { redirect: "/w/abc/templates/x" });
    expect(asked.status).toBe(200);
    expect(await asked.json()).toEqual({ email, confirmed: false });
    expect(api.outbox).toHaveLength(before + 1);

    const opened = await api.fetch(linkTo(email), {
      redirect: "manual",
      headers: { cookie: grace.cookie },
    });
    expect(opened.headers.get("location")).toBe(`${EDITOR_URL}/w/abc/templates/x`);
    expect(await proven(grace)).toBe(true);

    // Proven already: nothing more is emailed.
    const after = api.outbox.length;
    const asked2 = await grace.post("/v1/email-confirmation", {});
    expect(await asked2.json()).toEqual({ email, confirmed: true });
    expect(api.outbox).toHaveLength(after);

    // Signed out, there's nobody to send it to.
    const anonymous = await api.fetch(new URL("/v1/email-confirmation", BASE_URL), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(anonymous.status).toBe(401);
  });

  test("the page to land on is a path of the editor: one that would leave it is refused", async () => {
    const email = testEmail();
    const person = await api.signUp(email, PASSWORD);
    const before = api.outbox.length;

    for (const redirect of [
      "/\\evil.example",
      "/\\/evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "//evil.example",
      "https://evil.example/",
      "w/abc",
    ]) {
      const asked = await person.post("/v1/email-confirmation", { redirect });
      expect([redirect, asked.status]).toEqual([redirect, 400]);
    }
    expect(api.outbox).toHaveLength(before);

    const asked = await person.post("/v1/email-confirmation", {
      redirect: "/w/abc/templates/x?tab=send#top",
    });
    expect(asked.status).toBe(200);
    const opened = await api.fetch(linkTo(email), {
      redirect: "manual",
      headers: { cookie: person.cookie },
    });
    expect(opened.headers.get("location")).toBe(`${EDITOR_URL}/w/abc/templates/x?tab=send#top`);
  });

  test("the link is emailed at most 5 times an hour, so it can't flood a stranger's inbox", async () => {
    const email = testEmail();
    const person = await api.signUp(email, PASSWORD);
    // Signing up sent the first.
    for (let i = 0; i < 4; i++) {
      expect((await person.post("/v1/email-confirmation", {})).status).toBe(200);
    }
    const refused = await person.post("/v1/email-confirmation", {});
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("rate_limited");
  });

  test("a person who signs up with an emailed link is proven already and gets no confirmation email", async () => {
    const email = testEmail();
    await api.signInWithMagicLink(email);
    expect(api.outbox.some((m) => m.to === email && m.subject === "Confirm your email")).toBe(
      false,
    );
  });
});
