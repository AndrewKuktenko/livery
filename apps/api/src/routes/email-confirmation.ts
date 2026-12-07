import { sendEmailConfirmation } from "@livery/contract";
import { html } from "hono/html";
import { EMAIL_CONFIRMATION_PATH, type Auth } from "../auth/better-auth.ts";
import { requireSignedIn, signedInUserId } from "../auth/middleware.ts";
import { errorBody, type App } from "../context.ts";
import { rateLimited } from "./refusals.ts";
import { page } from "./test-sends.ts";

/**
 * Confirming a sign-in email (docs/adr/0086). Asking for the link is a person route; opening it
 * is a plain GET from the email, where the token and the browser's own session are the proof.
 */
export function registerEmailConfirmationRoutes(app: App, auth: Auth): void {
  app.post(EMAIL_CONFIRMATION_PATH, requireSignedIn());

  app.openapi(sendEmailConfirmation, async (c) => {
    const sent = await auth.sendEmailConfirmation(signedInUserId(c), c.req.valid("json").redirect);
    if (!sent) return c.json(errorBody("unauthorized", "Sign in to confirm your email"), 401);
    if (sent.outcome === "limited") {
      return c.json(
        rateLimited(c, {
          retryAfter: sent.retryAfter,
          message: `We emailed you the link a few times already. Look for "Confirm your email" in your inbox, or try again in ${String(sent.retryAfter)} seconds.`,
        }),
        429,
      );
    }
    return c.json({ email: sent.email, confirmed: sent.outcome === "confirmed" }, 200);
  });

  app.get(EMAIL_CONFIRMATION_PATH, async (c) => {
    const opened = await auth.confirmEmail(c.req.raw.headers, c.req.query("token") ?? "");
    if (opened.outcome === "confirmed") return c.redirect(opened.redirect, 302);
    if (opened.outcome === "sign_in") {
      return c.html(
        page(
          html`
            <h1>Sign in to confirm your email</h1>
            <p>
              This link confirms <strong>${opened.email}</strong> in the browser where you're signed
              in to Livery. <a href="${opened.signIn}">Sign in</a> here, then open the link again.
            </p>
            <p class="muted">If you didn't sign up for Livery, close this page: nothing changes.</p>
          `,
          "Confirm your email",
        ),
      );
    }
    return c.html(
      page(
        html`
          <h1>This link doesn't work</h1>
          <p class="muted">
            It's more than 24 hours old, or it was changed on the way. In Livery, open Send test and
            send the link again to get a new one.
          </p>
        `,
        "Confirm your email",
      ),
      400,
    );
  });
}
