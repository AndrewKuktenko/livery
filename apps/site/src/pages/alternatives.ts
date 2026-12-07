import { box, h3, join, list, p } from "../content.ts";
import { CHECKED, COMPETITORS } from "../competitors.ts";
import { FREE, GITHUB, LICENSE_NAME } from "../facts.ts";
import { longDate, type Page } from "../layout.ts";
import { closing, pageHead, section } from "../parts.ts";

const body = join(
  pageHead(
    "An open-source alternative for white-label transactional emails",
    `Looking for a Beefree SDK, Unlayer, Stripo or Courier alternative? Livery is free and open source (${LICENSE_NAME}): a multi-tenant editor where each business on your platform edits its own transactional emails, in its own brand.`,
    { second: ["Compare them side by side", "/compare/"] },
  ),
  section(
    {
      title: "Pick the tool you're moving from",
      lead: `What it does, and what Livery does differently. Vendors' prices from their own pages, read on ${longDate(CHECKED)}.`,
    },
    box(
      "rivals",
      ...COMPETITORS.map((competitor) =>
        box(
          "rival",
          h3(`${competitor.name} alternative`, { id: competitor.id }),
          p(`**${competitor.name}:** ${competitor.what}. ${competitor.entry}.`),
          p(`**Livery:** ${competitor.whyLivery}`),
          p(`[${competitor.name} compared with Livery](/compare/#${competitor.id})`),
        ),
      ),
    ),
  ),
  section(
    {
      title: "What every switch gets you",
      split: true,
    },
    list(
      [
        `**Free.** Hosted: up to ${FREE.workspaces} Workspaces, ${FREE.emailsPerWorkspace} emails in each, unlimited editors, and more on request. [Pricing](/pricing/).`,
        `**Open source.** ${LICENSE_NAME}, on [GitHub](${GITHUB}). Self-host with no limits.`,
        "**Multi-tenant from the start.** A Workspace for each business, walled off by Postgres row-level security, with its own Brand, sender, people and keys.",
        "**Safe to hand over.** Drafts, publish checks, approval by a Manager, Versions and rollback.",
        "**Your sending stays yours.** Render in your own process with the SDK, or send through Amazon SES, SendGrid, Mailgun, Resend or SMTP.",
      ],
      { class: "ruled" },
    ),
  ),
  closing(
    "Move one email over and see",
    "Start free, pick a Starter, set a Brand and send yourself a test.",
    ["See how it works", "/how-it-works/"],
  ),
);

export const alternatives: Page = {
  path: "/alternatives/",
  title: "Open-source Beefree, Unlayer, Stripo alternative | Livery",
  description:
    "Livery is a free, open-source alternative to Beefree SDK, Unlayer, Stripo, Courier and Knock for white-label, multi-tenant transactional email templates.",
  body,
  trail: [["Alternatives", "/alternatives/"]],
  sources: ["apps/site/src/pages/alternatives.ts", "apps/site/src/competitors.ts"],
};
