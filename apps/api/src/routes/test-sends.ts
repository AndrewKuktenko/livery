import { addTestAddress, listTestAddresses, removeTestAddress, sendTest } from "@livery/contract";
import type { Context } from "hono";
import { html } from "hono/html";
import type { Auth } from "../auth/better-auth.ts";
import { errorBody, type App, type AppEnv } from "../context.ts";
import { PreviewError } from "../preview.ts";
import { TestSendError, type Sender, type TestSends } from "../test-sends.ts";
import { previewRefused, rateLimited, testSendRefused } from "./refusals.ts";

/** Opened from the confirmation email, by someone who may not be signed in. No auth. */
export const CONFIRM_PATH = "/v1/test-addresses/confirm";

/** The member asking. The auth middleware lets only members reach these routes. */
function senderOf(c: Context<AppEnv>): Sender {
  const principal = c.get("principal");
  if (principal.kind !== "member") throw new Error("Test sends are for members");
  return {
    workspaceId: principal.workspaceId,
    memberId: principal.memberId,
    keyId: principal.keyId,
  };
}

/** The sign-in email of the person asking (a developer key's, its person's), and if it's proven. */
function signInEmailOf(c: Context<AppEnv>, auth: Auth) {
  const principal = c.get("principal");
  if (principal.kind !== "member") throw new Error("Test sends are for members");
  return auth.signInEmail(principal.userId);
}

/**
 * The other people of the Workspace a test can go to: the ones with a proven sign-in email
 * (docs/adr/0086), addresses in lowercase, without the person asking.
 */
async function colleaguesOf(c: Context<AppEnv>, auth: Auth) {
  const own = (await signInEmailOf(c, auth))?.email.toLowerCase();
  const people = await auth.provenPeople(senderOf(c).workspaceId);
  return people
    .map((person) => ({ ...person, email: person.email.toLowerCase() }))
    .filter((person) => person.email !== own);
}

/**
 * Test addresses and test sends (one Template to your sign-in email or one of your confirmed
 * addresses). The editor and the MCP server call the same endpoints.
 */
export function registerTestSendRoutes(app: App, testSends: TestSends, auth: Auth): void {
  app.openapi(listTestAddresses, async (c) =>
    c.json(
      { addresses: await testSends.list(senderOf(c)), people: await colleaguesOf(c, auth) },
      200,
    ),
  );

  app.openapi(addTestAddress, async (c) => {
    try {
      const { address, created } = await testSends.add(senderOf(c), c.req.valid("json").email);
      return created ? c.json(address, 201) : c.json(address, 200);
    } catch (error) {
      if (!(error instanceof TestSendError)) throw error;
      if (error.status === 429) return c.json(rateLimited(c, error), 429);
      if (error.status === 422) return c.json(errorBody(error.code, error.message), 422);
      return c.json(errorBody(error.code, error.message), 502);
    }
  });

  app.openapi(removeTestAddress, async (c) => {
    const removed = await testSends.remove(senderOf(c), c.req.valid("param").addressId);
    if (!removed) return c.json(errorBody("not_found", "You have no such test address"), 404);
    return c.body(null, 204);
  });

  app.openapi(sendTest, async (c) => {
    try {
      const sender = senderOf(c);
      const signInEmail = await signInEmailOf(c, auth);
      const sent = await testSends.send(sender, c.req.valid("json"), signInEmail, (email) =>
        colleaguesOf(c, auth).then((people) => people.some((person) => person.email === email)),
      );
      return c.json(sent, 201);
    } catch (error) {
      if (error instanceof PreviewError) return previewRefused(c, error);
      if (!(error instanceof TestSendError)) throw error;
      return testSendRefused(c, error);
    }
  });

  // The confirmation link opens a page with a Confirm button rather than confirming on GET, so
  // a mail scanner that fetches links can't confirm an address on its owner's behalf.
  app.get(CONFIRM_PATH, async (c) => {
    const { workspace = "", token = "" } = c.req.query();
    const email = await testSends.pending(workspace, token);
    if (!email) return c.html(page(expiredMessage()), 400);
    const name = await testSends.workspaceName(workspace);
    return c.html(
      page(html`
        <h1>Confirm your test address</h1>
        <p>Allow test emails from <strong>${name}</strong> to <strong>${email}</strong>?</p>
        <form method="post"><button type="submit">Confirm</button></form>
        <p class="muted">
          If you didn't ask for this, close this page: nothing is sent until you confirm.
        </p>
      `),
    );
  });

  app.post(CONFIRM_PATH, async (c) => {
    const { workspace = "", token = "" } = c.req.query();
    const email = await testSends.confirm(workspace, token);
    if (!email) return c.html(page(expiredMessage()), 400);
    const name = await testSends.workspaceName(workspace);
    return c.html(
      page(html`
        <h1>Confirmed</h1>
        <p>
          <strong>${email}</strong> can now receive Livery test emails from
          <strong>${name}</strong>. Go back to Livery: the editor shows it within a few seconds.
        </p>
      `),
    );
  });
}

function expiredMessage() {
  return html`
    <h1>This link doesn't work</h1>
    <p class="muted">
      It was already used or is more than 24 hours old. Add the address again to get a new one.
    </p>
  `;
}

/**
 * A page the API serves itself, outside the editor. Styled inline with the editor's tokens
 * (apps/editor/src/index.css): no scripts, no fonts or images to fetch.
 */
export function page(body: ReturnType<typeof html>, title = "Livery test address") {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="referrer" content="no-referrer" />
        <title>${title}</title>
        <style>
          :root {
            color-scheme: light;
            /* The editor's tokens (apps/editor/src/index.css). */
            --background: #ffffff;
            --foreground: #1c2330;
            --muted: #f6f7f9;
            --muted-foreground: #5b6472;
            --primary: #2b4fb8;
            --primary-foreground: #ffffff;
            --border: #e3e6eb;
            --ring: #2b4fb8;
          }
          * {
            box-sizing: border-box;
          }
          body {
            margin: 0;
            min-height: 100vh;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 1.25rem;
            padding: 2rem 1rem;
            background: var(--muted);
            color: var(--foreground);
            font-family:
              system-ui,
              -apple-system,
              "Segoe UI",
              Roboto,
              "Helvetica Neue",
              Arial,
              sans-serif;
            font-size: 15px;
            line-height: 1.5;
            -webkit-font-smoothing: antialiased;
          }
          .wordmark {
            margin: 0;
            font-size: 1rem;
            font-weight: 600;
            letter-spacing: -0.01em;
          }
          main {
            width: 100%;
            max-width: 28rem;
            padding: 2rem;
            background: var(--background);
            border: 1px solid var(--border);
            border-radius: 12px;
            box-shadow: 0 1px 2px oklch(0 0 0 / 0.05);
          }
          h1 {
            margin: 0 0 0.5rem;
            font-size: 1.25rem;
            font-weight: 600;
            line-height: 1.3;
            letter-spacing: -0.01em;
          }
          p {
            margin: 0 0 1rem;
          }
          main > :last-child {
            margin-bottom: 0;
          }
          strong {
            font-weight: 600;
            overflow-wrap: anywhere;
          }
          .muted {
            color: var(--muted-foreground);
            font-size: 0.875rem;
          }
          form {
            margin: 1.5rem 0 1rem;
          }
          button {
            width: 100%;
            padding: 0.625rem 1rem;
            border: 0;
            border-radius: 8px;
            background: var(--primary);
            color: var(--primary-foreground);
            font: inherit;
            font-weight: 500;
            cursor: pointer;
          }
          button:hover {
            background: color-mix(in srgb, var(--primary) 90%, black);
          }
          button:focus-visible {
            outline: 3px solid var(--ring);
            outline-offset: 2px;
          }
        </style>
      </head>
      <body>
        <p class="wordmark">Livery</p>
        <main>${body}</main>
      </body>
    </html>`;
}
