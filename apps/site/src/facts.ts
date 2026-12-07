/**
 * The facts more than one page states: addresses, the licence and the hosted service's limits
 * (what the product enforces, ADR 0054 and 0116).
 */

export const ORIGIN = "https://liverymail.com";
/** The editor, where people sign up and sign in. */
export const APP = "https://app.liverymail.com";
export const SIGN_UP = `${APP}/sign-up`;
export const SIGN_IN = `${APP}/sign-in`;
export const MCP_URL = `${APP}/mcp`;
export const SUPPORT_EMAIL = "support@liverymail.com";
/** Who builds and runs Livery, as the About page and the site's structured data name them. */
export const FOUNDER = "Andriy Kuktenko";
/** The founder's own profile, so a buyer can check who that is. */
export const FOUNDER_LINKEDIN = "https://www.linkedin.com/in/andrew-kuktenko/";

/** The repository: the code, issues and pull requests. */
export const GITHUB = "https://github.com/AndrewKuktenko/livery";
export const GITHUB_SPONSORS = "https://github.com/sponsors/AndrewKuktenko";
export const LICENSE_NAME = "AGPL-3.0";
export const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.html";

/**
 * What Livery is, in one sentence. It is said the same way wherever a search engine or an
 * assistant looks for a definition (structured data, llms.txt, each page's Markdown twin), so
 * they all quote one.
 */
export const ONE_LINE =
  "Livery is a free, open-source, multi-tenant editor for transactional email templates: each business a platform serves designs its own emails in its own Workspace, with its own logo, colours and sender.";
export const NPM = "https://www.npmjs.com/package";

/**
 * Livery is free and open source. The hosted service at app.liverymail.com is free within these
 * limits (the contract's `FREE_PLAN`, which `scripts/test/prices.test.ts` holds this to); a
 * self-hosted Livery has none. Whoever needs more writes to `SUPPORT_EMAIL`.
 */
export const FREE = {
  workspaces: 5,
  emailsPerWorkspace: 10,
  /** Null: no limit. */
  editors: null,
  sendsPerMonth: 3000,
  sendsPerDay: 100,
} as const;

/** The hosted service's limits, as the pricing page and others list them. */
export const FREE_LIMITS = [
  `Up to ${FREE.workspaces} Workspaces`,
  `Up to ${FREE.emailsPerWorkspace} emails in each Workspace`,
  "Unlimited editors and Viewers",
  `Built-in sending: ${FREE.sendsPerMonth.toLocaleString("en-US")} emails a month, ${FREE.sendsPerDay} a day`,
  "Unlimited sending through your own provider",
] as const;

/** The npm packages, for the documentation and the footer. */
export const PACKAGES = [
  { name: "liverymail", what: "The SDK: define emails in code, render and send." },
  { name: "@liverymail/cli", what: "The `livery` command, and the local MCP server." },
  { name: "@liverymail/send-smtp", what: "Send through any SMTP server." },
  { name: "@liverymail/send-ses", what: "Send through Amazon SES." },
  { name: "@liverymail/send-mailgun", what: "Send through Mailgun." },
  { name: "@liverymail/send-resend", what: "Send through Resend." },
  { name: "@liverymail/send-sendgrid", what: "Send through SendGrid." },
] as const;
