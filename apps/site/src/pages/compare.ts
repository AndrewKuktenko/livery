import { box, h3, join, list, p, table } from "../content.ts";
import { CHECKED, COMPETITORS, LIVERY_ROW } from "../competitors.ts";
import { GITHUB, LICENSE_NAME } from "../facts.ts";
import { longDate, type Page } from "../layout.ts";
import { closing, pageHead, section } from "../parts.ts";

const HEAD = [
  "",
  "Each business edits its own emails",
  "Approval before it goes live",
  "Versions and rollback",
  "Emails go through the vendor when sent",
  "Entry price",
];

const body = join(
  pageHead(
    "Livery compared with the alternatives",
    "Four ways to let each business on your platform edit its own transactional emails: an editor SDK, a notification service, email code libraries, or Livery. What each gives you, what you still build, and where your emails pass through.",
    { second: ["See the alternatives", "/alternatives/"] },
  ),
  section(
    {
      title: "At a glance",
      lead: `From each vendor's own pages, read on ${longDate(CHECKED)}. "Not described" means their pages don't mention it, not that it can't be done.`,
    },
    table(
      HEAD,
      [
        [
          `**${LIVERY_ROW.name}** (free, open source)`,
          LIVERY_ROW.businessesEdit,
          LIVERY_ROW.approval,
          LIVERY_ROW.versions,
          LIVERY_ROW.sendPath,
          LIVERY_ROW.entry,
        ],
        ...COMPETITORS.map((competitor) => [
          `[${competitor.name}](#${competitor.id})`,
          competitor.businessesEdit,
          competitor.approval,
          competitor.versions,
          competitor.sendPath,
          competitor.entry,
        ]),
        [
          "Build it yourself",
          "Yes, once built",
          "Once built",
          "Once built",
          "No",
          "Your team's time, and its upkeep",
        ],
      ],
      "stack versus",
    ),
  ),
  section(
    {
      title: "Each option, honestly",
      lead: "What each does well, what it leaves to you, and when it's the better choice.",
    },
    box(
      "rivals",
      ...COMPETITORS.map((competitor) =>
        box(
          "rival",
          h3(competitor.name, { id: competitor.id }),
          p(competitor.summary),
          p(`**Choose ${competitor.name} when** ${lowerFirst(competitor.better)}`),
          p(`[Livery as a ${competitor.name} alternative](/alternatives/#${competitor.id})`),
        ),
      ),
    ),
  ),
  section(
    {
      title: "When Livery fits",
      split: true,
    },
    list(
      [
        "Your customers keep asking for their own logo, colours and words in confirmations and receipts, and each request becomes an engineering ticket.",
        "You want them to make the change themselves, with a person approving it before it goes live.",
        "You don't want a vendor between your app and your customers' inboxes: the SDK renders the last published Version in your own process, and keeps sending if Livery is down.",
        `You want software you can read and run yourself: Livery is open source under ${LICENSE_NAME}, on [GitHub](${GITHUB}).`,
      ],
      { class: "ruled" },
    ),
  ),
  section(
    {
      title: "What Livery doesn't do yet",
      lead: "The part most comparison pages leave out.",
      split: true,
    },
    list(
      [
        "Import existing HTML, React Email or MJML templates: each email is rebuilt once from blocks or a Starter, or defined in code.",
        "Sit inside your own product: each business signs in to Livery's dashboard. An editor you can embed is planned, with no date yet.",
        "SMS, push or marketing campaigns.",
      ],
      { class: "ruled" },
    ),
  ),
  closing("Try it on one of your emails", "Free, with no card. Or run it yourself from GitHub.", [
    "Read the quickstart",
    "/docs/",
  ]),
);

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

export const compare: Page = {
  path: "/compare/",
  title: "Compare Livery, Beefree, Unlayer, Stripo, Courier | Livery",
  description:
    "Livery vs Beefree SDK, Unlayer, Stripo, Courier and Knock: who lets each business edit its own transactional emails, who approves, who sits in your send path.",
  body,
  trail: [["Compare", "/compare/"]],
  sources: ["apps/site/src/pages/compare.ts", "apps/site/src/competitors.ts"],
};
