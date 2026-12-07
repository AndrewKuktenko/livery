import { code, join, p, table, visual, type Piece } from "../content.ts";
import { codeUnder } from "../docs.ts";
import type { Page } from "../layout.ts";
import { closing, CROPS, pageHead, points, section, steps, type Crop } from "../parts.ts";

/**
 * A close crop of the dashboard on a step of the path, in the site's theme (the home page's
 * tour crops, shots/PROVENANCE.md). A picture inside the drawing, so it has no words of its own.
 */
const crop = (name: Crop) => {
  const { width, height } = CROPS[name];
  return ["", "-light"]
    .map((theme) => {
      const file = (size: number) => `/shots/${name}${theme}-${size}.webp`;
      return `<img class="${theme ? "in-light" : "in-dark"}" src="${file(480)}" srcset="${file(480)} 480w, ${file(width)} ${width}w" sizes="(min-width: 1240px) 270px, (min-width: 760px) 45vw, 90vw" width="${width}" height="${height}" alt="" loading="lazy" decoding="async">`;
    })
    .join("");
};

/**
 * The path of an email, drawn: who does what, left to right. Each step shows what it looks like:
 * the editor, the publish dialog, the two ways out, and the email as it arrives.
 */
const flow: Piece = {
  html: `<div class="flow" role="img" aria-label="An email's path: people design it in the editor, a Manager publishes a Version, and your app sends it, either by asking Livery or by rendering it with the SDK and sending through its own provider.">
  <div class="flow-step"><div class="flow-shot">${crop("tour-blocks")}</div><strong>People design the email</strong><em>Drafts in Livery: no recipient sees them</em></div>
  <div class="flow-step"><div class="flow-shot">${crop("tour-publish")}</div><strong>A Manager publishes</strong><em>Version 12 in Livery, checked and signed</em></div>
  <div class="flow-fork">
    <div class="flow-step"><strong>POST /v1/send</strong><em>Livery sends it, through the provider you connect</em></div>
    <div class="flow-step"><strong>The SDK renders it</strong><em>Your app sends it, from your process and provider</em></div>
  </div>
  <div class="flow-step flow-end"><div class="flow-email" data-workspace="quillmoor-hotel"><b>Quillmoor Hotel</b><span>Your stay is confirmed, Ada</span><small>Reference B-1042, May 12, 3 nights.</small><i>View your booking</i></div><strong>The inbox</strong><em>In that business's colours, either way</em></div>
</div>`,
  md: "",
};

const body = join(
  pageHead(
    "How Livery works",
    "A business's team or its AI assistant designs the email, its Manager publishes it, and your app sends it in that business's colours with one call.",
    // This page is the "how": its other action is the quickstart.
    { second: ["Read the quickstart", "/docs/"], more: [visual(flow.html)] },
  ),
  section(
    {
      title: "From nothing to an inbox",
      lead: "Four steps. Developers do the first and the last once; the business's people own the middle two.",
      split: true,
    },
    steps([
      {
        name: "Make the email",
        text: "Start one in the editor from a Starter or blank, or ask an [AI assistant](/ai/). Or define it in code with a key such as `booking.confirmed`, a variable schema and a sample, then run `livery push`.",
        more: code(
          "ts",
          codeUnder("packages/sdk/README.md", "Define your Templates"),
          "livery.templates.ts",
        ),
      },
      {
        name: "Design it",
        text: "Build it from blocks, with your app's fields shown as sample values. The Workspace's Brand sets the logo, colours, font and sender. It's a draft: no recipient sees it yet.",
      },
      {
        name: "A person publishes",
        text: "The publish checks render every email with its sample. A Manager publishes a numbered Version, and can roll back to an earlier one. Editors and assistants ask a Manager to publish.",
      },
      {
        name: "Your app sends it",
        text: "Connect your provider once, then call `POST /v1/send` with a send key, the email's key, the recipient and the data. Or render with the SDK and hand the result to your provider.",
        more: code(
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
      },
    ]),
  ),
  section(
    {
      title: "One design in every Workspace's colours",
      lead: "How one email design goes out in each business's brand.",
      split: true,
    },
    points(
      [
        [
          "An Account owns Workspaces",
          "One Workspace per business you serve: a building, a location, a client. Each has its own emails, Brand, details, people and keys.",
        ],
        [
          "A common email is designed once",
          "Design it in the Account and publish it to your Workspaces. Each gets a copy under the same key, such as `booking.confirmed`.",
        ],
        [
          "Each Workspace adds its own look",
          "At publish, the email takes the Workspace's logo, colours, font, sender, address and phone. A Workspace can edit its copy, except locked blocks.",
        ],
        [
          "Your app names the Workspace",
          "With an Account key, pass `workspace` by ID or slug. The same code sends for every business you serve.",
        ],
      ],
      { columns: 2 },
    ),
  ),
  section(
    {
      title: "Two ways to send",
      lead: "Pick one for the Account, or for each Workspace. Neither is charged per email.",
      split: true,
    },
    table(
      ["", "Livery sends", "Your app sends"],
      [
        ["How", "`POST /v1/send`", "The SDK's `livery.send()`, or a Render server"],
        [
          "Goes out through",
          "The provider you connect: Amazon SES, SendGrid, Mailgun, Resend or SMTP",
          "Your own provider, from your own code",
        ],
        [
          "Recipient data",
          "Passes through Livery, with a record of each send kept 30 days",
          "Never reaches Livery",
        ],
        [
          "Runs on",
          "Anything that makes an HTTP call",
          "Node 20.19 or later. From Python, Ruby, PHP or Go, the Render server's Docker image",
        ],
        [
          "When Livery is unreachable",
          "Sends fail until it's back",
          "Sends continue, from the Version your app last downloaded",
        ],
      ],
      "stack",
    ),
    p(
      "Both use the same published Version, so you can start with the API and move to the SDK later. See [Keys, sending and the API](/docs/api/) and the [SDK](/docs/sdk/).",
    ),
  ),
  section(
    {
      title: "What happens at a publish",
      lead: "The checks run first. If one email fails them, nothing is published.",
      split: true,
    },
    points(
      [
        [
          "The design is compiled",
          "Blocks become the HTML email clients need, in each locale, with a plain-text version.",
        ],
        [
          "The checks run",
          "Every email renders with its sample. If one fails, nothing is published and the editor says which and why.",
        ],
        [
          "A Version is made and signed",
          "It holds every email of the Workspace with its Brand and details. The SDK accepts only what carries Livery's signature.",
        ],
        [
          "Apps pick it up",
          "The SDK polls for new Versions in the background. The next send uses it, with no deploy.",
        ],
      ],
      { as: "steps" },
    ),
  ),
  closing(
    "See it with your own email",
    "Start from a Starter, set your Brand and send yourself a test. Livery is free, with no card.",
  ),
);

export const howItWorks: Page = {
  path: "/how-it-works/",
  title: "How Livery works: design, publish, send transactional emails",
  description:
    "How an email gets from the editor to an inbox: people design it, a Manager publishes a Version, and your app sends it by API or renders it with the SDK.",
  body,
  trail: [["How it works", "/how-it-works/"]],
  sources: ["apps/site/src/pages/how-it-works.ts", "packages/sdk/README.md"],
  things: [
    {
      "@type": "HowTo",
      name: "Send a transactional email with Livery",
      step: [
        [
          "Make the email",
          "Start one in the editor from a Starter, ask an AI assistant to build it, or define it in code and run livery push.",
        ],
        ["Design it", "Build the email from blocks and set the Workspace's Brand."],
        ["Publish", "A Manager publishes a Version after the publish checks pass."],
        [
          "Send it",
          "Call POST /v1/send, or render with the SDK and send through your own provider.",
        ],
      ].map(([name, text]) => ({ "@type": "HowToStep", name, text })),
    },
  ],
};
