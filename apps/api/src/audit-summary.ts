import {
  DEFAULT_LOCALE,
  PLAIN_TEXT_SLOT,
  languageName,
  templateKeyInWords,
  type AuditEvent,
  type Role,
  type ThemeField,
} from "@livery/contract";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { auditEvents, templates } from "./db/schema.ts";

/**
 * What an audited write did, in the words a Manager uses (docs/adr/0072): "Changed Welcome's
 * subject", "Published Welcome", "Made a send key". An email is named by its name, never its key,
 * and no sentence names a path, an element's ID or a developer's word; the request itself stays
 * on the entry for developers.
 */

type Body = AuditEvent["body"];
type Row = Pick<AuditEvent, "method" | "path" | "body"> & { at: Date };

/** What the sentences need beyond the write itself. */
interface Names {
  /** An email's name, by its key. */
  email(key: string): string;
  /** Whether a push of an email made it: no push of it before, or none since it was deleted. */
  made: boolean;
}

/** One kind of write: its method, its path (`/v1` left off) and its words. */
type Rule = [
  method: string,
  path: RegExp,
  describe: (match: string[], body: Body, names: Names) => string,
];

export const BRAND_WORDS: Record<ThemeField, string> = {
  logoUrl: "logo",
  headerImageUrl: "header image",
  primaryColor: "primary colour",
  backgroundColor: "background colour",
  cardColor: "card colour",
  emailWidth: "email width",
  cardRadius: "card corners",
  cardBorderWidth: "card border",
  cardBorderColor: "card border colour",
  cardPadding: "card padding",
  cardMargin: "space above and below the card",
  textColor: "text colour",
  linkColor: "link colour",
  linkUnderline: "link underline",
  fontFamily: "font",
  footer: "footer",
  senderName: "sender name",
  senderAddress: "sender address",
  replyTo: "reply-to address",
  timeZone: "time zone",
};

const ROLE_WORDS: Record<Role, string> = {
  manager: "a Manager",
  editor: "an Editor",
  viewer: "a Viewer",
};

const text = (body: Body, field: string): string | undefined => {
  const value = body?.[field];
  return typeof value === "string" && value !== "" ? value : undefined;
};

const brand = (field = "") => `the Brand's ${BRAND_WORDS[field as ThemeField] ?? "look"}`;

/** "Welcome's subject", "Welcome's text": what a text of an email is, by its Slot's name. */
function emailText(name: string, slot = "", locale = DEFAULT_LOCALE): string {
  const what =
    slot === "subject"
      ? "subject"
      : slot === "preheader"
        ? "preview text"
        : slot === PLAIN_TEXT_SLOT
          ? "plain-text version"
          : "text";
  return `${name}'s ${what}${inLanguage(locale)}`;
}

/** " (French)" after a text written in another language than English, which goes unsaid. */
export function inLanguage(locale = DEFAULT_LOCALE): string {
  return locale === DEFAULT_LOCALE ? "" : ` (${languageName(locale)})`;
}

/** "Welcome", "Welcome and Receipt", "the Brand": the parts a publish or a request took. */
function parts(only: unknown, names: Names): string {
  if (typeof only !== "object" || only === null) return "every change";
  const selection = only as {
    templates?: unknown;
    theme?: unknown;
    details?: unknown;
    layout?: unknown;
  };
  const named = [
    ...(Array.isArray(selection.templates) ? selection.templates : [])
      .filter((key): key is string => typeof key === "string")
      .map((key) => names.email(key)),
    ...(selection.theme === true ? ["the Brand"] : []),
    ...(selection.details === true ? ["the workspace's fields"] : []),
    ...(selection.layout === true ? ["the code around every email"] : []),
  ];
  if (named.length === 0) return "every change";
  if (named.length === 1) return named[0]!;
  return `${named.slice(0, -1).join(", ")} and ${named.at(-1)!}`;
}

const TEMPLATE = "templates/([^/]+)";
const SLOT = `${TEMPLATE}/slots/([^/]+)/([^/]+)`;

/**
 * The first matching rule wins; a write no rule knows says only that something changed. An
 * `embed/` path is the embedded editor's, removed (docs/adr/0106): the sentences stay for what's
 * logged already.
 */
const RULES: Rule[] = [
  ["POST", /^\/(?:embed\/)?publish$/, (_, body, names) => `Published ${parts(body?.only, names)}`],
  [
    "POST",
    /^\/versions\/(\d+)\/rollback$/,
    ([, n], body, names) =>
      body?.only === undefined
        ? `Went back to version ${n ?? ""}`
        : `Went back to version ${n ?? ""} of ${parts(body.only, names)}`,
  ],
  [
    "POST",
    new RegExp(`^/${TEMPLATE}/discard$`),
    ([, key], _, names) => `Discarded the changes to ${names.email(key!)}`,
  ],
  // Who it went to stays out of the audit log; Sent has them for 30 days.
  ["POST", new RegExp(`^/${TEMPLATE}/send$`), ([, key], _, names) => `Sent ${names.email(key!)}`],
  [
    "PUT",
    new RegExp(`^/(?:embed/)?${SLOT}$`),
    ([, key, slot, locale], _, names) => `Changed ${emailText(names.email(key!), slot, locale)}`,
  ],
  [
    "DELETE",
    new RegExp(`^/(?:embed/)?${SLOT}$`),
    // A removed block's text goes with it (a design write lists those as entries of their own).
    ([, key, slot, locale], _, names) =>
      slot === "subject" || slot === "preheader"
        ? `Cleared ${emailText(names.email(key!), slot, locale)}`
        : `Removed text from ${names.email(key!)}${inLanguage(locale)}`,
  ],
  [
    "PUT",
    new RegExp(`^/(?:embed/)?${TEMPLATE}/body-design$`),
    ([, key], _, names) => `Changed ${names.email(key!)}'s design`,
  ],
  [
    "DELETE",
    new RegExp(`^/(?:embed/)?${TEMPLATE}/body-design$`),
    ([, key], _, names) => `Removed ${names.email(key!)}'s design`,
  ],
  ["PUT", new RegExp(`^/${TEMPLATE}/name$`), ([, key], _, names) => `Renamed ${names.email(key!)}`],
  [
    "PUT",
    new RegExp(`^/${TEMPLATE}/critical$`),
    ([, key], body, names) =>
      body?.critical === false
        ? `Let automated tools publish ${names.email(key!)} again`
        : `Made ${names.email(key!)} an email only people publish`,
  ],
  [
    "POST",
    new RegExp(`^/${TEMPLATE}/common/use$`),
    ([, key], _, names) => `Went back to the account's ${names.email(key!)}`,
  ],
  [
    "POST",
    new RegExp(`^/${TEMPLATE}/common/keep$`),
    ([, key], _, names) => `Kept this workspace's own ${names.email(key!)}`,
  ],
  [
    "PUT",
    new RegExp(`^/${TEMPLATE}$`),
    ([, key], _, names) =>
      names.made
        ? `Created the email ${names.email(key!)}`
        : `Changed ${names.email(key!)}'s fields`,
  ],
  [
    "DELETE",
    new RegExp(`^/${TEMPLATE}$`),
    ([, key], _, names) => `Deleted the email ${names.email(key!)}`,
  ],
  ["PUT", /^\/(?:embed\/)?theme\/([^/]+)$/, ([, field]) => `Changed ${brand(field)}`],
  ["DELETE", /^\/(?:embed\/)?theme\/([^/]+)$/, ([, field]) => `Removed ${brand(field)}`],
  // Brand from your website, removed (docs/adr/0080): the sentence for what's logged already.
  ["POST", /^\/theme\/from-website$/, () => "Took the Brand from a website"],
  ["PUT", /^\/layout$/, () => "Changed the code around every email"],
  ["PUT", /^\/layout\/slots\/[^/]+\/[^/]+$/, () => "Changed text every email shares"],
  ["DELETE", /^\/layout\/slots\/[^/]+\/[^/]+$/, () => "Cleared text every email shares"],
  ["PATCH", /^\/details$/, () => "Changed the workspace's fields"],
  [
    "PATCH",
    /^\/workspace$/,
    (_, body) =>
      text(body, "name")
        ? `Renamed the workspace to ${text(body, "name")!}`
        : "Renamed the workspace",
  ],
  ["POST", /^\/(?:embed\/)?images$/, () => "Uploaded an image"],
  [
    "POST",
    /^\/(?:embed\/)?test-sends$/,
    (_, body, names) =>
      text(body, "template")
        ? `Sent a test of ${names.email(text(body, "template")!)}`
        : "Sent a test",
  ],
  ["POST", /^\/test-addresses$/, () => "Added a test address"],
  ["DELETE", /^\/test-addresses\/[^/]+$/, () => "Removed a test address"],
  [
    "POST",
    /^\/keys$/,
    (_, body) => {
      const kind = text(body, "kind") === "send" ? "send key" : "developer key";
      return text(body, "name") ? `Made a ${kind}, ${text(body, "name")!}` : `Made a ${kind}`;
    },
  ],
  ["POST", /^\/keys\/[^/]+\/rotate$/, () => "Replaced a key with a new one"],
  ["DELETE", /^\/keys\/[^/]+$/, () => "Deleted a key"],
  [
    "POST",
    /^\/invitations$/,
    (_, body) =>
      `Invited ${text(body, "email") ?? "someone"} as ${ROLE_WORDS[text(body, "role") as Role] ?? "a Member"}`,
  ],
  ["POST", /^\/invitations\/[^/]+\/(accept|join)$/, () => "Joined the workspace"],
  ["POST", /^\/invitations\/[^/]+\/resend$/, () => "Sent an invitation again"],
  ["DELETE", /^\/invitations\/[^/]+$/, () => "Cancelled an invitation"],
  [
    "PATCH",
    /^\/members\/[^/]+$/,
    (_, body) => `Made someone ${ROLE_WORDS[text(body, "role") as Role] ?? "something else"}`,
  ],
  ["DELETE", /^\/members\/[^/]+$/, () => "Removed someone from the workspace"],
  [
    "PATCH",
    /^\/settings$/,
    (_, body) =>
      body?.agentsMayPublish === true
        ? "Let AI assistants and scripts publish"
        : body?.agentsMayPublish === false
          ? "Stopped AI assistants and scripts publishing"
          : "Changed the workspace settings",
  ],
  [
    "POST",
    /^\/publish-requests$/,
    (_, body, names) => `Asked to publish ${parts(body?.only, names)}`,
  ],
  ["POST", /^\/publish-requests\/[^/]+\/approve$/, () => "Approved a request to publish"],
  [
    "POST",
    /^\/publish-requests\/[^/]+\/reject$/,
    (_, body) =>
      body?.discardChanges === true
        ? "Turned down a request to publish, and discarded its changes"
        : "Turned down a request to publish",
  ],
  [
    "POST",
    /^\/sections$/,
    (_, body) =>
      text(body, "name") ? `Saved the section ${text(body, "name")!}` : "Saved a section",
  ],
  [
    "PUT",
    /^\/sections\/[^/]+$/,
    (_, body) =>
      text(body, "name") ? `Changed the section ${text(body, "name")!}` : "Changed a section",
  ],
  ["DELETE", /^\/sections\/[^/]+$/, () => "Deleted a section"],
  [
    "POST",
    /^\/starters$/,
    (_, body, names) =>
      `Saved ${text(body, "template") ? names.email(text(body, "template")!) : "an email"} as a template${text(body, "name") ? `, ${text(body, "name")!}` : ""}`,
  ],
  ["DELETE", /^\/starters\/[^/]+$/, () => "Deleted a template"],
  ["PATCH", /^\/sending$/, () => "Changed how this workspace sends"],
  ["PUT", /^\/sending\/connection$/, () => "Connected an email provider"],
  ["DELETE", /^\/sending\/connection$/, () => "Disconnected the email provider"],
  ["POST", /^\/sending\/connection\/test$/, () => "Tested the email provider"],
  [
    "PUT",
    /^\/sending\/domain$/,
    (_, body) =>
      text(body, "domain") ? `Added the domain ${text(body, "domain")!}` : "Added a domain",
  ],
  ["POST", /^\/sending\/domain\/check$/, () => "Checked the domain"],
  ["DELETE", /^\/sending\/domain$/, () => "Removed the domain"],
  ["DELETE", /^\/connected-assistants\/[^/]+$/, () => "Disconnected an AI assistant"],
  ["PATCH", /^\/notification-settings$/, () => "Changed their notification emails"],
];

/** The rule a write matches, with its path's parts decoded. */
function matching(row: Pick<Row, "method" | "path">): [Rule, string[]] | undefined {
  const path = row.path.replace(/^\/v1/, "").split("?")[0] ?? "";
  for (const rule of RULES) {
    if (rule[0] !== row.method) continue;
    const match = rule[1].exec(path);
    if (match) return [rule, [...match].map((part) => safeDecode(part))];
  }
  return undefined;
}

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** The key of the email a write is about, from its path or its body. */
function emailOf(row: Pick<Row, "path" | "body">): string[] {
  const path = row.path.replace(/^\/v1(\/embed)?/, "");
  const keys = [/^\/templates\/([^/]+)/.exec(path)?.[1]].map((key) => key && safeDecode(key));
  const only = row.body?.only as { templates?: unknown } | undefined;
  if (Array.isArray(only?.templates)) keys.push(...(only.templates as string[]));
  const template = text(row.body, "template");
  return [...keys, template].filter((key): key is string => typeof key === "string");
}

const PUSH = /^\/v1\/templates\/[^/]+$/;

/**
 * Each listed write's sentence, in order. Emails are named as they are now, or, deleted, by the
 * last name the log saw them given; a push is "Created" when the log has no earlier push of that
 * email, or none since its delete.
 */
export async function auditSummaries(
  tx: WorkspaceTx,
  workspaceId: string,
  rows: readonly Row[],
): Promise<string[]> {
  const keys = [...new Set(rows.flatMap(emailOf))];
  const named = new Map<string, string>();
  if (keys.length > 0) {
    const found = await tx
      .select({ key: templates.key, name: templates.name })
      .from(templates)
      .where(and(eq(templates.workspaceId, workspaceId), inArray(templates.key, keys)));
    for (const { key, name } of found) named.set(key, name ?? templateKeyInWords(key));
    const gone = keys.filter((key) => !named.has(key));
    if (gone.length > 0) {
      const given = await tx
        .select({ path: auditEvents.path, name: sql<string>`${auditEvents.body}->>'name'` })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.workspaceId, workspaceId),
            eq(auditEvents.method, "PUT"),
            inArray(
              auditEvents.path,
              gone.flatMap((key) => [pushPath(key), `${pushPath(key)}/name`]),
            ),
            sql`${auditEvents.body}->>'name' is not null`,
          ),
        )
        .orderBy(auditEvents.createdAt);
      // Oldest first, so the newest name is the one kept.
      for (const { path, name } of given) {
        const key = safeDecode(path.replace(/^\/v1\/templates\//, "").replace(/\/name$/, ""));
        named.set(key, name);
      }
    }
  }
  const pushes = rows.filter((row) => row.method === "PUT" && PUSH.test(row.path));
  const history =
    pushes.length > 0
      ? await tx
          .select({ method: auditEvents.method, path: auditEvents.path, at: auditEvents.createdAt })
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.workspaceId, workspaceId),
              inArray(auditEvents.path, [...new Set(pushes.map((row) => row.path))]),
              or(eq(auditEvents.method, "PUT"), eq(auditEvents.method, "DELETE")),
            ),
          )
      : [];
  const email = (key: string) => named.get(key) ?? templateKeyInWords(key);
  return rows.map((row) => {
    const found = matching(row);
    if (!found) return "Changed something in this workspace";
    const [[, , describe], match] = found;
    const before = history
      .filter((other) => other.path === row.path && other.at < row.at)
      .toSorted((a, b) => b.at.getTime() - a.at.getTime())[0];
    const made = row.body?.starter !== undefined || !before || before.method === "DELETE";
    return describe(match, row.body, { email, made });
  });
}

function pushPath(key: string): string {
  return `/v1/templates/${encodeURIComponent(key)}`;
}
