/**
 * The documentation: a quickstart written here, and the repository's READMEs and docs as
 * pages (docs.ts), each beside the same list of pages.
 */
import { box, code, h1, h2, join, list, p, table, visual, wrap, type Piece } from "../content.ts";
import { codeUnder, fromRepo, renderMarkdown } from "../docs.ts";
import { MCP_URL, NPM, ORIGIN, PACKAGES, SIGN_UP } from "../facts.ts";
import type { Page } from "../layout.ts";
import { painting } from "../parts.ts";

interface Doc {
  path: string;
  /** Its name in the list of pages. */
  label: string;
  group: "Start" | "Reference" | "Send adapters";
  title: string;
  description: string;
  body: () => Piece;
}

const adapter = (name: string, provider: string, description: string): Doc => ({
  path: `/docs/send-${name}/`,
  label: provider,
  group: "Send adapters",
  title: `@liverymail/send-${name}: send through ${provider} | Livery docs`,
  description,
  body: () =>
    fromRepo(`packages/send-${name}/README.md`, {
      title: `Send through ${provider} with @liverymail/send-${name}`,
      drop: ["License"],
    }),
});

const quickstart = (): Piece =>
  join(
    h1("Livery documentation"),
    p(
      "Send your first email in a few minutes, then read on for the SDK, the CLI, the API and MCP. Every page here is also plain Markdown: add `.md` to its address, or read [llms.txt](/llms.txt).",
      "lead",
    ),
    h2("Quickstart: send by API"),
    list(
      [
        `[Sign up](${SIGN_UP}). You get an Account and its first Workspace.`,
        "Choose **New email**, pick a Starter such as Booking confirmation, and give it a key, such as `booking.confirmed`.",
        "Set your logo and colours under **Brand**, then **Publish**.",
        "Under **Settings › Keys**, make a send key. Start with a test key: what it sends lands in the Workspace's Test inbox, not in a real one.",
        "Send it:",
      ],
      { ordered: true },
    ),
    code(
      "sh",
      `curl https://api.liverymail.com/v1/send \\
  -H "Authorization: Bearer $LIVERY_SEND_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "email": "booking.confirmed",
    "to": "ada@example.com",
    "data": {
      "firstName": "Ada",
      "reference": "B-1042",
      "checkIn": "2027-05-12",
      "nights": 3
    }
  }'`,
      "Terminal",
    ),
    p(
      "Each email's page in the editor has a **Send from your app** panel with this call filled in for that email, in curl, Node, Python and PHP. A live key delivers to real inboxes once you connect your email provider under **Sending**. More in [Keys, sending and the API](/docs/api/).",
    ),
    h2("Quickstart: render in your own app"),
    p(
      "With the SDK, your Node app renders the published email itself and sends it through your provider. The data you pass never reaches Livery.",
    ),
    code("sh", codeUnder("packages/sdk/README.md", "Install"), "Terminal"),
    p("Define each email's variables in `livery.templates.ts`:"),
    code("ts", codeUnder("packages/sdk/README.md", "Define your Templates"), "livery.templates.ts"),
    p(
      "Log the CLI in with a developer key (**Settings › Keys**, “For developer tools”) and push the definitions. Then write the email's words in the editor and publish.",
    ),
    code("sh", "npx @liverymail/cli login\nnpx @liverymail/cli push", "Terminal"),
    p("Create the SDK once, with a send key and a send adapter:"),
    code("ts", codeUnder("packages/sdk/README.md", "Create the SDK"), "livery.ts"),
    p("And send:"),
    code("ts", codeUnder("packages/sdk/README.md", "send()"), "Where your app sends"),
    p(
      "The [SDK reference](/docs/sdk/) covers `render()`, locales, strict mode and snapshots for CI.",
    ),
    h2("Quickstart: ask an assistant"),
    p(
      `Add Livery to Claude, ChatGPT or a coding agent as an MCP server at \`${MCP_URL}\`, sign in, and ask for the email you need. It drafts, and you publish. See [Connect an assistant](/docs/mcp/).`,
    ),
    code("sh", `claude mcp add --transport http livery ${MCP_URL}`, "Claude Code"),
    h2("The words"),
    p(
      "Livery uses a few words with exact meanings, the same in the editor, the API and these pages.",
    ),
    table(
      ["Word", "What it means"],
      [
        ["Account", "Who owns Workspaces and pays for them: a person, a company or a platform."],
        [
          "Workspace",
          "One business's space in an Account, with its own emails, Brand, people and keys.",
        ],
        [
          "Template",
          "One kind of email, with a key such as `booking.confirmed`, a schema for its variables and a sample.",
        ],
        [
          "Common email",
          "An email an Account designs once and publishes to its Workspaces. Each sends it with its own Brand.",
        ],
        ["Brand (Theme in the API)", "A Workspace's logo, colours, font, link style and sender."],
        [
          "Field",
          "A value your app sends with an email, such as a first name. In code and the API it's a variable.",
        ],
        ["Draft", "A change nobody has published. No recipient sees it."],
        ["Version", "A numbered snapshot made by each publish, never changed afterwards."],
        [
          "Bundle",
          "What a Version delivers to the SDK: every email compiled, signed, ready to render.",
        ],
        [
          "Send key",
          "A key for your app: it sends, renders and reads published emails. `lv_live_send_…` or `lv_test_send_…`.",
        ],
        [
          "Developer key",
          "A key for the CLI, MCP and scripts: it drafts and pushes with its person's Role. `lv_live_developer_…`.",
        ],
        ["Role", "What a person may do in a Workspace: Manager, Editor or Viewer."],
      ],
      "stack",
    ),
    h2("Packages"),
    table(
      ["Package", "What it is"],
      PACKAGES.map((item) => [`[\`${item.name}\`](${NPM}/${item.name})`, item.what]),
      "stack",
    ),
  );

const mcp = (): Piece => {
  const markdown = `# Livery's MCP server for email templates

Livery has an MCP server, so an AI assistant can build, draft and preview your transactional email templates. There are two ways to connect one, with the same tools: a hosted assistant signs in to \`${MCP_URL}\`, and a coding agent runs \`livery mcp\` on your machine. Either way the assistant drafts and asks, and a person publishes.

## A hosted assistant: Claude, ChatGPT and others

Livery serves its MCP tools at \`${MCP_URL}\`. That is the editor's address, not the \`api.\` address the SDK uses. The tools read the Workspace, build an email and its blocks, upload its pictures, set the Brand, draft copy, preview, run the publish checks, ask for a publish and send you a test.

There's no key to copy. The assistant signs you in with OAuth: you sign in to Livery, pick the Workspace on the consent screen, and approve.

The assistant then works as you. It has your Role in that one Workspace. It drafts and asks for publishes. It publishes only when a Manager has let assistants publish in that Workspace, and never a change to a critical email, such as a password reset. Its writes appear in the Audit log under your name and the assistant's. Disconnect it under **Connected assistants** in the dashboard, and its access ends at once.

- **Claude** (claude.ai and Claude Desktop): **Customize > Connectors > Add custom connector**, and enter \`${MCP_URL}\`. Where it asks how Claude identifies itself, choose **Register automatically**. On a Team or Enterprise plan an Owner adds it under **Organization settings > Connectors**, then each Member clicks **Connect**.
- **Claude Code**: add it, then run \`/mcp\` in Claude Code and sign in from your browser.

  \`\`\`sh
  claude mcp add --transport http livery ${MCP_URL}
  \`\`\`

- **ChatGPT**: in **Plugins** (chatgpt.com/plugins), select the plus button, then **Add custom MCP server**, enter \`${MCP_URL}\` and choose OAuth. OpenAI offers custom MCP servers on some plans only.
- **Other assistants**: give them \`${MCP_URL}\`. They need Streamable HTTP, and OAuth 2.1 with PKCE and dynamic registration (RFC 7591). A request without a token gets a 401 whose \`WWW-Authenticate\` header points to the protected resource metadata (RFC 9728), and that leads the assistant to Livery's authorization server.

Each connection makes at most 120 requests a minute. Over that, it gets 429 with \`Retry-After\`.

## A coding agent: Claude Code, Cursor and others

\`livery mcp\` is a local MCP server in the CLI. It uses your developer key, so the agent has your Role and its writes are in the Audit log under that key.

\`\`\`sh
${codeUnder("packages/cli/README.md", "livery mcp")}
\`\`\`

The [CLI reference](/docs/cli/#livery-mcp) has the setup for Claude Desktop and Cursor, and a walkthrough of building an email with your agent.
`;
  return {
    html: renderMarkdown(markdown),
    md: markdown.replace(/\]\((\/[^)\s]*)\)/g, (_, href: string) => `](${ORIGIN}${href})`).trim(),
  };
};

const DOCS: Doc[] = [
  {
    path: "/docs/",
    label: "Quickstart",
    group: "Start",
    title: "Quickstart and docs: transactional email API and SDK | Livery",
    description:
      "Send your first transactional email with Livery: by API, with the liverymail SDK in your own Node app, or by asking an AI assistant over MCP.",
    body: quickstart,
  },
  {
    path: "/docs/mcp/",
    label: "Connect an assistant",
    group: "Start",
    title: "MCP server for email templates: Claude, ChatGPT | Livery docs",
    description:
      "Connect an AI assistant to Livery's MCP server: the hosted address for Claude and ChatGPT with OAuth, and livery mcp for Claude Code and Cursor.",
    body: mcp,
  },
  {
    path: "/docs/api/",
    label: "Keys, sending and the API",
    group: "Reference",
    title: "Keys, sending and the API | Livery docs",
    description:
      "Livery's API for developers: send keys and developer keys, POST /v1/send, Account fields, custom Layouts in MJML and Shared Slots, with the OpenAPI description.",
    body: () => fromRepo("docs/developers.md", { title: "Keys, sending and the API" }),
  },
  {
    path: "/docs/sdk/",
    label: "SDK",
    group: "Reference",
    title: "liverymail: the SDK for Node | Livery docs",
    description:
      "The liverymail SDK renders your published emails inside your own Node process and sends them through your provider: defineTemplate, render, send and snapshots.",
    body: () =>
      fromRepo("packages/sdk/README.md", {
        title: "liverymail, the Livery SDK for Node",
        // "Local development" is about running Livery's own repository.
        drop: ["License", "Local development"],
      }),
  },
  {
    path: "/docs/cli/",
    label: "CLI",
    group: "Reference",
    title: "@liverymail/cli: the livery command | Livery docs",
    description:
      "The livery command: log in, push your Template definitions, preview drafts, ask for a publish, write snapshots for CI and run a local MCP server.",
    body: () =>
      fromRepo("packages/cli/README.md", {
        title: "@liverymail/cli, the livery command",
        drop: ["License"],
        // Logging in to a Livery run from its own repository is for Livery's developers.
        replace: [
          [
            "\n# The dev API from `pnpm dev` in the Livery repository (it prints `dev.cliKey` on start).\nnpx @liverymail/cli login --api-url http://localhost:8787",
            "",
          ],
        ],
      }),
  },
  {
    path: "/docs/workspaces/",
    label: "Workspaces by API",
    group: "Reference",
    title: "Make a Workspace for each business by API | Livery docs",
    description:
      "POST /v1/workspaces makes a Workspace for a business your platform serves and invites its manager in the same call, with an Account developer key.",
    body: () =>
      fromRepo("README.md", {
        title: "Make a Workspace for each business you serve",
        only: "Make a Workspace for each business you serve",
        replace: [
          [
            "at `/openapi.json` (OpenAPI 3.1, http://localhost:8787/openapi.json locally)",
            "at `https://api.liverymail.com/openapi.json` (OpenAPI 3.1)",
          ],
        ],
      }),
  },
  {
    path: "/docs/render-api/",
    label: "Render API",
    group: "Reference",
    title: "Render API: POST /v1/render for any language | Livery docs",
    description:
      "The Render server renders a published email over HTTP for apps that don't run Node, from a Docker image, with examples in curl, Python, Ruby, PHP and Go.",
    body: () =>
      fromRepo("docs/render-api.md", {
        title: "Render API",
        drop: ["How the examples are tested"],
        replace: [
          // The file is in Livery's repository, which readers can't open.
          [
            "The OpenAPI 3.1 document is [`apps/render-server/openapi.json`](../apps/render-server/openapi.json), and every Render server serves it",
            "Every Render server serves its OpenAPI 3.1 document",
          ],
        ],
      }),
  },
  adapter(
    "smtp",
    "SMTP",
    "The SMTP send adapter for the liverymail SDK: deliver rendered emails through any SMTP server with Nodemailer, or write an adapter of your own.",
  ),
  adapter(
    "ses",
    "Amazon SES",
    "The Amazon SES send adapter for the liverymail SDK: deliver rendered emails with the SES v2 SendEmail API, with credentials, regions and configuration sets.",
  ),
  adapter(
    "mailgun",
    "Mailgun",
    "The Mailgun send adapter for the liverymail SDK: deliver rendered emails through Mailgun's HTTP API, in its US or EU region.",
  ),
  adapter(
    "resend",
    "Resend",
    "The Resend send adapter for the liverymail SDK: deliver the emails Livery renders in your process through Resend's HTTP API.",
  ),
  adapter(
    "sendgrid",
    "SendGrid",
    "The SendGrid send adapter for the liverymail SDK: deliver the emails Livery renders in your process through SendGrid's v3 Mail Send API.",
  ),
];

const GROUPS = ["Start", "Reference", "Send adapters"] as const;

const sidebar = (current: string): string =>
  `<nav class="docs-nav" id="docs-nav" aria-label="Documentation">${GROUPS.map(
    (group) =>
      `<p class="docs-group">${group}</p><ul>${DOCS.filter((doc) => doc.group === group)
        .map(
          (doc) =>
            `<li><a href="${doc.path}"${doc.path === current ? ' aria-current="page"' : ""}>${doc.label}</a></li>`,
        )
        .join("")}</ul>`,
  ).join("")}</nav>`;

/** The file of the repository a documentation page renders, where it isn't written here. */
const FILES: Record<string, string> = {
  "/docs/api/": "docs/developers.md",
  "/docs/sdk/": "packages/sdk/README.md",
  "/docs/cli/": "packages/cli/README.md",
  "/docs/workspaces/": "README.md",
  "/docs/render-api/": "docs/render-api.md",
};

const sourceOf = (path: string): string =>
  FILES[path] ??
  (path.startsWith("/docs/send-")
    ? `packages/${path.slice("/docs/".length, -1)}/README.md`
    : "apps/site/src/pages/docs.ts");

/**
 * A documentation page: the article first, so a phone paints it first and nothing pushes it
 * down; the list of pages follows it, and a wide screen places that list in the left column
 * (styles.css).
 */
const docsGrid = (doc: Doc): Piece =>
  box(
    "inner docs-grid",
    {
      html: `<p class="docs-jump"><a href="#docs-nav">All documentation pages</a></p>`,
      md: "",
    },
    wrap("article", { class: "prose" }, doc.body()),
    { html: sidebar(doc.path), md: "" },
  );

export const docsPages = (): Page[] =>
  DOCS.map((doc) => ({
    path: doc.path,
    title: doc.title,
    description: doc.description,
    kind: "docs",
    sources: [sourceOf(doc.path)],
    trail:
      doc.path === "/docs/"
        ? [["Documentation", "/docs/"]]
        : [
            ["Documentation", "/docs/"],
            [doc.label, doc.path],
          ],
    // The documentation's first page opens on the painted sky, as the site's other pages do.
    body:
      doc.path === "/docs/"
        ? wrap("div", { class: "banded" }, visual(painting("band")), docsGrid(doc))
        : docsGrid(doc),
  }));
