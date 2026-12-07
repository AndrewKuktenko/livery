import { box, join, list, p, wrap } from "../content.ts";
import type { Page } from "../layout.ts";
import { liveries } from "../livery.ts";
import { closing, pageHead, points, section } from "../parts.ts";

const body = join(
  pageHead(
    "Who Livery is for",
    "Above all, SaaS platforms that send transactional email for many businesses. Also agencies, teams that build emails with AI, and single businesses that want emails to change without a developer.",
  ),
  section(
    {
      title: "Platforms that email on behalf of their customers",
      id: "platforms",
      lead: "20 customers or 500, each expecting its own name on the email, and each with changes to ask for.",
      split: true,
    },
    p(
      "Someone who gets an email should hear from the business they dealt with, not from the software behind it. Without Livery, that takes colour settings, a separate version of each email for every customer, and an engineer for every changed sentence. With it, each business's own people make the change. [How one design goes out in every Workspace's colours](/how-it-works/#one-design-in-every-workspaces-colours).",
    ),
    points(
      [
        [
          "Property management and resident apps",
          "A Workspace per building. Move-in notices, package alerts and rent receipts carry the building's name and address, and its manager edits them.",
        ],
        [
          "Booking and hospitality",
          "A Workspace per property. One booking confirmation goes out as each hotel, in the guest's language when you've added that copy.",
        ],
        [
          "Marketplaces and commerce platforms",
          "A Workspace per seller. Order emails repeat a block for each order line and print amounts in the buyer's format.",
        ],
        [
          "Franchises and multi-location businesses",
          "Head office designs the common emails and locks the legal wording. Each location keeps its own address, phone and sender.",
        ],
      ],
      { ids: true, columns: 2 },
    ),
    liveries(),
    p("What a platform gets:"),
    list([
      "A Workspace made from your app at sign-up, with the customer's Manager invited in the same call.",
      "Common emails each Workspace sends in its own Brand, with Locked blocks.",
      "One key and one way to send, for every customer.",
      "Each business's own AI assistant, if it has one, working in its Workspace only and asking a Manager before anything goes live.",
      "No bill that grows with your customers: Livery is free and open source, with no charge per email. More Workspaces than the hosted limit are [free on request](/pricing/#need-more), or self-host.",
    ]),
  ),
  section(
    {
      title: "Teams that work with AI assistants",
      id: "assistants",
      lead: "Describe the email. An assistant builds it.",
      split: true,
    },
    p(
      "Connect Claude, ChatGPT or a coding agent over MCP and say what you need. The assistant builds the email, previews it and runs the checks. You review and publish.",
    ),
    points(
      [
        [
          "Product and support teams",
          "Ask for a new email, a clearer subject line or a friendlier password reset, and review the draft instead of writing it.",
        ],
        [
          "Teams that write in several languages",
          "Ask for the French or German version. The assistant drafts that locale beside the English.",
        ],
        [
          "Developers with a coding agent",
          "Claude Code or Cursor defines the email in your code, pushes it, drafts the copy and adds the send call.",
        ],
        [
          "What an assistant can't do",
          "It works in one Workspace with your Role, sends tests only to you, and can't publish an email marked critical.",
        ],
      ],
      { columns: 2 },
    ),
    p("See [what you can ask for](/ai/), or [connect an assistant](/docs/mcp/)."),
  ),
  section(
    {
      title: "Agencies and studios",
      id: "agencies",
      lead: "Build for clients without editing their emails forever.",
      split: true,
    },
    p(
      "Give each client a Workspace and invite their people. You set up the emails and the Brand; they keep the wording current. No client sees another's Workspace.",
    ),
    points(
      [
        [
          "Hand over without handing over the code",
          "Clients change copy, pictures and colours in the editor. Variables and sending stay in your code.",
        ],
        [
          "Start each client from your own designs",
          "Save your best emails as Starters and begin each client's emails from them.",
        ],
        [
          "Up to 5 Workspaces, free",
          "The hosted service covers a handful of clients at no cost, and more on request. See [pricing](/pricing/).",
        ],
      ],
      { as: "list" },
    ),
  ),
  section(
    {
      title: "One business with its own app",
      id: "one-business",
      lead: "Your emails live in code, and changing a word takes a pull request.",
      split: true,
    },
    p(
      "Move the words and design to Livery and keep the variables in code. Support fixes a typo, marketing swaps the logo, and no developer is asked.",
    ),
    points(
      [
        [
          "No deploy for a change of wording",
          "A Manager publishes, and your app's next send uses the new Version.",
        ],
        [
          "Keep your provider and its reputation",
          "Emails still go out through the Amazon SES, SendGrid, Mailgun, Resend or SMTP account you already use.",
        ],
        [
          "Free, with your whole team",
          "Up to 10 emails in the Workspace and unlimited editors, at no cost. Livery is open source, so you can also run it yourself.",
        ],
      ],
      { as: "list" },
    ),
  ),
  // Where to read on: one line, with no heading of its own.
  wrap(
    "div",
    { class: "section section-more" },
    box(
      "inner",
      p(
        "[White-label transactional emails](/white-label-transactional-emails/) covers per-tenant branding for SaaS platforms, and [Features](/features/) lists everything Livery does.",
      ),
    ),
  ),
  closing(
    "Try it with your own email",
    "Livery is free and open source, with no card and no trial.",
    ["See how it works", "/how-it-works/"],
  ),
);

export const useCases: Page = {
  path: "/use-cases/",
  title: "Use cases: platforms, agencies and single businesses | Livery",
  description:
    "Who Livery is for: SaaS platforms that email on behalf of their customers, agencies with several clients, single businesses and teams using AI assistants.",
  body,
  trail: [["Use cases", "/use-cases/"]],
  sources: ["apps/site/src/pages/use-cases.ts", "apps/site/src/livery.ts"],
};
