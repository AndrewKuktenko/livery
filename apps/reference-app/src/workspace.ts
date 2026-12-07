/**
 * Stayline as its operator would set it up in the editor, made through the real API instead: one
 * Account with a Workspace per property (Metro Suites, Harbor Lodge, Seaside Inn), each with its
 * own Brand (Theme), details and emails, and a common "Booking confirmed" the Account designs
 * once for all three (docs/adr/0060), its legal footer Locked (docs/adr/0067).
 *
 * Every email is a design that owns the whole email in the default Layout: the logo, the text
 * and a footer reading the property's details (`workspace.*`, docs/adr/0049, 0056). Templates
 * are pushed with `livery push` and an Account developer key naming each Workspace; the app sends
 * with an Account send key, one SDK per Workspace. The operator, signed in, publishes (a key is
 * an agent's, and agents don't publish by default). Each property's manager would be invited to
 * its Workspace and edit its emails in Livery's dashboard (docs/adr/0106).
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { bookingConfirmed } from "./common.templates.ts";

/** How the reference app reaches a Livery API, and who sets Stayline up there. */
export interface LiveryApi {
  baseUrl: string;
  fetch: typeof fetch;
  /** An Owner of the Account Stayline's Workspaces go in, signing in with a password. */
  operator: { email: string; password: string };
}

/**
 * Stayline's properties, each a Workspace of its Account. `locale` is what their guests read.
 */
export const PROPERTIES = [
  {
    slug: "metro-suites",
    name: "Metro Suites",
    locale: "fr-CA",
    theme: {
      senderName: "Metro Suites",
      senderAddress: "bonjour@metro-suites.example",
      primaryColor: "#0f766e",
    },
    logo: "stayline.png",
    details: {
      address: "500 rue Sainte-Catherine, Montréal",
      phone: "+1 514 555 0103",
      email: "bonjour@metro-suites.example",
      website: "https://metro-suites.example",
    },
  },
  {
    slug: "harbor-lodge",
    name: "Harbor Lodge",
    locale: "en-GB",
    theme: {
      senderName: "Harbor Lodge",
      senderAddress: "frontdesk@harbor-lodge.example",
      primaryColor: "#b45309",
    },
    logo: "stayline.png",
    details: {
      address: "2 Quay Road, Falmouth",
      phone: "+44 1326 555 102",
      email: "frontdesk@harbor-lodge.example",
      website: "https://harbor-lodge.example",
    },
  },
  {
    slug: "seaside-inn",
    name: "Seaside Inn",
    locale: "en-US",
    theme: {
      senderName: "Seaside Inn",
      senderAddress: "stay@seaside-inn.example",
      primaryColor: "#0369a1",
    },
    logo: "seaside-inn.png",
    details: {
      address: "14 Beach Drive, Santa Cruz",
      phone: "+1 831 555 0101",
      email: "stay@seaside-inn.example",
      website: "https://seaside-inn.example",
    },
  },
] as const;

export type PropertySlug = (typeof PROPERTIES)[number]["slug"];

/** What every property's Brand shares. */
const SHARED_THEME = { replyTo: "support@stayline.example" };

/** The footer every Stayline email ends with: the property's own details. */
const FOOTER =
  "<p>{{ workspace.name }} · {{ workspace.address }} · {{ workspace.phone }}</p><p>You get this email about a stay you booked with Stayline.</p>";

const SIDE = "0px 32px";

/** A whole email as Stayline designs it: the logo, the message and the footer, all Elements. */
function design(...message: object[]) {
  return {
    version: 1,
    elements: [
      {
        id: "el_logo",
        type: "logo",
        width: 120,
        style: { backgroundColor: "#ffffff", align: "left", padding: "32px 32px 8px" },
      },
      ...message,
      {
        id: "el_footer",
        type: "text",
        style: { color: "#6b7280", fontSize: 12, lineHeight: 18, padding: "24px 32px 32px" },
      },
    ],
  };
}

const textElement = (id: string) => ({
  id,
  type: "text",
  style: { fontSize: 16, lineHeight: 26, padding: SIDE },
});

type Copy = Record<string, Record<string, string>>;

/** A property's own emails: the design, and its copy (Slot → locale → Liquid). */
const OWN_EMAILS: Record<string, { design: object; copy: Copy }> = {
  "guest.welcome": {
    design: design(textElement("el_body")),
    copy: {
      preheader: { "en-US": "Your guest profile is ready." },
      subject: {
        "en-US": "Welcome to {{ workspace.name }}, {{ firstName }}",
        fr: "Bienvenue au {{ workspace.name }}, {{ firstName }}",
      },
      "el_body.text": {
        "en-US":
          '<p>Hi {{ firstName }}, your guest profile is ready.</p><p><a href="{{ signInUrl }}">Sign in</a> to see your bookings.</p>',
        fr: '<p>Bonjour {{ firstName }}, votre profil est prêt.</p><p><a href="{{ signInUrl }}">Connectez-vous</a> pour voir vos réservations.</p>',
      },
    },
  },
  "password.reset": {
    design: design(textElement("el_body")),
    copy: {
      preheader: { "en-US": "Choose a new password in a few clicks." },
      subject: { "en-US": "Reset your password", fr: "Réinitialisez votre mot de passe" },
      "el_body.text": {
        "en-US":
          '<p>Hi {{ firstName }}, use <a href="{{ resetUrl }}">this link</a> to choose a new password. It expires in {{ expiresInMinutes }} minutes.</p>',
        fr: '<p>Bonjour {{ firstName }}, utilisez <a href="{{ resetUrl }}">ce lien</a> pour choisir un nouveau mot de passe. Il expire dans {{ expiresInMinutes }} minutes.</p>',
      },
    },
  },
  "booking.cancelled": {
    design: design(textElement("el_body")),
    copy: {
      preheader: { "en-US": "Your refund is on its way." },
      subject: {
        "en-US": "Booking {{ reference }} was cancelled",
        fr: "Réservation {{ reference }} annulée",
      },
      "el_body.text": {
        "en-US":
          "<p>Hi {{ firstName }}, booking {{ reference }} is cancelled. We have refunded {{ refund }}.</p>",
        fr: "<p>Bonjour {{ firstName }}, la réservation {{ reference }} est annulée. Nous avons remboursé {{ refund }}.</p>",
      },
    },
  },
  "invoice.paid": {
    design: design(textElement("el_body")),
    copy: {
      preheader: { "en-US": "Thank you: your payment arrived." },
      subject: {
        "en-US": "Invoice {{ invoiceNumber }} is paid",
        fr: "Facture {{ invoiceNumber }} payée",
      },
      "el_body.text": {
        "en-US":
          "<p>Hi {{ firstName }}, we received {{ amount }} on {{ paidOn }} for invoice {{ invoiceNumber }}. Thank you.</p>",
        fr: "<p>Bonjour {{ firstName }}, nous avons reçu {{ amount }} le {{ paidOn }} pour la facture {{ invoiceNumber }}. Merci.</p>",
      },
    },
  },
};

/** Only Metro Suites' guests read French: the other properties write English only. */
const FRENCH: ReadonlySet<PropertySlug> = new Set(["metro-suites"]);

/** The common email's design and copy, which the Account writes once for every property. */
const BOOKING_CONFIRMED = {
  design: design(textElement("el_body")),
  copy: {
    subject: "Booking {{ reference }} is confirmed",
    "el_body.text":
      "<p>Hi {{ firstName }}, we look forward to seeing you on {{ checkIn }} for {{ nights }} nights.</p>",
    "el_footer.text": FOOTER,
  },
  /**
   * Its French, which the Account writes once too: every property's copy gets it, and Metro
   * Suites' guests read it. The footer has none, so it reaches them in English.
   */
  french: {
    subject: "Réservation {{ reference }} confirmée",
    "el_body.text":
      "<p>Bonjour {{ firstName }}, nous avons hâte de vous accueillir le {{ checkIn }} pour {{ nights }} nuits.</p>",
  },
  /** The legal footer: no property changes it, even in a version of its own. */
  locked: ["el_footer"],
};

const TEMPLATES_FILE = fileURLToPath(new URL("./livery.templates.ts", import.meta.url));

export interface SeedOptions {
  /**
   * Added to each Workspace's slug (`seaside-inn-<suffix>`), so one Account can hold Stayline
   * more than once, as the staging smoke's does after each run.
   */
  slugSuffix?: string;
  /**
   * Writes the common Booking confirmed in French beside its English, as Stayline's own run does
   * (`runScenario`): every property's copy then has a second language. Left out, the common
   * email is in English alone, as the editor's browser tests that open Stayline expect it.
   */
  commonInFrench?: boolean;
}

/** One of Stayline's Workspaces, as the seed made it. */
export interface StaylineWorkspace {
  workspaceId: string;
  /** Its slug: the property's, with `slugSuffix` if one was given. */
  slug: string;
  name: string;
}

export interface Stayline {
  accountId: string;
  /** Each property's Workspace, by slug. */
  workspaces: Record<PropertySlug, StaylineWorkspace>;
  /** The Account developer key the seed pushed with (`livery push --workspace`). */
  developerKey: string;
  /** The Account send key Stayline's app sends with, naming a Workspace per SDK. */
  sendKey: string;
  /** The common Booking confirmed's key, the same in every Workspace. */
  commonTemplate: string;
}

/**
 * Sets Stayline up in the operator's Account: its Workspaces, keys, emails, Brands and details,
 * a publish of each, and the common Booking confirmed published to all of them.
 */
export async function seedStayline(api: LiveryApi, options: SeedOptions = {}): Promise<Stayline> {
  const cookie = await sessionCookie(api, api.operator);
  const person = caller(api, { cookie });
  const { accounts } = (await person("GET", "/v1/accounts")) as {
    accounts: { accountId: string; role: string }[];
  };
  const account = accounts.find((a) => a.role === "owner") ?? accounts[0];
  if (!account) throw new Error("The operator isn't an Owner or Admin of any Account");
  const { accountId } = account;
  const inAccount = (method: string, path: string, body?: unknown) =>
    person(method, `/v1/accounts/${accountId}${path}`, body);

  const workspaces = {} as Record<PropertySlug, StaylineWorkspace>;
  for (const { slug: property, name } of PROPERTIES) {
    const slug = options.slugSuffix ? `${property}-${options.slugSuffix}` : property;
    const { workspaceId } = (await person("POST", "/v1/workspaces", {
      name,
      slug,
      accountId,
    })) as { workspaceId: string };
    workspaces[property] = { workspaceId, slug, name };
  }

  const key = async (kind: "developer" | "send", name: string) =>
    ((await inAccount("POST", "/keys", { kind, name })) as { key: string }).key;
  const developerKey = await key("developer", "Stayline CLI");
  const sendKey = await key("send", "Stayline app");

  for (const property of PROPERTIES) {
    const { workspaceId, slug } = workspaces[property.slug];
    await pushTemplates(api, developerKey, slug);
    const agent = caller(api, {
      authorization: `Bearer ${developerKey}`,
      "livery-workspace": workspaceId,
    });
    for (const [field, value] of Object.entries({ ...SHARED_THEME, ...property.theme })) {
      await agent("PUT", `/v1/theme/${field}`, { value });
    }
    const logoUrl = await uploadImage(api, developerKey, workspaceId, property.logo);
    await agent("PUT", "/v1/theme/logoUrl", { value: logoUrl });
    for (const [template, { design: body, copy }] of Object.entries(OWN_EMAILS)) {
      await agent("PUT", `/v1/templates/${template}/body-design`, { design: body });
      const slots: Copy = { ...copy, "el_footer.text": { "en-US": FOOTER } };
      for (const [slot, locales] of Object.entries(slots)) {
        for (const [locale, value] of Object.entries(locales)) {
          if (locale !== "en-US" && !FRENCH.has(property.slug)) continue;
          await agent("PUT", `/v1/templates/${template}/slots/${slot}/${locale}`, { value });
        }
      }
    }

    const operator = caller(api, { cookie, "livery-workspace": workspaceId });
    await operator("PATCH", "/v1/details", { values: property.details });
    await operator("PUT", "/v1/templates/password.reset/critical", { critical: true });
    await operator("POST", "/v1/publish");
  }

  const commonTemplate = await publishBookingConfirmed(
    api,
    cookie,
    accountId,
    workspaces,
    options.commonInFrench === true,
  );
  return { accountId, workspaces, developerKey, sendKey, commonTemplate };
}

/**
 * The common Booking confirmed: written in one property as the Account's template (so it has
 * the payload's personal details), made the Account's common email from it, its footer Locked,
 * written in French beside its English where `inFrench`, and published to every Workspace.
 * Resolves once each Workspace uses it.
 */
async function publishBookingConfirmed(
  api: LiveryApi,
  cookie: string,
  accountId: string,
  workspaces: Record<PropertySlug, StaylineWorkspace>,
  inFrench: boolean,
): Promise<string> {
  const draft = "stayline.booking";
  const first = caller(api, { cookie, "livery-workspace": workspaces["metro-suites"].workspaceId });
  await first("PUT", `/v1/templates/${draft}`, {
    schema: bookingConfirmed.schema["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
    sample: bookingConfirmed.sample,
    // Made as an email in the editor would be, so it can be deleted once it's a Starter.
    source: "editor",
  });
  await first("PUT", `/v1/templates/${draft}/body-design`, { design: BOOKING_CONFIRMED.design });
  for (const [slot, value] of Object.entries(BOOKING_CONFIRMED.copy)) {
    await first("PUT", `/v1/templates/${draft}/slots/${slot}/en-US`, { value });
  }
  const starter = (await first("POST", "/v1/starters", {
    name: "Booking confirmed",
    template: draft,
    forAllWorkspaces: true,
  })) as { id: string };
  await first("DELETE", `/v1/templates/${draft}`);

  const account = (method: string, path: string, body?: unknown) =>
    caller(api, { cookie })(method, `/v1/accounts/${accountId}/common-templates${path}`, body);
  const common = (await account("POST", "", {
    name: "Booking confirmed",
    starter: starter.id,
  })) as {
    id: string;
    key: string;
  };
  for (const elementId of BOOKING_CONFIRMED.locked) {
    await account("PUT", `/${common.id}/locks/${elementId}`);
  }
  for (const [slot, value] of Object.entries(inFrench ? BOOKING_CONFIRMED.french : {})) {
    await account("PUT", `/${common.id}/texts/${slot}/fr`, { value });
  }
  await account("POST", `/${common.id}/publish`);
  const expected = Object.keys(workspaces).length;
  for (let attempt = 0; ; attempt++) {
    const { workspaces: states } = (await account("GET", `/${common.id}/workspaces`)) as {
      workspaces: { state: string; error: string | null }[];
    };
    const failed = states.find((s) => s.state === "failed");
    if (failed) throw new Error(`Publishing Booking confirmed failed: ${failed.error}`);
    if (states.filter((s) => s.state === "using").length >= expected) return common.key;
    if (attempt > 100) throw new Error(`Booking confirmed didn't reach every Workspace`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Signs `person` in through the email and password sign-in; returns their session cookie. */
export async function sessionCookie(
  livery: Pick<LiveryApi, "baseUrl" | "fetch">,
  { email, password }: { email: string; password: string },
): Promise<string> {
  const response = await livery.fetch(new URL("/v1/auth/sign-in/email", livery.baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json", origin: livery.baseUrl },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok)
    throw new Error(`Sign-in returned ${response.status}: ${await response.text()}`);
  return response.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");
}

/** `livery push`, as a developer runs it: the real CLI program, an Account developer key. */
async function pushTemplates(api: LiveryApi, key: string, workspace: string): Promise<void> {
  let stderr = "";
  const exitCode = await runCli(["push", "--file", TEMPLATES_FILE, "--workspace", workspace], {
    env: { LIVERY_API_KEY: key, LIVERY_API_URL: api.baseUrl },
    fetch: api.fetch,
    stdout: { write: () => true },
    stderr: { write: (chunk: string) => void (stderr += chunk) },
  });
  if (exitCode !== 0) throw new Error(`livery push failed: ${stderr.trim()}`);
}

/** Uploads an image from `assets/` as the Brand page's upload button does; returns its URL. */
async function uploadImage(
  api: LiveryApi,
  key: string,
  workspaceId: string,
  file: string,
): Promise<string> {
  const form = new FormData();
  const bytes = await readFile(new URL(`../assets/${file}`, import.meta.url));
  form.set("file", new File([bytes], file, { type: "image/png" }));
  const response = await api.fetch(new URL("/v1/images", api.baseUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "livery-workspace": workspaceId },
    body: form,
  });
  if (!response.ok) {
    throw new Error(`Uploading ${file} returned ${response.status}: ${await response.text()}`);
  }
  return ((await response.json()) as { url: string }).url;
}

/** Sends one request with `headers` (a key or a session); any non-2xx response throws. */
export function caller(api: Pick<LiveryApi, "baseUrl" | "fetch">, headers: Record<string, string>) {
  return async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const response = await api.fetch(new URL(path, api.baseUrl), {
      method,
      headers: {
        ...headers,
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(headers.cookie && { origin: api.baseUrl }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} returned ${response.status}: ${text}`);
    return text ? JSON.parse(text) : undefined;
  };
}
