import { join, p, table } from "../content.ts";
import { SUPPORT_EMAIL } from "../facts.ts";
import type { Page } from "../layout.ts";
import { closing, pageHead, points, section } from "../parts.ts";

/**
 * Where data lives and who handles it. The page says only what exists (the owner's call,
 * 2026-11-17): every line is `docs/runbook.md`'s "What runs where" or `docs/privacy-policy.md`,
 * so a change to either changes this page with it.
 */
const body = join(
  pageHead(
    "Security and data: where Livery runs and what it keeps",
    "Livery's API and database run in the United States. Each Workspace is walled off in the database, and your recipients' data can stay out of Livery altogether.",
    { second: ["Read the quickstart", "/docs/"] },
  ),
  section(
    {
      title: "Where it runs",
      lead: "The API and the database are in Virginia, in the United States.",
      split: true,
    },
    points(
      [
        ["The API and the dashboard", "On Fly.io, in Virginia. Every connection to them is HTTPS."],
        ["The database", "Postgres 17 on Neon, in AWS us-east-1 (Virginia)."],
        [
          "Published emails and images",
          "On Cloudflare R2. Published Versions sit in a private bucket. Uploaded images sit in a public one, because an email has to show them.",
        ],
        [
          "Livery's own mail",
          "Sign-in links, invitations and test sends go out through Amazon SES. The emails your app sends go through the provider you connect, or through Livery's Amazon SES account when you have Livery send them.",
        ],
      ],
      { as: "list" },
    ),
  ),
  section(
    {
      title: "How Workspaces are kept apart",
      lead: "One business never reads another's emails, in the database, the dashboard or the API.",
      split: true,
    },
    points(
      [
        [
          "In the database",
          "Every table has a Postgres row-level security policy, and a test fails the build on a table without one. The API's database user can't bypass the policies and doesn't own the tables.",
        ],
        [
          "In the dashboard and the API",
          "A person invited to a Workspace sees that Workspace and no other. Your Account's Owners and Admins act as Managers in every Workspace of your Account, and in nobody else's. A Workspace key works only in its Workspace.",
        ],
        [
          "On the record",
          "The Audit log shows every write, and the person, key or assistant behind it. A Workspace's Managers can read it.",
        ],
        [
          "What your app runs",
          "Each published Version is signed (Ed25519). The SDK checks the signature on every download and on its disk cache, and ignores a file that was altered.",
        ],
      ],
      { as: "list" },
    ),
  ),
  section(
    {
      title: "What Livery stores",
      lead: "What you build, who may change it, and a record of what changed.",
      split: true,
    },
    points(
      [
        [
          "Your emails",
          "Designs, Brands, sample data and published Versions. Use made-up sample data, not real recipients'.",
        ],
        [
          "People",
          "Each person's name, email address and Role, and for each session its IP address and browser. People sign in with a link sent to their email, a password, or Google or GitHub. A password, if they set one, is stored as a hash.",
        ],
        [
          "Keys and tokens",
          "API keys and assistants' tokens are stored as hashes, so Livery can't show one again after it's made.",
        ],
        [
          "Provider secrets",
          "The API key or SMTP password of a provider you connect is stored encrypted and never shown again.",
        ],
        [
          "Images",
          "Anyone with an uploaded image's address can open it. Upload only images meant to appear in emails.",
        ],
      ],
      { as: "list" },
    ),
  ),
  section(
    {
      title: "Your recipients' data",
      id: "recipients-data",
      lead: "How much of it Livery sees depends on how you send.",
      split: true,
    },
    points(
      [
        [
          "With the SDK",
          "Emails render inside your own process. The data you pass to `render()` and `send()` never reaches Livery.",
        ],
        [
          "With a Render server you host",
          "The same: it runs on your infrastructure as a Docker image, and recipient data never leaves your network.",
        ],
        [
          "With `POST /v1/send`",
          "Livery renders the email in memory and hands it to your provider, or to its own Amazon SES account when Livery sends for you. The data it was rendered with isn't kept or logged. A record of each send (the address, the subject, when, and whether it went) is kept for 30 days, then the address and subject are deleted. A test key's sends are the exception: they are never delivered, and the whole email is kept in the Workspace's Test inbox for the same 30 days.",
        ],
        [
          "With a Render server Livery hosts",
          "Available on request, for apps that can't host one. Each request's data passes through Livery's memory while the email renders, and isn't written to disk, cached or logged.",
        ],
      ],
      { as: "list" },
    ),
  ),
  section(
    {
      title: "Who else handles data",
      id: "who-else-handles-data",
      lead: "The companies Livery runs on, what each is for, and where.",
    },
    table(
      ["Company", "What for", "Where"],
      [
        ["Fly.io", "Hosting the API and the dashboard", "United States (Virginia)"],
        ["Neon", "The database", "United States (AWS us-east-1)"],
        [
          "Cloudflare R2",
          "Published emails and uploaded images",
          "Cloudflare's network. It holds designs and images. When a recipient's mail program loads an image, Cloudflare sees its IP address, as any web host does.",
        ],
        [
          "Amazon SES",
          "Livery's own mail (sign-in links, invitations, confirmations, notifications and test sends), and the emails of Accounts that have Livery send for them",
          "United States",
        ],
        [
          "Sentry",
          "Error reports. They carry no request bodies, cookies, headers or query strings, and Sentry is set not to store IP addresses.",
          "United States",
        ],
        [
          "PostHog",
          "Product events from the dashboard, such as which pages are used",
          "United States",
        ],
      ],
      "stack",
    ),
    p(
      "Signing in with Google or GitHub happens at that company. It tells Livery your email address, your name and your ID there, and Livery keeps no access token.",
    ),
  ),
  section(
    {
      title: "Report a problem or ask a question",
      split: true,
    },
    p(
      `Found a security problem, or need an answer this page doesn't give? Write to [${SUPPORT_EMAIL}](mailto:${SUPPORT_EMAIL}). The person who built Livery reads it. [Who that is](/about/).`,
    ),
  ),
  closing(
    "Keep your recipients' data in your own process",
    "Start free and render with the SDK: Livery holds the designs, your app holds the data.",
  ),
);

export const security: Page = {
  path: "/security/",
  title: "Security and data: hosting, isolation and what is stored | Livery",
  description:
    "Where Livery runs (Virginia, United States), how Postgres row-level security keeps Workspaces apart, what it stores, and how recipient data stays with you.",
  body,
  trail: [["Security and data", "/security/"]],
  sources: ["apps/site/src/pages/security.ts"],
};
