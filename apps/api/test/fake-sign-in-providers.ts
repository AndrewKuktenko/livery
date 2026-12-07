/**
 * Google and GitHub as the API meets them when someone continues with one (docs/adr/0115): their
 * token endpoints and GitHub's user API, answering for whoever the test says signed in there.
 *
 * Better Auth calls them with the global `fetch`, so this wraps it once per test process: requests
 * to these hosts are answered here, every other goes on to the real `fetch` untouched.
 */
import { randomUUID } from "node:crypto";

/** Who the provider says signed in: their ID there, email, and whether it verified that email. */
export interface ProviderProfile {
  /** The person's ID at the provider; a fresh one by default. */
  id?: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

/** Each code a test hands the callback, and the profile its token belongs to. */
const byCode = new Map<string, ProviderProfile & { id: string }>();
/** Each access token a token endpoint gave, and its profile (GitHub's user API reads them). */
const byToken = new Map<string, ProviderProfile & { id: string }>();
/** Every request the fake providers answered, oldest first. */
export const providerCalls: { url: string; body: string }[] = [];

const INSTALLED = Symbol.for("livery.fakeSignInProviders");

function jwtPart(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** A JWT Better Auth decodes (it takes Google's ID token from the token endpoint, over TLS). */
function idToken(claims: Record<string, unknown>): string {
  return `${jwtPart({ alg: "RS256", kid: "test", typ: "JWT" })}.${jwtPart(claims)}.c2lnbmF0dXJl`;
}

/** Whose access token an `authorization` header carries. */
function signedIn(authorization: string | null) {
  return byToken.get(authorization?.replace(/^Bearer /i, "") ?? "");
}

async function answer(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url);
  if (url.href === "https://oauth2.googleapis.com/token" && request.method === "POST") {
    const body = new URLSearchParams(await request.text());
    const profile = byCode.get(body.get("code") ?? "");
    if (!profile) return Response.json({ error: "invalid_grant" }, { status: 400 });
    const accessToken = `google-${randomUUID()}`;
    byToken.set(accessToken, profile);
    return Response.json({
      access_token: accessToken,
      refresh_token: `google-refresh-${randomUUID()}`,
      expires_in: 3599,
      token_type: "Bearer",
      scope:
        "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile",
      id_token: idToken({
        iss: "https://accounts.google.com",
        aud: body.get("client_id") ?? "google-test-app",
        sub: profile.id,
        email: profile.email,
        email_verified: profile.emailVerified,
        name: profile.name,
        picture: "https://lh3.googleusercontent.com/a/test",
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    });
  }
  if (url.href === "https://github.com/login/oauth/access_token" && request.method === "POST") {
    const body = new URLSearchParams(await request.text());
    const profile = byCode.get(body.get("code") ?? "");
    if (!profile) return Response.json({ error: "bad_verification_code" });
    const accessToken = `gho_${randomUUID().replaceAll("-", "")}`;
    byToken.set(accessToken, profile);
    return Response.json({
      access_token: accessToken,
      token_type: "bearer",
      scope: "read:user,user:email",
    });
  }
  if (url.href === "https://api.github.com/user") {
    const profile = signedIn(request.headers.get("authorization"));
    if (!profile) return Response.json({ message: "Bad credentials" }, { status: 401 });
    return Response.json({
      id: Number(profile.id),
      login: profile.email.split("@")[0],
      name: profile.name ?? null,
      // Most people keep their email private: GitHub's profile then says none.
      email: null,
      avatar_url: "https://avatars.githubusercontent.com/u/1",
    });
  }
  if (url.href === "https://api.github.com/user/emails") {
    const profile = signedIn(request.headers.get("authorization"));
    if (!profile) return Response.json({ message: "Bad credentials" }, { status: 401 });
    return Response.json([
      { email: profile.email, primary: true, verified: profile.emailVerified, visibility: null },
    ]);
  }
  return undefined;
}

/** Routes Google's and GitHub's hosts to the fakes above, once per process. */
export function installFakeSignInProviders(): void {
  const current = globalThis.fetch as typeof fetch & { [INSTALLED]?: true };
  if (current[INSTALLED]) return;
  const real = current;
  const faked = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const request = new Request(input, init);
      const { hostname } = new URL(request.url);
      if (["oauth2.googleapis.com", "github.com", "api.github.com"].includes(hostname)) {
        providerCalls.push({ url: request.url, body: await request.clone().text() });
        const answered = await answer(request);
        if (answered) return answered;
        return new Response("Not faked in the tests", { status: 404 });
      }
      return real(input, init);
    },
    { [INSTALLED]: true as const },
  );
  globalThis.fetch = faked;
}

/** A code the provider's callback carries, which its token endpoint trades for `profile`. */
export function providerCode(profile: ProviderProfile): string {
  const code = `code-${randomUUID()}`;
  byCode.set(code, { ...profile, id: profile.id ?? String(Math.floor(Math.random() * 1e9)) });
  return code;
}
