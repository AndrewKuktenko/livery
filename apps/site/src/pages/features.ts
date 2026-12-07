import { join, p } from "../content.ts";
import { MCP_URL } from "../facts.ts";
import type { Page } from "../layout.ts";
import { closing, pageHead, points, section, shot } from "../parts.ts";

const body = join(
  pageHead(
    "Livery's features",
    "Everything Livery does for transactional email templates: an editor each business uses itself, a branded Workspace per business, drafts and rollback, sending through your provider, and tools for developers and AI assistants.",
  ),
  section(
    {
      title: "An editor for people who don't write HTML",
      id: "designing-emails",
      lead: "The person who knows what the email should say makes the change, with no developer in the loop.",
      split: true,
    },
    shot(
      "email-template-editor",
      "Livery's email template editor: blocks to add on the left, a booking confirmation in the middle with its headline selected, and the headline's font, colour and size on the right",
      { first: true },
    ),
    points([
      [
        "A block editor",
        "Logo, text, button, image, divider, spacer, social icons and 2 to 4 columns, plus an HTML block for developers. The email is the canvas, so there's no separate preview to check.",
      ],
      [
        "Starters",
        "Start from Welcome, Receipt, Newsletter, Password reset, Booking confirmation or blank. Save any email as a template and start the next one from it.",
      ],
      [
        "Languages",
        "Add a language to an email and write it in the editor, beside the English. A text you haven't written yet is marked, and goes out in English until you do. An Account writes a common email's languages once, and every Workspace gets them.",
      ],
      [
        "Fields",
        "The values your app sends, such as a name, an order number or a link. Add them from a list and write against sample values.",
      ],
      [
        "Conditional and repeating blocks",
        "Show a block only when a field has a value, or repeat one for each item of a list, such as order lines.",
      ],
      [
        "Saved sections",
        "Save a footer once and use it in any email. Keep it synced, and a change reaches every email that holds it at the next publish.",
      ],
      [
        "Brand",
        "A Workspace's logo, colours, font, link style, email width and sender, in one place.",
      ],
      [
        "Dates and money in the reader's language",
        "May 12, 2027 or 12 mai 2027; €1,234.50 or 1 234,50 €, by the recipient's locale. Times use the Workspace's time zone, or one your app names.",
      ],
      [
        "Emails that hold up in real inboxes",
        "Each design compiles to the table-based HTML that Gmail, Outlook and Apple Mail need, plus a plain-text version. The Mobile view shows it at a phone's size, and the Inbox view shows it in a phone's inbox and in dark mode. Publishing warns about a logo that dark mode would hide and an email long enough for Gmail to clip.",
      ],
    ]),
  ),
  section(
    {
      title: "AI assistants, with a person in charge",
      id: "working-with-ai-assistants",
      lead: "Ask Claude, ChatGPT, Cursor or Claude Code for the change. They connect over MCP, the open standard assistants use to work in other apps.",
      split: true,
    },
    points(
      [
        [
          "A hosted MCP server",
          `Add \`${MCP_URL}\` to Claude, ChatGPT or any assistant that speaks MCP over HTTP. It signs you in with OAuth, and you pick the Workspace it may work in.`,
        ],
        [
          "A local MCP server",
          "`livery mcp` gives a coding agent such as Claude Code or Cursor the same tools, with your developer key.",
        ],
        [
          "What an assistant can do",
          "Build emails, upload pictures, set the Brand, draft copy per locale, preview, run the publish checks, send you a test and ask for a publish.",
        ],
        [
          "What it can't",
          "Send to anyone but you, publish unless a Manager allows it, or publish a critical email. Disconnect it and its access ends at once.",
        ],
        [
          "Each customer's own assistant",
          "Each business you serve can connect its own assistant, with only its own Workspace in reach.",
        ],
      ],
      { columns: 2 },
    ),
    p("See [what you can ask for](/ai/), or [connect an assistant](/docs/mcp/)."),
  ),
  section(
    {
      title: "One Account, many businesses",
      lead: "For multi-tenant products that email on behalf of their customers: one Workspace per business, one code path for all of them.",
      split: true,
    },
    points([
      [
        "Workspaces",
        "One per business, with its own emails, Brand, details, people and keys. People see only the Workspaces they're invited to, and Postgres row-level security keeps each Workspace's rows apart.",
      ],
      [
        "Common emails",
        "Design once in the Account and publish to every Workspace, or the ones you pick. Each sends it in its own Brand.",
      ],
      [
        "Locked blocks",
        "No Workspace can change, move or remove a locked block of a common email. Use it for legal wording.",
      ],
      [
        "Account fields",
        "Define a field once, such as a support email address, and every email of every Workspace can use it.",
      ],
      [
        "Workspaces from your app",
        "`POST /v1/workspaces` makes a Workspace when a customer signs up and invites their Manager. It starts with your Account's Brand and common emails. [Workspaces by API](/docs/workspaces/).",
      ],
      [
        "One key for all of them",
        "An Account key works in every Workspace. Name the Workspace on each call by its ID or its slug, such as `acme-store`.",
      ],
    ]),
  ),
  section(
    {
      title: "Publishing safely",
      lead: "Every change is a draft until a Manager publishes it, and any publish can be rolled back.",
      split: true,
    },
    // The publish dialog on its own (shots/PROVENANCE.md), saved up to its cropped width.
    shot(
      "publish-dialog",
      "Publishing an email in Livery: the publish checks pass with one suggestion, a button whose link still goes to a placeholder address",
      {
        widths: [480, 880, 1278],
        ratio: 1278 / 810,
        sizes: "(min-width: 960px) 820px, calc(100vw - 32px)",
        dialog: true,
      },
    ),
    points(
      [
        [
          "Drafts and Versions",
          "Publishing makes a numbered Version that never changes. A Manager can roll back to an earlier one.",
        ],
        [
          "Publish checks",
          "Livery renders every email with its sample data first. A missing field, an unknown date style or a broken block stops the publish and says where.",
        ],
        [
          "Roles",
          "Viewers read and send themselves tests. Editors draft. Managers publish, roll back and manage people and keys. Owners and Admins run the Account.",
        ],
        [
          "Publish requests",
          "An Editor or an assistant asks, and a Manager approves or declines with a reason. Only the drafts asked about are published.",
        ],
        [
          "Critical emails",
          "Mark an email critical, such as a password reset, and only a person can publish a change to it.",
        ],
        [
          "Audit log",
          "Every write in a Workspace, with the person, key or assistant that made it.",
        ],
      ],
      { as: "list" },
    ),
  ),
  section(
    {
      title: "Sending through your own provider",
      id: "sending",
      lead: "Livery sends through the provider you connect, or your code renders and sends. Both use the same published email, and neither charges per email.",
      split: true,
    },
    points(
      [
        [
          "Send by API",
          "`POST /v1/send` with the email's key, the recipient and the data. Each email's page shows the call in curl, Node, Python and PHP. [Keys, sending and the API](/docs/api/).",
        ],
        [
          "Your own provider",
          "Connect Amazon SES, SendGrid, Mailgun, Resend or any SMTP server, per Account or per Workspace. The secret is stored encrypted and never shown again.",
        ],
        [
          "Before you connect one",
          "Livery sends for you: up to 100 emails a day and 3,000 a month, from a Livery address or from a domain you verify. Enough to try it with real inboxes.",
        ],
        [
          "Render in your own process",
          "The `liverymail` SDK downloads published emails, checks their signature and renders locally. Recipient data never reaches Livery, and sending works if Livery is unreachable.",
        ],
        [
          "A Render server for any language",
          "The same rendering over HTTP, from a Docker image beside your app, with examples in curl, Python, Ruby, PHP and Go. [Render API](/docs/render-api/).",
        ],
        [
          "Test keys and the Test inbox",
          "A test key never delivers to a real inbox. What it sends is kept in the Workspace's Test inbox for you to read.",
        ],
        ["Sent log", "Every email Livery sends is listed for 30 days, with what happened to it."],
      ],
      { columns: 2 },
    ),
  ),
  section(
    {
      title: "For developers",
      lead: "Emails defined in code and typed end to end, so a missing variable fails the build, not the send.",
      split: true,
    },
    points(
      [
        [
          "Templates in code",
          "`defineTemplate()` gives an email a key, a variable schema and a sample. `livery push` uploads it, and the copy is written in the editor.",
        ],
        [
          "Typed sends",
          "The SDK types each email's `data` from its schema, so a missing or misspelled variable is a compile error.",
        ],
        [
          "A CLI",
          "`livery login`, `push`, `status`, `preview`, `request-publish` and `snapshot`, with keys from the environment in CI.",
        ],
        [
          "Snapshots for CI",
          "`livery snapshot` writes the published emails to a file the SDK renders from offline and strictly, so tests fail on a variable your code doesn't send.",
        ],
        [
          "Signed downloads",
          "The SDK renders only published emails that carry Livery's signature, so nothing tampered with runs.",
        ],
        [
          "An OpenAPI description",
          "The whole API is described at `/openapi.json`, including how keys authenticate.",
        ],
        [
          "Locales",
          "Name the recipient's locale on each send. A locale with no copy falls back: `fr-CA`, then `fr`, then `en-US`. Copy is written in the editor, or through the API.",
        ],
      ],
      { as: "list" },
    ),
    p(
      "Start with the [quickstart](/docs/), or read the [SDK](/docs/sdk/) and [CLI](/docs/cli/) references.",
    ),
  ),
  closing(
    "Try every feature with one Workspace",
    "The editor, the SDK, the API and MCP are all free and open source. No card needed.",
  ),
);

export const features: Page = {
  path: "/features/",
  title: "Features: email template editor, Workspaces, SDK, MCP | Livery",
  description:
    "What Livery does: a block email editor, a Workspace for each business, drafts and Versions, sending by API or your own provider, a typed SDK and an MCP server.",
  body,
  trail: [["Features", "/features/"]],
  sources: ["apps/site/src/pages/features.ts"],
};
