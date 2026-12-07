import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { WORKSPACE_HEADER } from "@livery/contract";
import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The first of ten ports kept for this checkout's suite (it uses two), from a hash of its path, so checkouts (git
 * worktrees) side by side each get their own: 20000–31999, clear of `pnpm dev`'s 8787 and 5173
 * and below the ephemeral ports macOS and Linux hand out.
 */
const base =
  20_000 +
  (createHash("sha256")
    .update(fileURLToPath(new URL("../../..", import.meta.url)))
    .digest()
    .readUInt32BE(0) %
    1_200) *
    10;
const API_PORT = Number(process.env.LIVERY_E2E_API_PORT ?? base);
const EDITOR_PORT = Number(process.env.LIVERY_E2E_EDITOR_PORT ?? base + 1);
export const apiUrl = `http://localhost:${String(API_PORT)}`;
export const editorUrl = `http://localhost:${String(EDITOR_PORT)}`;
export const ports = { api: API_PORT, editor: EDITOR_PORT };

export interface SeededPerson {
  email: string;
  password: string;
  workspaces: Record<string, string>;
  /** The signed-in session, for `asPerson`. */
  cookie: string;
}

/**
 * Sets up through the real API, as a developer and operator would before opening the editor: a
 * person signs up (which makes their Account and its first Workspace, renamed to the first name
 * here), creates the other Workspaces, pushes Templates and drafts their first Slots. Their
 * sign-in email is proven (`/dev/proven-emails`, as an emailed link would, keeping their
 * password), so they send themselves tests, unless `proven` is false (docs/adr/0071).
 */
export async function seedPerson(
  workspaces: Record<string, { template: string; schema: object; sample: object; slots: object }>,
  { proven = true, askHeardFrom = false }: { proven?: boolean; askHeardFrom?: boolean } = {},
): Promise<SeededPerson> {
  const email = `operator-${randomUUID().slice(0, 8)}@example.test`;
  const password = "correct horse battery staple";
  const signedUp = await call(
    "POST",
    "/v1/auth/sign-up/email",
    {},
    { email, password, name: "Op" },
  );
  const cookie = signedUp.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");
  if (proven) await call("POST", "/dev/proven-emails", {}, { email });

  // Signing up made their Account and its first Workspace: that one takes the first name.
  const listed = await call("GET", "/v1/workspaces", { cookie }, undefined);
  const [first] = (
    (await listed.json()) as { workspaces: { workspaceId: string; accountId: string }[] }
  ).workspaces;
  // "How did you hear about Livery?" is answered, so it isn't on Emails (heard-from.spec.ts
  // asks it).
  if (first && !askHeardFrom) {
    await call(
      "PUT",
      `/v1/accounts/${first.accountId}/heard-from`,
      { cookie },
      { source: "skipped" },
    );
  }
  const ids: Record<string, string> = {};
  for (const [name, { template, schema, sample, slots }] of Object.entries(workspaces)) {
    let workspaceId: string;
    if (first && Object.keys(ids).length === 0) {
      workspaceId = first.workspaceId;
      await call("PATCH", "/v1/workspace", { cookie, [WORKSPACE_HEADER]: workspaceId }, { name });
    } else {
      const created = await call("POST", "/v1/workspaces", { cookie }, { name });
      ({ workspaceId } = (await created.json()) as { workspaceId: string });
    }
    ids[name] = workspaceId;
    const inWorkspace = { cookie, [WORKSPACE_HEADER]: workspaceId };
    await call("PUT", `/v1/templates/${template}`, inWorkspace, { schema, sample });
    for (const [slot, value] of Object.entries(slots)) {
      await call("PUT", `/v1/templates/${template}/slots/${slot}/en-US`, inWorkspace, { value });
    }
  }
  return { email, password, workspaces: ids, cookie };
}

/** Emails `email` a magic link through the API; opening it lands on the editor's `returnTo`. */
async function requestMagicLink(email: string, returnTo = "/"): Promise<string> {
  await call(
    "POST",
    "/v1/auth/sign-in/magic-link",
    {},
    { email, callbackURL: new URL(returnTo, editorUrl).href },
  );
  return linkIn(email, "Sign in to Livery");
}

/**
 * A new person who joins `owner`'s Workspace `name` with `role` through the API: invited, then
 * signed up by a magic link (which verifies the address, as accepting needs). They have no
 * password: sign them in with `signInWithLink`.
 */
export async function joinAs(
  owner: SeededPerson,
  name: string,
  role: "manager" | "editor" | "viewer",
): Promise<{ email: string; cookie: string }> {
  const workspaceId = owner.workspaces[name]!;
  const email = `${role}-${randomUUID().slice(0, 8)}@example.test`;
  const invited = await asPerson(owner, workspaceId, "POST", "/v1/invitations", { email, role });
  const { invitationId } = (await invited.json()) as { invitationId: string };
  const verified = await fetch(await requestMagicLink(email), { redirect: "manual" });
  const cookie = verified.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");
  await call("POST", `/v1/invitations/${invitationId}/accept`, { cookie }, undefined);
  return { email, cookie };
}

/** Signs `email` in with a magic link, as from the sign-in page's "Email me a sign-in link". */
export async function signInWithLink(page: Page, email: string): Promise<void> {
  await page.goto(await requestMagicLink(email));
  await continueInWorkspace(page);
}

/** Signs `person` in through the editor's sign-in form and waits for their Workspace to open. */
export async function signIn(
  page: Page,
  person: { email: string; password: string },
): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in to Livery" })).toBeVisible();
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await continueInWorkspace(page);
}

/**
 * After signing in: with several Workspaces the start page asks first ("Continue in Acme");
 * this continues in the one it offers. Waits for the Workspace to open.
 */
export async function continueInWorkspace(page: Page): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" });
  const proceed = page.getByRole("button", { name: /^Continue in / });
  await expect(nav.or(proceed)).toBeVisible();
  if (await proceed.isVisible()) await proceed.click();
  await expect(nav).toBeVisible();
}

/**
 * Opens an email's own Publish dialog ("Publish Booking confirmed?") from its page, as a Manager
 * does: each email, the Brand and the details publish on their own pages (docs/adr/0053).
 */
export async function openEmailPublish(page: Page, name: string): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: `Publish ${name}?` });
  await expect(publishButton(page)).toBeEnabled();
  await publishButton(page).click();
  await expect(dialog).toBeVisible();
  return dialog;
}

/** An email's, the Brand's or the details' own Publish, in its page's title row. */
export function publishButton(page: Page) {
  return page.getByRole("main").getByRole("button", { name: "Publish", exact: true });
}

/**
 * Publishes every draft, as the CLI's `livery publish` does (the editor publishes each email, the
 * Brand and the details from its own page), as the person signed in on `page`, then opens the
 * page it was called on again. Returns what happened: "Published Version 2", or "Not published:
 * …" with the API's reason.
 */
export async function publish(page: Page): Promise<string> {
  const back = page.url();
  const workspaceId = /^\/w\/([^/]+)/.exec(new URL(back).pathname)?.[1];
  if (workspaceId === undefined) throw new Error(`Not in a Workspace: ${back}`);
  const said = await page.evaluate(
    async ([header, id]) => {
      const response = await fetch("/v1/publish", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", [header]: id },
        body: "{}",
      });
      const body = (await response.json()) as {
        version?: number;
        error?: { message: string };
      };
      return response.ok
        ? `Published Version ${String(body.version)}`
        : `Not published: ${body.error?.message ?? String(response.status)}`;
    },
    [WORKSPACE_HEADER, workspaceId] as const,
  );
  await page.goto(back);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  return said;
}

export interface Mail {
  from: string;
  to: string;
  subject: string;
  text: string;
}

/** What the API "sent" to `address`, oldest first: the e2e API lists its mail at /dev/outbox. */
export async function mailTo(address: string): Promise<Mail[]> {
  const response = await fetch(`${apiUrl}/dev/outbox`);
  const { mail } = (await response.json()) as { mail: Mail[] };
  return mail.filter((m) => m.to === address);
}

/** The link in the newest email to `address` whose subject starts with `subject`. */
export async function linkIn(address: string, subject: string): Promise<string> {
  const mail = (await mailTo(address)).findLast((m) => m.subject.startsWith(subject));
  const link = mail?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`No "${subject}" email with a link was sent to ${address}`);
  return link;
}

/** Calls the API as `person` in one of their Workspaces, for setup a test needs beyond `seedPerson`. */
export async function asPerson(
  person: SeededPerson,
  workspaceId: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  return call(method, path, { cookie: person.cookie, [WORKSPACE_HEADER]: workspaceId }, body);
}

async function call(
  method: string,
  path: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<Response> {
  const response = await fetch(new URL(path, apiUrl), {
    method,
    headers: { "content-type": "application/json", origin: apiUrl, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(
      `${method} ${path} failed with ${String(response.status)}: ${await response.text()}`,
    );
  }
  return response;
}
