import type { SignInProvider } from "@livery/contract";
import { queryOptions } from "@tanstack/react-query";
import { api, ApiError, call } from "./api.ts";
import { JUST_READ_MS, queryKeys } from "./data.ts";

/**
 * Sign-in goes through the API's auth endpoints (`/v1/auth/*`), which aren't contract routes, so
 * this calls them with plain `fetch`. The session lives in an HttpOnly cookie.
 */
export interface Session {
  /**
   * `id` is the person's opaque ID, the only way telemetry names them (telemetry.ts).
   * `emailVerified` turns true once the person has used a magic link sent to that address.
   */
  user: { id: string; email: string; emailVerified: boolean };
  /** When this session began: telemetry tells a sign-in from a page loaded again by it. */
  session?: { createdAt?: string };
}

export const sessionQuery = queryOptions({
  queryKey: queryKeys.session(),
  queryFn: async (): Promise<Session | null> => {
    const response = await fetch("/v1/auth/get-session");
    if (!response.ok) return null;
    return (await response.json()) as Session | null;
  },
  // The router reads it before a page opens; the page's frame mounts a moment later and shows
  // that answer. Signing in reads it anew (`staleTime: 0`) and signing out clears it.
  staleTime: JUST_READ_MS,
});

/**
 * Where to go after signing in: a path on the editor from `?redirect=`, never another site.
 * Anything else means the editor's start page.
 */
export function safeRedirect(redirect: unknown): string | undefined {
  return typeof redirect === "string" && redirect.startsWith("/") && !redirect.startsWith("//")
    ? redirect
    : undefined;
}

async function post(path: string, body: object, failure: string): Promise<void> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
    throw new ApiError(response.status, error.code ?? "auth_failed", error.message ?? failure);
  }
}

export async function signIn(email: string, password: string): Promise<void> {
  await post("/v1/auth/sign-in/email", { email, password }, "Couldn't sign in");
}

/**
 * Signs a new person up with a password and signs them in. Their email isn't verified yet.
 * `name` (theirs or their business's) names their Account and its first Workspace; without one
 * it's the address's local part.
 */
export async function signUp(email: string, password: string, name: string): Promise<void> {
  const named = name.trim() || email.split("@")[0] || email;
  await post("/v1/auth/sign-up/email", { email, password, name: named }, "Couldn't sign up");
}

/**
 * Emails a one-time sign-in link (which also verifies the address, and signs a new person up
 * if there is none). Opening it signs in and lands on `returnTo`; a used or expired link lands on
 * the sign-in page with `?error=`.
 */
export async function sendMagicLink(email: string, returnTo = "/"): Promise<void> {
  const origin = window.location.origin;
  const signInPage = new URL("/sign-in", origin);
  if (returnTo !== "/") signInPage.searchParams.set("redirect", returnTo);
  await post(
    "/v1/auth/sign-in/magic-link",
    {
      email,
      callbackURL: `${origin}${returnTo}`,
      errorCallbackURL: signInPage.href,
    },
    "Couldn't send a sign-in link",
  );
}

/**
 * The sign-in providers that are on (docs/adr/0115): the API says, since staging and production
 * run the same editor. None if it can't be asked, so the page still works with an email.
 */
export const signInOptionsQuery = queryOptions({
  queryKey: queryKeys.signInOptions(),
  queryFn: async (): Promise<SignInProvider[]> => {
    try {
      return (await call(api().v1["sign-in-options"].$get())).providers;
    } catch {
      return [];
    }
  },
  staleTime: Infinity,
});

/**
 * Continues with Google or GitHub: the API names the provider's page and the browser goes there.
 * Coming back signs the person in, or up, and lands on `returnTo`; a refusal lands on the
 * sign-in page with `?via=<provider>&error=`.
 */
export async function continueWith(provider: SignInProvider, returnTo = "/"): Promise<void> {
  const origin = window.location.origin;
  const signInPage = new URL("/sign-in", origin);
  signInPage.searchParams.set("via", provider);
  if (returnTo !== "/") signInPage.searchParams.set("redirect", returnTo);
  const response = await fetch("/v1/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider,
      callbackURL: `${origin}${returnTo}`,
      newUserCallbackURL: `${origin}${returnTo}`,
      errorCallbackURL: signInPage.href,
      disableRedirect: true,
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    url?: string;
    code?: string;
    message?: string;
  };
  if (!response.ok || !body.url) {
    throw new ApiError(
      response.status,
      body.code ?? "auth_failed",
      body.message ?? `Couldn't continue with ${SIGN_IN_PROVIDER_NAMES[provider]}`,
    );
  }
  window.location.assign(body.url);
}

/** Each sign-in provider by the name people know it by. */
export const SIGN_IN_PROVIDER_NAMES: Record<SignInProvider, string> = {
  google: "Google",
  github: "GitHub",
};

/** Ends the session. Throws if the API didn't, so a failed sign-out never looks like one. */
export async function signOut(): Promise<void> {
  const response = await fetch("/v1/auth/sign-out", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(response.status, "sign_out_failed", body.message ?? "Couldn't sign out");
  }
}
