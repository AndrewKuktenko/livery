import {
  action,
  actions,
  box,
  code,
  escapeHtml,
  join,
  list,
  p,
  visual,
  wrap,
  type Piece,
} from "../content.ts";
import { codeUnder } from "../docs.ts";
import { FREE, GITHUB, LICENSE_NAME, MCP_URL, SIGN_UP, SUPPORT_EMAIL } from "../facts.ts";
import type { Page } from "../layout.ts";
import { EXAMPLE_NAMES, LOGOS, WORKSPACES } from "../livery.ts";
import {
  closing,
  CROPS,
  type Crop,
  faqThing,
  painting,
  points,
  questions,
  section,
  shot,
  softwareThing,
  starAsk,
  type Question,
} from "../parts.ts";

const first = WORKSPACES[0];
/**
 * "Quillmoor<span> Hotel</span>": a phone hides the second word, so three names fit a row. The
 * name is one piece inside its tab, so the space between its words is kept.
 */
const shortName = (name: string): string =>
  `<span>${name.replace(/^(\S+)(.*)$/, (_, head: string, rest: string) =>
    rest ? `${head}<span class="switch-rest">${rest}</span>` : head,
  )}</span>`;

/**
 * Pause and play for the demo's turning by itself (site.js). Shown only where it can turn: with
 * scripts, and for people who haven't asked for less motion (styles.css).
 */
const PAUSE = `<svg class="pause-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M5 3.5v9M11 3.5v9" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg><svg class="play-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>`;

/**
 * The hero's demo: one call from an app, and the email three Workspaces' guests get from it.
 * Choosing a Workspace repaints the email (site.js); without scripts it shows the first. The
 * switch is one bar of three segments, the chosen one filled with that Workspace's own colour,
 * so the control shows the repaint it causes. The call comes first in the page and the email
 * after it, cause before effect: a phone stacks them in that order, and a wide window sets them
 * side by side (styles.css).
 */
const demo: Piece = {
  html: `<div class="stage" data-workspace="${first.slug}" data-workspaces="${escapeHtml(JSON.stringify(WORKSPACES))}">
  <div class="switch" role="group" aria-label="Show the email of">
    <div class="segments">
      ${WORKSPACES.map((workspace, index) => `<button type="button" data-pick="${workspace.slug}" aria-pressed="${index === 0}">${shortName(workspace.name)}</button>`).join("\n      ")}
    </div>
    <button type="button" class="switch-pause" aria-label="Pause the demo" aria-pressed="false">${PAUSE}</button>
  </div>
  <div class="stage-grid">
    <figure class="request">
      <figcaption>Your app makes one call</figcaption>
      <pre><code>POST /v1/send
Host: api.liverymail.com

{
  "workspace": "<mark data-w="slug">${first.slug}</mark>",
  "email": "booking.confirmed",
  "to": "ada@example.com",
  "data": {<span class="less"> … </span><span class="more">
    "firstName": "Ada",
    "reference": "B-1042",
    "checkIn": "2027-05-12",
    "nights": 3
  </span>}
}</code></pre>
    </figure>
    <figure class="email">
      <figcaption>Their guest gets their email</figcaption>
      <div class="email-window">
        <p class="email-meta"><span>From</span> <b data-w="name">${first.name}</b></p>
        <p class="email-meta"><span>Subject</span> Your stay is confirmed, Ada</p>
        <div class="email-body">
          <p class="email-logo">${WORKSPACES.map((workspace) => `<span class="logo logo-${workspace.slug}">${LOGOS[workspace.slug]}</span>`).join("")}<span data-w="name">${first.name}</span></p>
          <p class="email-title">Your stay is confirmed, Ada</p>
          <p>We look forward to welcoming you to <span data-w="name">${first.name}</span>.</p>
          <dl>
            <div><dt>Reference</dt><dd>B-1042</dd></div>
            <div><dt>Check-in</dt><dd>May 12, 2027</dd></div>
            <div><dt>Nights</dt><dd>3</dd></div>
          </dl>
          <p><span class="email-button">View your booking</span></p>
          <p class="email-foot"><span data-w="name">${first.name}</span>, <span data-w="address">${first.address}</span></p>
        </div>
      </div>
    </figure>
  </div>
</div>`,
  md: `One call from your app sends each Workspace's own email. In this example, the same \`booking.confirmed\` email goes out as three hotels, ${EXAMPLE_NAMES}, each with its own logo, colours, font and sender:

\`\`\`http
POST https://api.liverymail.com/v1/send

{
  "workspace": "${first.slug}",
  "email": "booking.confirmed",
  "to": "ada@example.com",
  "data": { "firstName": "Ada", "reference": "B-1042", "checkIn": "2027-05-12", "nights": 3 }
}
\`\`\``,
};

/** The promise. One word is stressed, in italic: whose brand it is. Its words never move. */
const headline: Piece = {
  html: `<h1>Your customers' emails, in <em>their</em> brand. Edited by them.</h1>`,
  md: "# Your customers' emails, in their brand. Edited by them.",
};

/** Four facts under the demo, each answering a question an engineer asks first. */
const PROOF = [
  "Sends through Amazon SES, SendGrid, Mailgun, Resend or any SMTP server",
  "Renders in your own process",
  "Postgres row-level security between Workspaces",
  `Free and open source, ${LICENSE_NAME}`,
];
const proof: Piece = {
  html: `<ul class="proof">${PROOF.map((fact) => `<li>${escapeHtml(fact)}</li>`).join("")}</ul>`,
  md: PROOF.join(" · "),
};

/**
 * The first screen: the painted bay behind the words, which stand in its sky, and the demo
 * across its lower edge, half on the water and half on the page (styles.css).
 */
const hero = wrap(
  "section",
  { class: "hero" },
  box(
    "hero-sky",
    visual(painting("hero")),
    box(
      "inner hero-words",
      headline,
      p(
        "Every business on your platform gets its own logo, colours and sender, and edits its own confirmations, receipts and reminders in Livery's hosted dashboard. Your app sends them with one API call.",
        "lead",
      ),
      actions(
        action("Start free", SIGN_UP),
        action("See how it works", "/how-it-works/", "secondary"),
      ),
      p(
        `Free and open source. Hosted free for up to ${FREE.workspaces} businesses, or self-host with no limits.`,
        "hero-note",
      ),
    ),
  ),
  box(
    "inner hero-demo",
    demo,
    proof,
    // The hotels are an example, and the page says so.
    p("An example: three hotels on one booking platform.", "stage-note"),
  ),
);

const tour = (title: string, text: string, link: [string, string], image: Piece): Piece =>
  wrap(
    "div",
    { class: "tour-card" },
    image,
    box(
      "tour-words",
      { html: `<h3>${escapeHtml(title)}</h3>`, md: `### ${title}` },
      p(text),
      actions(action(link[0], link[1], "quiet")),
    ),
  );

/**
 * A screenshot on a tour card: a close crop of the part its words describe, so the
 * dashboard's own words read (shots/PROVENANCE.md). Each is saved at 480 and its full width.
 */
const tourShot = (name: Crop, alt: string): Piece =>
  shot(name, alt, {
    widths: [480, CROPS[name].width],
    ratio: CROPS[name].width / CROPS[name].height,
    sizes: "(min-width: 1240px) 380px, (min-width: 700px) 31vw, calc(100vw - 32px)",
  });

/**
 * What follows the requests in the AI section: a publish request coming in, a Manager approving
 * it, and the email published. A picture of what the paragraphs beside it say, so screen readers
 * skip it; site.js plays it once the requests have been typed.
 */
const CHECK = `<svg viewBox="0 0 16 16" width="16" height="16"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const approval = visual(`<div class="approval" aria-hidden="true" data-state="published">
  <p class="approval-head"><span class="approval-dot"></span><b>Publish request</b><span>Order confirmation</span></p>
  <p class="approval-line">${CHECK}Publish checks passed</p>
  <p class="approval-line">${CHECK}Drafted by the assistant</p>
  <p class="approval-actions"><span class="approval-button">Approve and publish</span><span class="approval-done">${CHECK}Published by a Manager</span></p>
</div>`);

const QUESTIONS: Question[] = [
  {
    question: "What is Livery?",
    answer: [
      "Livery is where transactional email templates are designed, published and sent, built for multi-tenant products. Each business you serve gets a Workspace with its own emails, logo, colours, sender and people, so its emails are white-label.",
    ],
  },
  {
    question: "How much work is it to switch?",
    answer: [
      "Three jobs. Rebuild each email once from blocks or a Starter (there's no HTML import), or define it in code with `livery push`. Create a Workspace for each existing customer with `POST /v1/workspaces`. Connect your provider and swap your rendering for `POST /v1/send` or the SDK's `send()`. Your send triggers don't change. [Read the quickstart](/docs/).",
    ],
  },
  {
    question: "Do we have to change our email provider?",
    answer: [
      "No. Connect the one you use (Amazon SES, SendGrid, Mailgun, Resend or any SMTP server) for the whole Account or one Workspace. Postmark and others connect over SMTP. Or render with the SDK and send it yourself. Until you connect one, Livery sends up to 100 emails a day for you.",
    ],
  },
  {
    question: "Can an email carry an attachment, like a PDF ticket or a calendar file?",
    answer: [
      "Not when Livery sends it: `POST /v1/send` and the SDK's `send()` carry no attachments. Render the email with the SDK's `render()` and send the HTML through your own provider's client, with the file attached there.",
    ],
  },
  {
    question: "What happens if Livery is down?",
    answer: [
      "With the SDK, your app keeps sending from the last Version it downloaded, even after a restart. With `POST /v1/send`, sends fail until Livery is back.",
    ],
  },
  {
    question: "What if Livery shuts down?",
    answer: [
      `Livery is new and built by one person, so it's a fair question. It's open source (${LICENSE_NAME}), so the code is yours to run on your own servers whatever happens. With the SDK and a cache directory that survives your deploys, your app keeps sending the emails it has. Sending was always on your own provider, and each email exports as HTML while Livery is running. [What you'd keep](/about/#if-livery-stopped).`,
    ],
  },
  {
    question: "Does Livery see our recipients' data?",
    answer: [
      "Not if you render with the SDK or a Render server you host: the data stays in your process.",
      "If Livery sends for you (`POST /v1/send`), it sees the email and keeps a record of each send for 30 days.",
    ],
  },
  {
    question: "Can a customer's assistant break an email?",
    answer: [
      "Not without a person's say. Its changes are drafts, publish checks render every email with sample data first, and a Manager publishes. Assistants publish alone only where a Manager allows it, never an email marked critical, and every publish is a Version a Manager can roll back.",
    ],
  },
  {
    question: "Can the editor sit inside our own product?",
    answer: [
      "Not yet. Today each business signs in to Livery's dashboard and sees only its Workspace. Your app creates the Workspace and invites its people by API. See [Workspaces by API](/docs/workspaces/).",
      `An editor you can embed in your own product is planned. There's no date yet: write to [${SUPPORT_EMAIL}](mailto:${SUPPORT_EMAIL}) if you need it.`,
    ],
  },
  {
    question: "We're one business, not a platform. Is Livery for us?",
    answer: [
      `Yes. One business is one Workspace, free with up to ${FREE.emailsPerWorkspace} emails and as many editors as you need. Your own people change the emails, and your developers stop being asked. See [one business with its own app](/use-cases/#one-business).`,
    ],
  },
  {
    question: "What doesn't Livery do?",
    answer: [
      "Anything but the emails your app triggers: no marketing campaigns, contact lists, schedules, SMS or push. The editor is in English; the emails can be in any language you write.",
    ],
  },
];

const body = join(
  hero,
  section(
    {
      title: "Every “can you change our email?” lands on an engineer",
      lead: "Every business on your platform wants emails that look and sound like its own: its logo, its colours, its words. Every change they ask for lands on your team.",
      split: true,
    },
    p("So platforms like yours end up building the same things:"),
    list(
      [
        "**Settings** for each customer's logo and colours.",
        "**A separate version** of each email for customers who want other wording.",
        "**An editor** so customers can make changes without breaking anything.",
      ],
      // Three things, in no order: rows ruled by hairlines, beside the heading (styles.css).
      { class: "ruled" },
    ),
    p(
      "Livery is all of it, already built. Each business makes its own changes, in its own login, and you have no editor to build or maintain. [How white-label emails work](/white-label-transactional-emails/).",
    ),
  ),
  section(
    {
      title: "Set it up once. Every business runs itself.",
      lead: "Each business is a Workspace: its own logo, colours, sender and people.",
    },
    points(
      [
        [
          "You create the Workspace",
          "When a customer signs up, one API call creates it and invites the person who runs it.",
        ],
        [
          "They edit their emails",
          "Their team changes the words and the design from blocks, no HTML. Nothing goes live until their Manager publishes it.",
        ],
        [
          "You send with one call",
          "Name the business and the email. It goes out in their brand, through the provider you already use.",
        ],
      ],
      { as: "steps" },
    ),
    p("[See how it works](/how-it-works/), step by step."),
  ),
  section(
    {
      title: "A real editor in every customer's hands",
      lead: "Each business signs in to Livery and sees only its own Workspace. You host nothing and keep nothing in step with your app.",
      across: true,
    },
    wrap(
      "div",
      { class: "tour" },
      tour(
        "Build from blocks",
        "Text, buttons, images and columns. Blocks that appear only when needed, or repeat for each order line.",
        ["Everything the editor does", "/features/#designing-emails"],
        tourShot(
          "tour-blocks",
          "Livery's editor: the blocks to add on the left, and a booking confirmation email with its headline selected",
        ),
      ),
      tour(
        "Brand it once",
        "Set the logo, colours, font and sender in one place. Change a colour, publish, and every email follows.",
        [
          "How Workspaces and Brands fit together",
          "/how-it-works/#one-design-in-every-workspaces-colours",
        ],
        tourShot(
          "tour-brand-colours",
          "The Colours rows of a Workspace's Brand page: its primary, background and card colours, each with Darker and Lighter",
        ),
      ),
      tour(
        "Publish without fear",
        "Before anything goes live, Livery renders every email with sample data and flags what's broken. Every publish can be rolled back.",
        ["Publishing, Versions and roles", "/features/#publishing-safely"],
        tourShot(
          "tour-publish",
          "Publishing an email in Livery: the publish checks list one suggestion, a link that still goes to a placeholder address",
        ),
      ),
    ),
  ),
  section(
    {
      title: "Ask AI to change an email. Approve it before it sends.",
      id: "ai",
      lead: "Each business can connect Claude, ChatGPT or Cursor to its own Workspace and ask in plain words.",
      class: "section-ai",
    },
    // The requests are typed out one by one as they scroll into view (site.js).
    box(
      "chat",
      list(
        [
          "“Change the delivery estimate in our order confirmation to 2 days.”",
          "“Write the French version of the welcome email.”",
          "“Use our new logo and our blue in every email.”",
          "“Check every email before I publish, and send me a test.”",
        ],
        { class: "prompts" },
      ),
      approval,
    ),
    box(
      "chat-words",
      p(
        "The assistant drafts the change and asks a Manager to publish. It publishes alone only where a Manager allows it, never an email marked critical, such as a password reset. Every change is in the Audit log. You build no AI feature and pay for none: each business brings its own assistant, over MCP, the open standard.",
      ),
      // Two lines joined by the shell, so the command fits its column and still runs.
      code("sh", `claude mcp add --transport http livery \\\n  ${MCP_URL}`, "Claude Code"),
      p(
        `In Claude or ChatGPT, add \`${MCP_URL}\` as a custom connector. [What you can ask for](/ai/) · [Connect an assistant](/docs/mcp/)`,
      ),
    ),
  ),
  section(
    {
      title: "Your code, your provider, one call",
      lead: "Your code defines each email's variables. The words and design live in the editor, so a wording change never needs a deploy.",
      across: true,
    },
    box(
      "code-pair",
      code(
        "ts",
        codeUnder("packages/sdk/README.md", "Define your Templates"),
        "livery.templates.ts",
      ),
      code("ts", codeUnder("packages/sdk/README.md", "send()"), "Where your app sends"),
    ),
    points([
      [
        "Keep your provider",
        "Amazon SES, SendGrid, Mailgun, Resend or any SMTP server. Domains, deliverability and logs stay where they are. Livery adds no open or click tracking: that stays a setting at your provider.",
      ],
      [
        "Render in your own process",
        "With the `liverymail` SDK, recipient data never reaches Livery. If Livery goes down, it keeps sending from the last Version it downloaded, even after a restart.",
      ],
      [
        "Any language",
        "Call `POST /v1/send` or run the Render server's Docker image beside your app, with examples in Python, Ruby, PHP and Go. [Read the quickstart](/docs/).",
      ],
    ]),
  ),
  section(
    {
      title: "One business never sees another's emails",
      lead: "Workspaces are walled off in the database, the dashboard and the API.",
    },
    points([
      [
        "In the database",
        "Postgres row-level security stops a query for one Workspace from reading another's rows.",
      ],
      [
        "In the dashboard and API",
        "People see only the Workspaces they're invited to, with one sign-in for all of them. A Workspace key works only in its Workspace.",
      ],
      [
        "On the record",
        "The Audit log shows every write, and the person, key or assistant behind it.",
      ],
    ]),
  ),
  section(
    {
      title: "Free and open source",
      lead: "No paid plans, no trial, no card, and no charge per email.",
      split: true,
    },
    p(
      `The hosted service is **free**: up to ${FREE.workspaces} Workspaces, ${FREE.emailsPerWorkspace} emails in each and unlimited editors, with every feature. Need more? [Write to us](mailto:${SUPPORT_EMAIL}) and say why: limits are raised for free. [See pricing](/pricing/).`,
    ),
    p(
      `Or run it yourself. Livery is open source under ${LICENSE_NAME}, and a self-hosted Livery has no limits. [Get the code on GitHub](${GITHUB}).`,
    ),
  ),
  wrap("section", { class: "section star-section" }, box("inner", starAsk())),
  section(
    { title: "Questions engineers ask before they switch", split: true },
    questions(QUESTIONS),
  ),
  closing(
    "Give your first business its own emails today",
    "Start free, pick a Starter, set the brand and send yourself a test in a few minutes. No card.",
  ),
);

export const home: Page = {
  path: "/",
  title: "Livery: open-source white-label emails for multi-tenant apps",
  description:
    "Each business you serve brands and edits its own transactional emails in Livery's hosted dashboard. Your app sends them with one call. Free and open source.",
  body,
  kind: "home",
  sources: [
    "apps/site/src/pages/home.ts",
    "apps/site/src/facts.ts",
    "apps/site/src/livery.ts",
    "packages/sdk/README.md",
  ],
  things: [softwareThing(), faqThing(QUESTIONS)],
};
