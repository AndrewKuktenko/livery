import { action, actions, box, join, list, p, table } from "../content.ts";
import { CHECKED, COMPETITORS } from "../competitors.ts";
import {
  FREE,
  FREE_LIMITS,
  GITHUB,
  LICENSE_NAME,
  LICENSE_URL,
  SIGN_UP,
  SUPPORT_EMAIL,
} from "../facts.ts";
import { longDate, type Page } from "../layout.ts";
import {
  closing,
  faqThing,
  pageHead,
  planCard,
  questions,
  section,
  softwareThing,
  type Question,
} from "../parts.ts";

const CONTACT = `mailto:${SUPPORT_EMAIL}?subject=More%20room%20on%20Livery`;

const QUESTIONS: Question[] = [
  {
    question: "Why is Livery free?",
    answer: [
      "Because a platform shouldn't have to bet its customers' emails on a small company's prices or its future. Livery is built by [one person](/about/). Open source means the code stays yours to run whatever happens, and a free hosted service means anyone can try it without asking for a budget.",
    ],
  },
  {
    question: "Is it really free? What's the catch?",
    answer: [
      `Yes. There are no paid plans, no trial and no card. The hosted service has limits so that it stays affordable to run: up to ${FREE.workspaces} Workspaces, ${FREE.emailsPerWorkspace} emails in each, and ${FREE.sendsPerMonth.toLocaleString("en-US")} emails a month sent by Livery itself. There's no uptime guarantee, and support is by email.`,
    ],
  },
  {
    question: "What if I need more Workspaces or emails?",
    answer: [
      `Write to [${SUPPORT_EMAIL}](${CONTACT}) and say what you need. For a genuine need, such as a platform with more businesses than ${FREE.workspaces}, the limit is raised, for free. Or run Livery yourself, with no limits at all.`,
    ],
  },
  {
    question: "Can I self-host Livery?",
    answer: [
      `Yes. The code is on [GitHub](${GITHUB}): the API, the editor, the SDK and the Render server. A self-hosted Livery has no limits on Workspaces, emails or editors. You run its Postgres database and connect your own email provider.`,
    ],
  },
  {
    question: "What's the license?",
    answer: [
      `[${LICENSE_NAME}](${LICENSE_URL}), the GNU Affero General Public License. You can use, change and run Livery, commercially too. If you change it and offer it to others over a network, you share those changes under the same license.`,
    ],
  },
  {
    question: "Is there a charge for each email sent?",
    answer: [
      `No. Emails your own provider sends (Amazon SES, SendGrid, Mailgun, Resend or SMTP) have no Livery limit. Until you connect one, Livery sends up to ${FREE.sendsPerDay} emails a day and ${FREE.sendsPerMonth.toLocaleString("en-US")} a month for you.`,
    ],
  },
  {
    question: "What counts as an email?",
    answer: [
      "Each email you make, such as a booking confirmation or a receipt. It counts once, in however many languages it's written and however many Versions it has.",
    ],
  },
  {
    question: "What happens when we reach a limit?",
    answer: [
      "Nothing is removed and sending doesn't stop. You can't add another Workspace or email until you make room or ask for more.",
    ],
  },
  {
    question: "How can I help pay for it?",
    answer: [
      "Running the hosted service costs money. Starring the project, sponsoring it and telling others about it all help: [support the project](/support/).",
    ],
  },
];

/** The editor SDKs' and notification services' entry prices, from the Compare page's sources. */
const CATEGORY = COMPETITORS.filter((competitor) => competitor.id !== "react-email-mjml");

const body = join(
  pageHead(
    "Livery is free. All of it.",
    `Livery is free and open source under ${LICENSE_NAME}. Use the hosted service at no cost, or run it on your own servers with no limits. No paid plans, no trial, no card.`,
    { second: ["Get the code on GitHub", GITHUB] },
  ),
  section(
    { title: "Two ways to use it", id: "plans" },
    box(
      "plans plans-two",
      planCard({
        id: "free",
        name: "Free forever",
        who: "Hosted by Livery at app.liverymail.com. Sign up and start.",
        price: "$0",
        priceNote: "forever",
        holds: [...FREE_LIMITS, "Every feature, for every Workspace"],
        action: ["Start free", SIGN_UP, "primary"],
      }),
      planCard({
        id: "self-host",
        name: "Self-host",
        who: `The same code on your own servers, under ${LICENSE_NAME}.`,
        price: "$0",
        priceNote: "no limits",
        holds: [
          "Unlimited Workspaces, emails and editors",
          "Every feature, for every Workspace",
          "Your own Postgres and your own email provider",
          "Your data never leaves your servers",
        ],
        action: ["Get the code on GitHub", GITHUB, "secondary"],
      }),
    ),
  ),
  section(
    {
      title: "Need more? Contact us",
      id: "need-more",
      lead: `If the hosted limits are too small for what you're building, write and say what you need. For a genuine need, limits are raised for free.`,
      split: true,
    },
    p(
      `A platform with more than ${FREE.workspaces} businesses, a business with more than ${FREE.emailsPerWorkspace} emails, a send volume beyond the built-in allowance: write to [${SUPPORT_EMAIL}](${CONTACT}). [The founder](/about/) answers.`,
    ),
    actions(action("Contact us", CONTACT), action("Self-host instead", GITHUB, "secondary")),
  ),
  section(
    {
      title: "Every feature is included",
      lead: "Nothing is held back for a higher plan, because there isn't one.",
      split: true,
    },
    list(
      [
        "The [editor](/features/#designing-emails), Starters and Brand settings",
        "[Common emails and Locked blocks](/features/#one-account-many-businesses) across Workspaces",
        "[Drafts, publish checks, Versions and rollback](/features/#publishing-safely)",
        "The [SDK, CLI, API and Render server](/features/#for-developers)",
        "[MCP for AI assistants](/ai/): Claude, ChatGPT, Cursor",
        "[Sending through your own provider](/features/#sending): Amazon SES, SendGrid, Mailgun, Resend or SMTP",
      ],
      { class: "ruled" },
    ),
  ),
  section(
    {
      title: "What free doesn't include",
      lead: "So nobody is surprised later.",
      split: true,
    },
    list(
      [
        "No uptime guarantee (SLA) on the hosted service.",
        `Support is by email, at [${SUPPORT_EMAIL}](mailto:${SUPPORT_EMAIL}), from the person who builds Livery.`,
        "No marketing campaigns, contact lists, SMS or push: Livery is for transactional emails.",
      ],
      { class: "ruled" },
    ),
  ),
  section(
    {
      title: "What the rest of the category charges",
      lead: `Entry prices from each vendor's own pricing page, read on ${longDate(CHECKED)}. [See the full comparison](/compare/).`,
    },
    table(
      ["", "What it is", "Entry price"],
      [
        ["Livery", "The editor, Workspaces, approval and sending", "Free; self-hosted, free"],
        ...CATEGORY.map((competitor) => [
          `[${competitor.name}](/compare/#${competitor.id})`,
          competitor.what,
          competitor.entry,
        ]),
      ],
      "stack",
    ),
  ),
  section({ title: "Questions about pricing", split: true }, questions(QUESTIONS)),
  closing("Start free", "No card, no trial clock, no plan to upgrade to.", [
    "Compare the options",
    "/compare/",
  ]),
);

export const pricing: Page = {
  path: "/pricing/",
  title: "Pricing: free and open source, no paid plans | Livery",
  description: `Livery is 100% free and open source (${LICENSE_NAME}). Hosted: ${FREE.workspaces} Workspaces, ${FREE.emailsPerWorkspace} emails each, unlimited editors. Self-host with no limits.`,
  body,
  trail: [["Pricing", "/pricing/"]],
  sources: [
    "apps/site/src/pages/pricing.ts",
    "apps/site/src/facts.ts",
    "apps/site/src/competitors.ts",
  ],
  things: [softwareThing(), faqThing(QUESTIONS)],
};
