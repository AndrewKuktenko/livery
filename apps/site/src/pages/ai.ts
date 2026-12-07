import { code, join, p, table } from "../content.ts";
import { codeUnder } from "../docs.ts";
import { MCP_URL } from "../facts.ts";
import type { Page } from "../layout.ts";
import {
  closing,
  faqThing,
  pageHead,
  points,
  questions,
  section,
  tabs,
  type Question,
} from "../parts.ts";

/**
 * Livery with AI assistants and coding agents. Every capability named here is a tool of the MCP
 * server (packages/mcp/src/index.ts); keep the two in step.
 */
const QUESTIONS: Question[] = [
  {
    question: "Which assistants work with Livery?",
    answer: [
      `Any assistant that speaks MCP over HTTP: Claude, ChatGPT, Claude Code, Cursor and others. Hosted assistants connect to \`${MCP_URL}\` and sign in with OAuth. Coding agents can also run the local server, \`livery mcp\`, with a developer key.`,
    ],
  },
  {
    question: "Can an assistant send emails to my customers?",
    answer: [
      "No. It sends tests only to your own confirmed addresses. Real emails go out only when your app sends a published Version.",
    ],
  },
  {
    question: "Can an assistant publish?",
    answer: [
      "Only if a Manager allows it in that Workspace, and never an email marked critical, such as a password reset. By default it asks, and a Manager approves or declines in the dashboard.",
    ],
  },
  {
    question: "Does the assistant see my recipients' data?",
    answer: [
      "Its tools work on designs, copy, Brand settings and sample data. None of them reads who you sent to.",
    ],
  },
  {
    question: "Does it cost extra?",
    answer: [
      "No. Livery is free, the MCP server included. You use your own assistant and its subscription.",
    ],
  },
];

const body = join(
  pageHead(
    "Build and edit transactional emails with AI",
    "Connect Claude, ChatGPT, Cursor or Claude Code and describe the email. The assistant builds it in your Brand, writes the copy and runs the publish checks. A person publishes it, unless a Manager has let assistants publish.",
  ),
  section(
    {
      title: "Connect your assistant",
      lead: "One address and one sign-in. Livery speaks MCP, the open standard assistants use to work in other apps.",
      split: true,
    },
    // One tab for each assistant: the one thing to copy, on a card with its copy button, and
    // where it goes. The steps are the README's ("Connect a hosted assistant") and the CLI's
    // ("livery mcp"); keep them in step.
    tabs("Assistant", [
      {
        name: "Claude Code",
        content: [
          // Three short lines, so a phone shows the whole command without scrolling.
          code("sh", `claude mcp add \\\n  --transport http livery \\\n  ${MCP_URL}`, "Terminal"),
          p("Then run `/mcp` in Claude Code and sign in from your browser.", "tab-note"),
        ],
      },
      {
        name: "Claude",
        content: [
          code("text", MCP_URL, "Connector address"),
          p(
            "On claude.ai or in Claude Desktop, open **Customize > Connectors > Add custom connector** and paste the address. Where it asks how Claude identifies itself, choose **Register automatically**.",
            "tab-note",
          ),
        ],
      },
      {
        name: "ChatGPT",
        content: [
          code("text", MCP_URL, "MCP server address"),
          p(
            "In **Plugins**, select the plus button, then **Add custom MCP server**, paste the address and choose OAuth. OpenAI offers custom MCP servers on some plans only.",
            "tab-note",
          ),
        ],
      },
      {
        name: "Cursor",
        content: [
          code("json", codeUnder("packages/cli/README.md", "livery mcp", 1), ".cursor/mcp.json"),
          p(
            "Cursor runs `livery mcp`, the same tools on your machine, with the key `livery login` stored. Put the file in your project, or in `~/.cursor/mcp.json` for every project.",
            "tab-note",
          ),
        ],
      },
      {
        name: "Any client",
        content: [
          code("text", MCP_URL, "MCP server address"),
          p(
            "Give the assistant this address. It needs Streamable HTTP, and OAuth 2.1 with PKCE and dynamic registration.",
            "tab-note",
          ),
        ],
      },
    ]),
    p(
      "A hosted assistant needs no key: you sign in to Livery and pick the one Workspace it may use, and it works with your Role. Step by step: [Connect an assistant](/docs/mcp/).",
      "tabs-after",
    ),
  ),
  section(
    {
      title: "An AI email editor for every customer, already built",
      id: "platforms",
      lead: "Each business you serve can change its emails by asking, and you ship no AI feature to get there.",
      split: true,
    },
    p(
      "Someone at one of your customers connects their own Claude or ChatGPT and signs in as themselves. The assistant sees only that customer's Workspace, works with that person's Role, and asks a Manager there before anything goes live. You don't build the AI, host it or pay for it.",
    ),
  ),
  section(
    {
      title: "What you can ask for",
      id: "what-you-can-ask-for",
      lead: "Ask in plain words. Here's what the assistant does.",
      split: true,
    },
    points([
      [
        "A new email from one sentence",
        "“Make an order confirmation with the customer's name, the items and a button to track the order.” It starts from a Starter, lays out the blocks, writes the words and previews with sample data.",
      ],
      [
        "Copy in another language",
        "“Write the French version of the welcome email.” It drafts `fr` copy beside the English, and each recipient gets their locale's version.",
      ],
      [
        "Your brand, applied",
        "“Use our logo and our blue.” It uploads the logo and sets the Brand's colours as a draft; once it's published, every email follows.",
      ],
      [
        "A review before anything goes live",
        "“Check every email before I publish.” It runs the publish checks for missing fields, broken blocks and placeholder links, and fixes what it can.",
      ],
      [
        "A test in your inbox",
        "“Send me the receipt as a customer would get it.” It sends a test to your own address, rendered from the drafts.",
      ],
      [
        "Wired into your app",
        "A coding agent defines the email with `defineTemplate()`, runs `livery push`, drafts the copy and adds the send call, without leaving your editor.",
      ],
    ]),
  ),
  section(
    {
      title: "Guardrails: people decide what goes live",
      id: "guardrails",
      lead: "An assistant drafts. A Manager decides what reaches an inbox.",
      split: true,
    },
    points(
      [
        [
          "Drafts until a person publishes",
          "Everything an assistant changes is a draft. It asks a Manager to publish, with a note on what changed and why. A Manager can let assistants publish in their Workspace; that setting is off until they turn it on.",
        ],
        [
          "Critical emails stay with people",
          "Only a person can publish a change to an email marked critical, such as a password reset, even when a Manager lets assistants publish.",
        ],
        [
          "Tests only to you",
          "An assistant sends tests to your own confirmed addresses, and nobody else.",
        ],
        [
          "Every write on the record",
          "The Audit log lists each change under your name and the assistant's. Disconnect it and its access ends at once.",
        ],
      ],
      { columns: 2 },
    ),
  ),
  section(
    {
      title: "The tools an assistant gets",
      id: "tools",
      split: true,
    },
    table(
      ["Tool", "What it does"],
      [
        [
          "Read the Workspace",
          "Its emails, their variables and samples, the Brand, the copy per locale, Versions and publish requests.",
        ],
        ["Create an email", "Blank or from a Starter, as the editor's New email does."],
        [
          "Design an email",
          "Set its blocks and their words, subject and preview text in one call.",
        ],
        [
          "Draft copy",
          "Write an email's copy, or text every email shares such as a footer line, in one language.",
        ],
        ["Set the Brand", "Change one Brand field: a colour, the font, the sender."],
        ["Upload a picture", "PNG, JPEG or GIF, for a logo or an image block."],
        ["Preview", "Render an email from the drafts with sample or given data."],
        ["Run the publish checks", "The same checks a publish runs, without publishing."],
        ["Send a test", "To your own confirmed address."],
        ["Ask to publish", "A publish request for a Manager to approve."],
      ],
      "stack",
    ),
  ),
  section({ title: "Questions", split: true }, questions(QUESTIONS)),
  closing(
    "Ask your assistant for your first email",
    "Sign up, connect it and describe the email. Livery is free, MCP included.",
    ["Connect an assistant", "/docs/mcp/"],
  ),
);

export const ai: Page = {
  path: "/ai/",
  title: "Build transactional emails with AI over MCP | Livery",
  description:
    "Connect Claude, ChatGPT, Cursor or Claude Code to Livery over MCP. Describe an email and the assistant builds, translates and checks it; a person publishes.",
  body,
  trail: [["AI assistants", "/ai/"]],
  sources: ["apps/site/src/pages/ai.ts", "packages/mcp/src/index.ts"],
  things: [faqThing(QUESTIONS)],
};
