/**
 * The Account's audit log (docs/adr/0073): the writes to an Account itself, which no Workspace's
 * log can hold (`audit_events` is a Workspace's), and each Workspace made in it. `recordWrites`
 * writes them; `GET /v1/accounts/{id}/audit` lists them with a sentence each, in the words a
 * Manager uses (docs/adr/0072).
 */
import {
  languageName,
  type AccountAuditEvent,
  type AccountRole,
  type AuditEvent,
} from "@livery/contract";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Auth } from "./auth/better-auth.ts";
import { BRAND_WORDS, inLanguage } from "./audit-summary.ts";
import { withAccount, type Database } from "./db/client.ts";
import { accountAuditEvents, accountFields, commonTemplates, workspaces } from "./db/schema.ts";

type Body = AuditEvent["body"];

/** One write to record: where, who (the person, and the Account key if one made it), what. */
export interface AccountWrite {
  accountId: string;
  userId: string | null;
  keyId: string | null;
  method: string;
  path: string;
  status: number;
  body: Body;
}

export async function insertAccountAuditEvent(db: Database, write: AccountWrite): Promise<void> {
  await withAccount(db, write.accountId, (tx) => tx.insert(accountAuditEvents).values(write));
}

/** The Account's newest `limit` writes, each with its sentence. */
export async function listAccountAudit(
  db: Database,
  auth: Auth,
  accountId: string,
  limit: number,
): Promise<AccountAuditEvent[]> {
  const { rows, emails, workspaceNames, fieldNames } = await withAccount(
    db,
    accountId,
    async (tx) => {
      const listed = await tx
        .select()
        .from(accountAuditEvents)
        .where(eq(accountAuditEvents.accountId, accountId))
        .orderBy(desc(accountAuditEvents.createdAt), desc(accountAuditEvents.id))
        .limit(limit);
      const ids = [...new Set(listed.flatMap(({ path }) => commonIdOf(path) ?? []))];
      const named = ids.length
        ? await tx
            .select({ id: commonTemplates.id, name: commonTemplates.name })
            .from(commonTemplates)
            .where(and(eq(commonTemplates.accountId, accountId), inArray(commonTemplates.id, ids)))
        : [];
      const places = [...new Set(listed.flatMap(({ body }) => text(body, "workspaceId") ?? []))];
      const workspaceRows = places.length
        ? await tx
            .select({ id: workspaces.id, name: workspaces.name })
            .from(workspaces)
            .where(and(eq(workspaces.accountId, accountId), inArray(workspaces.id, places)))
        : [];
      const keys = [...new Set(listed.flatMap(({ path }) => fieldKeyOf(path) ?? []))];
      const fieldRows = keys.length
        ? await tx
            .select({ key: accountFields.key, name: accountFields.name })
            .from(accountFields)
            .where(and(eq(accountFields.accountId, accountId), inArray(accountFields.key, keys)))
        : [];
      return {
        rows: listed,
        emails: new Map(named.map(({ id, name }) => [id, name])),
        workspaceNames: new Map(workspaceRows.map(({ id, name }) => [id, name])),
        fieldNames: new Map(fieldRows.map(({ key, name }) => [key, name])),
      };
    },
  );
  const people = new Map<string, string>();
  const userIds = rows.flatMap((row) => [
    ...(row.userId ? [row.userId] : []),
    ...(personOf(row.path) ? [personOf(row.path)!] : []),
  ]);
  for (const person of await auth.findPeople([...new Set(userIds)])) {
    people.set(person.userId, person.email);
  }
  return rows.map((row) => ({
    eventId: row.id,
    at: row.createdAt.toISOString(),
    userId: row.userId,
    email: row.userId ? (people.get(row.userId) ?? null) : null,
    keyId: row.keyId,
    method: row.method,
    path: row.path,
    status: row.status,
    body: row.body,
    summary: accountSummary(row, {
      email: (id) => emails.get(id),
      person: (id) => people.get(id),
      workspace: (id) => workspaceNames.get(id),
      field: (key) => fieldNames.get(key),
    }),
  }));
}

const UUID = "[0-9a-f-]{36}";
const ACCOUNT = new RegExp(`^/v1/accounts/${UUID}`);
const COMMON = new RegExp(`^/v1/accounts/${UUID}/common-templates/(${UUID})`);
const PERSON = new RegExp(`^/v1/accounts/${UUID}/people/(${UUID})$`);
const ACCOUNT_ONLY = new RegExp(`^/v1/accounts/${UUID}$`);
const FIELD = new RegExp(`^/v1/accounts/${UUID}/fields/([^/]+)$`);

/** The Account an Account route's path names. */
export function accountOfPath(path: string): string | undefined {
  return ACCOUNT.exec(path)?.[0].slice("/v1/accounts/".length);
}

function commonIdOf(path: string): string | undefined {
  return COMMON.exec(path)?.[1];
}

function personOf(path: string): string | undefined {
  return PERSON.exec(path)?.[1];
}

function fieldKeyOf(path: string): string | undefined {
  return FIELD.exec(path)?.[1];
}

interface Names {
  /** A common email's name, by its ID; none once it's deleted. */
  email(id: string): string | undefined;
  /** A person's sign-in email, by their user ID. */
  person(userId: string): string | undefined;
  /** A Workspace's name, by its ID; none once it's deleted. */
  workspace(id: string): string | undefined;
  /** An Account field's name, by its key; none once it's removed. */
  field(key: string): string | undefined;
}

const ROLE_WORDS: Record<string, string> = {
  manager: "a Manager",
  editor: "an Editor",
  viewer: "a Viewer",
};

const ACCOUNT_ROLE_WORDS: Record<AccountRole, string> = { owner: "an Owner", admin: "an Admin" };

const text = (body: Body, field: string): string | undefined => {
  const value = body?.[field];
  return typeof value === "string" && value !== "" ? value : undefined;
};

/** One kind of write: its method, its path after `/v1/accounts/{id}` and its words. */
type Rule = [
  method: string,
  path: RegExp,
  describe: (match: string[], body: Body, names: Names) => string,
];

const common = (match: string[], names: Names) => {
  const name = names.email(match[1]!);
  return name ? `the common email ${name}` : "a common email";
};

/** The locale a common email's text path may end with: absent for its English. */
const IN_LOCALE = "(?:/([^/]+))?";

const RULES: readonly Rule[] = [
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
    "PATCH",
    new RegExp(`^/people/(${UUID})$`),
    ([, userId], body, names) => {
      const who = names.person(userId!) ?? "someone";
      const role = body?.accountRole;
      return role === "owner" || role === "admin"
        ? `Made ${who} ${ACCOUNT_ROLE_WORDS[role]}`
        : `Took away ${who}'s role in the account`;
    },
  ],
  [
    "DELETE",
    new RegExp(`^/people/(${UUID})$`),
    ([, userId], _, names) => `Removed ${names.person(userId!) ?? "someone"} from the account`,
  ],
  ["PATCH", /^\/sending$/, () => "Changed how the account's workspaces send"],
  ["PUT", /^\/sending\/connection$/, () => "Connected the account's email provider"],
  ["DELETE", /^\/sending\/connection$/, () => "Disconnected the account's email provider"],
  ["POST", /^\/sending\/connection\/test$/, () => "Tested the account's email provider"],
  [
    "PUT",
    /^\/sending\/domain$/,
    (_, body) => {
      const domain = text(body, "fromAddress")?.split("@")[1];
      return domain ? `Added the account's domain ${domain}` : "Added the account's domain";
    },
  ],
  ["POST", /^\/sending\/domain\/check$/, () => "Checked the account's domain"],
  ["DELETE", /^\/sending\/domain$/, () => "Removed the account's domain"],
  ["PUT", /^\/theme\/([^/]+)$/, ([, field]) => `Changed the account brand's ${brandWord(field!)}`],
  [
    "DELETE",
    /^\/theme\/([^/]+)$/,
    ([, field]) => `Cleared the account brand's ${brandWord(field!)}`,
  ],
  ["POST", /^\/images$/, () => "Uploaded an image for the account brand"],
  [
    "POST",
    /^\/common-templates$/,
    (_, body) =>
      text(body, "name") ? `Made the common email ${text(body, "name")!}` : "Made a common email",
  ],
  [
    "POST",
    new RegExp(`^/common-templates/(${UUID})/publish$`),
    (match, _, names) => `Published ${common(match, names)}`,
  ],
  [
    "DELETE",
    new RegExp(`^/common-templates/(${UUID})$`),
    (match, _, names) => `Deleted ${common(match, names)}`,
  ],
  [
    "POST",
    new RegExp(`^/common-templates/(${UUID})/workspaces/[^/]+/retry$`),
    (match, _, names) => `Tried ${common(match, names)} again in a workspace`,
  ],
  [
    "POST",
    new RegExp(`^/common-templates/(${UUID})/test$`),
    (match, _, names) => `Sent a test of ${common(match, names)} to themselves`,
  ],
  // A text's path ends with its locale when it's written in another language than English.
  [
    "*",
    new RegExp(`^/common-templates/(${UUID})/texts/subject${IN_LOCALE}$`),
    (match, _, names) => `Changed the subject of ${common(match, names)}${inLanguage(match[2])}`,
  ],
  [
    "*",
    new RegExp(`^/common-templates/(${UUID})/texts/preheader${IN_LOCALE}$`),
    (match, _, names) =>
      `Changed the preview text of ${common(match, names)}${inLanguage(match[2])}`,
  ],
  [
    "*",
    new RegExp(`^/common-templates/(${UUID})/texts/[^/]+${IN_LOCALE}$`),
    (match, _, names) => `Changed the words of ${common(match, names)}${inLanguage(match[2])}`,
  ],
  [
    "DELETE",
    new RegExp(`^/common-templates/(${UUID})/languages/([^/]+)$`),
    (match, _, names) => `Removed ${languageName(match[2]!)} from ${common(match, names)}`,
  ],
  [
    "PUT",
    new RegExp(`^/common-templates/(${UUID})/design$`),
    (match, _, names) => `Changed the blocks of ${common(match, names)}`,
  ],
  [
    "PUT",
    new RegExp(`^/common-templates/(${UUID})/locks/[^/]+$`),
    (match, _, names) => `Locked a block of ${common(match, names)}, so workspaces can't change it`,
  ],
  [
    "DELETE",
    new RegExp(`^/common-templates/(${UUID})/locks/[^/]+$`),
    (match, _, names) => `Unlocked a block of ${common(match, names)}`,
  ],
  [
    "PUT",
    new RegExp(`^/common-templates/(${UUID})/targets$`),
    (match, body, names) =>
      body?.all === true
        ? `Sent ${common(match, names)} to every workspace`
        : `Changed which workspaces get ${common(match, names)}`,
  ],
  [
    "PUT",
    new RegExp(`^/common-templates/(${UUID})/name$`),
    (_, body) =>
      text(body, "name")
        ? `Renamed a common email to ${text(body, "name")!}`
        : "Renamed a common email",
  ],
  [
    "*",
    new RegExp(`^/common-templates/(${UUID})/`),
    (match, _, names) => `Changed ${common(match, names)}`,
  ],
  [
    "POST",
    /^\/sections$/,
    (_, body) =>
      text(body, "name")
        ? `Saved the section ${text(body, "name")!} for common emails`
        : "Saved a section for common emails",
  ],
  ["PUT", /^\/sections\/[^/]+$/, () => "Changed a section of the common emails"],
  ["DELETE", /^\/sections\/[^/]+$/, () => "Deleted a section of the common emails"],
  ["POST", /^\/starters$/, () => "Saved a template for the account"],
  ["DELETE", /^\/starters\/[^/]+$/, () => "Deleted one of the account's templates"],
  // The embedded editor, removed (docs/adr/0106): the sentences for what's logged already.
  ["POST", /^\/embed-keys$/, () => "Made an embed key"],
  ["POST", /^\/embed-keys\/[^/]+\/revoke$/, () => "Revoked an embed key"],
  ["PATCH", /^\/embed-settings$/, () => "Changed where the editor can be embedded"],
  [
    "POST",
    /^\/fields$/,
    (_, body) =>
      text(body, "name")
        ? `Added the field “${text(body, "name")!}” every email can use`
        : "Added a field every email can use",
  ],
  [
    "PATCH",
    /^\/fields\/([^/]+)$/,
    ([, key], body, names) => {
      // The name it was given, or for a change of its example or type, the name it has now.
      const name = text(body, "name") ?? names.field(key!);
      return name
        ? `Changed the field “${name}” every email can use`
        : "Changed a field every email can use";
    },
  ],
  ["DELETE", /^\/fields\/[^/]+$/, () => "Removed a field every email could use"],
  ["POST", /^\/detail-fields$/, () => "Added a field every workspace fills in"],
  ["DELETE", /^\/detail-fields\/[^/]+$/, () => "Removed a field every workspace fills in"],
];

function brandWord(field: string): string {
  return (BRAND_WORDS as Record<string, string | undefined>)[field] ?? "settings";
}

function accountSummary(row: Pick<AccountWrite, "method" | "path" | "body">, names: Names): string {
  if (row.method === "POST" && row.path === "/v1/workspaces") {
    return text(row.body, "name")
      ? `Made the workspace ${text(row.body, "name")!}`
      : "Made a workspace";
  }
  if (row.path === "/v1/invitations" || row.path.startsWith("/v1/invitations/")) {
    const where = names.workspace(text(row.body, "workspaceId") ?? "") ?? "a workspace";
    if (row.method === "DELETE") return `Cancelled an invitation to ${where}`;
    if (row.path.endsWith("/resend")) return `Sent an invitation to ${where} again`;
    // An Account admin's invitation says so: it gives more than its workspace role.
    const role =
      text(row.body, "accountRole") === "admin"
        ? "an account admin"
        : ROLE_WORDS[text(row.body, "role") ?? ""];
    const who = text(row.body, "email") ?? "someone";
    return role ? `Invited ${who} to ${where} as ${role}` : `Invited ${who} to ${where}`;
  }
  if (row.method === "PATCH" && ACCOUNT_ONLY.test(row.path)) {
    return text(row.body, "name")
      ? `Renamed the account to ${text(row.body, "name")!}`
      : "Renamed the account";
  }
  const rest = row.path.replace(ACCOUNT, "");
  for (const [method, pattern, describe] of RULES) {
    if (method !== "*" && method !== row.method) continue;
    const match = pattern.exec(rest);
    if (match) return describe([...match], row.body, names);
  }
  return "Changed the account's settings";
}
