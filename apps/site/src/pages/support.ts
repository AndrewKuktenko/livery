import { action, actions, join, p } from "../content.ts";
import { GITHUB, GITHUB_SPONSORS, LICENSE_NAME, SUPPORT_EMAIL } from "../facts.ts";
import type { Page } from "../layout.ts";
import { closing, pageHead, points, section } from "../parts.ts";

const body = join(
  pageHead(
    "Support Livery",
    `Livery is free and open source under ${LICENSE_NAME}, built by one person. The hosted service costs money to run: servers, the database, file storage and email. Here's how to help keep it going.`,
    { second: ["Star it on GitHub", GITHUB] },
  ),
  section(
    { title: "Ways to help" },
    points(
      [
        [
          "Star it on GitHub",
          `A star helps other developers find Livery. It takes a second: [star the repository](${GITHUB}).`,
        ],
        [
          "Sponsor it",
          `[GitHub Sponsors](${GITHUB_SPONSORS}) pays for the hosted service and for time to build Livery. Any amount, once or monthly. Sponsoring unlocks nothing: everyone gets the same Livery.`,
        ],
        [
          "Tell someone",
          "Know a platform whose customers keep asking to change their emails? Send them [liverymail.com](/). A post or a mention helps more than you'd think.",
        ],
        [
          "Contribute",
          `Issues and pull requests are welcome on [GitHub](${GITHUB}): fixes, Starters, send adapters, documentation.`,
        ],
        [
          "Report a bug",
          `Open an [issue on GitHub](${GITHUB}/issues), or write to [${SUPPORT_EMAIL}](mailto:${SUPPORT_EMAIL}) if it's about your Account or security.`,
        ],
        [
          "Use it, and say what's missing",
          `The most useful thing is a real platform using Livery and saying what got in the way. Write to [${SUPPORT_EMAIL}](mailto:${SUPPORT_EMAIL}).`,
        ],
      ],
      { columns: 2 },
    ),
  ),
  section(
    {
      title: "Where the money goes",
      split: true,
    },
    p(
      "Hosting the API, the editor and the Render server, the Postgres database, file storage for images, and the emails Livery sends for Accounts that haven't connected a provider. What's left buys time to build. With no paid plans, sponsors are how the hosted service keeps running.",
    ),
    actions(
      action("Sponsor on GitHub", GITHUB_SPONSORS),
      action("Star on GitHub", GITHUB, "secondary"),
    ),
  ),
  closing("Or just use it", "That helps too. Free, with no card.", [
    "See how it works",
    "/how-it-works/",
  ]),
);

export const support: Page = {
  path: "/support/",
  title: "Support the project: star, sponsor, contribute | Livery",
  description:
    "Livery is free and open source. Help keep it going: star it on GitHub, sponsor it on GitHub Sponsors, share it, report bugs or contribute code.",
  body,
  trail: [["Support the project", "/support/"]],
  sources: ["apps/site/src/pages/support.ts", "apps/site/src/facts.ts"],
};
