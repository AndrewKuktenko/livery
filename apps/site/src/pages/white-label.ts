import { code, join, list, p } from "../content.ts";
import { codeUnder } from "../docs.ts";
import type { Page } from "../layout.ts";
import { liveries } from "../livery.ts";
import {
  closing,
  pageHead,
  points,
  questions,
  faqThing,
  section,
  type Question,
} from "../parts.ts";

const QUESTIONS: Question[] = [
  {
    question: "What are white-label transactional emails?",
    answer: [
      "Emails your product sends for a customer, such as a booking confirmation or a receipt, carrying the customer's name, logo, colours and sender instead of yours. The recipient dealt with that business, so the email should look like theirs.",
    ],
  },
  {
    question: "Can each customer send from its own address?",
    answer: [
      "Yes. Each Workspace has its own sender in its Brand, and can have its own email provider connection. The domain must be verified with that provider. With the SDK, emails go out through whatever your code sends with.",
    ],
  },
  {
    question: "Do my customers see Livery's name?",
    answer: [
      "Their recipients don't: the emails carry only the customer's Brand. The customer's own people do when they sign in to edit, since the editor is Livery's dashboard, not a screen in your product.",
      "An editor you can embed in your own product is planned, with no date yet.",
    ],
  },
  {
    question: "How many customers can one Account hold?",
    answer: [
      "Up to 5 Workspaces on the free hosted service, and more for free on request. A self-hosted Livery has no limit. See [pricing](/pricing/).",
    ],
  },
];

const body = join(
  pageHead(
    "White-label transactional emails for your SaaS customers",
    "Emails you send for a customer should look like that customer sent them. Livery gives each one a Workspace with its own logo, colours, sender and editor, so your code holds no per-customer templates.",
    // What the page promises, shown before it is explained: one email as three businesses.
    { more: [liveries()] },
  ),
  section(
    {
      title: "What per-tenant email branding takes",
      lead: "Multi-tenant products build it in stages, and each stage is more to keep running.",
      split: true,
    },
    list(
      [
        "**A logo and a colour.** Settings for each customer.",
        "**A sender.** Each customer wants its own name and reply address, then its own domain.",
        "**Wording.** One customer wants a different greeting, so you keep a separate version of the email for it.",
        "**An editor.** Customers want to change emails themselves, so you build one, with previews, test sends and undo.",
        "**Safety.** Someone breaks an important email. Now you need drafts, checks before anything goes live, and a way to go back.",
      ],
      { ordered: true },
    ),
    p(
      "Livery is all five, already built. Each customer fills in a Brand page for its logo, colours and sender, and gets the editor, drafts, publish checks and rollback. It can also ask its own AI assistant; a person publishes what it drafts.",
    ),
  ),
  section(
    {
      title: "How Livery does it",
      split: true,
    },
    points([
      [
        "Each customer is a Workspace",
        "It holds one customer's emails, Brand (logo, colours, font, sender), address and phone, people and keys. Your app makes one by API at sign-up.",
      ],
      [
        "Design once, send in every Brand",
        "Design a common email once and publish it to every Workspace. Each sends it in its own Brand. Lock the blocks customers shouldn't change.",
      ],
      [
        "Customers edit their own",
        "Invite each customer's people. Editors draft, a Manager publishes, and every publish is a Version they can roll back.",
      ],
      [
        "Or they ask their assistant",
        "A customer's Manager connects Claude or ChatGPT and asks for the change. It drafts it in their Brand for the Manager to publish. See [AI assistants](/ai/).",
      ],
      [
        "One code path",
        "Your app sends `booking.confirmed` and names the Workspace. No branching per customer.",
      ],
    ]),
    code(
      "ts",
      codeUnder("README.md", "Make a Workspace for each business you serve"),
      "Make a Workspace when a customer signs up",
    ),
    p(
      "See [How it works](/how-it-works/#one-design-in-every-workspaces-colours), [Workspaces by API](/docs/workspaces/) and [the features for many businesses](/features/#one-account-many-businesses).",
    ),
  ),
  section(
    {
      title: "What stays yours",
      split: true,
    },
    points(
      [
        [
          "Your email provider",
          "Livery sends through the Amazon SES, SendGrid, Mailgun, Resend or SMTP account you connect, per Account or per Workspace.",
        ],
        [
          "Your recipients' data",
          "With the SDK, emails render inside your own process, and the data never reaches Livery.",
        ],
        [
          "When to send",
          "No queues, schedules or campaigns. Your app decides when an email goes and to whom.",
        ],
        [
          "Your margin",
          "Livery is free and open source, and never charges per email. See [pricing](/pricing/).",
        ],
      ],
      { columns: 2 },
    ),
  ),
  section({ title: "Questions about white-label emails", split: true }, questions(QUESTIONS)),
  closing(
    "See the email your customer's customer gets",
    "Start free with a Workspace, set its Brand and send yourself a test. No card needed.",
    ["See how it works", "/how-it-works/"],
  ),
);

export const whiteLabel: Page = {
  path: "/white-label-transactional-emails/",
  title: "White-label transactional emails for SaaS customers | Livery",
  description:
    "Send transactional emails in each customer's own logo, colours and sender. Per-tenant email branding for multi-tenant SaaS, with an editor your customers use.",
  body,
  trail: [["White-label transactional emails", "/white-label-transactional-emails/"]],
  sources: ["apps/site/src/pages/white-label.ts", "apps/site/src/livery.ts", "README.md"],
  things: [faqThing(QUESTIONS)],
};
