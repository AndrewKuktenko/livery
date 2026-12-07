import { join, p } from "../content.ts";
import { FOUNDER, FOUNDER_LINKEDIN, GITHUB, LICENSE_NAME, SUPPORT_EMAIL } from "../facts.ts";
import type { Page } from "../layout.ts";
import { closing, pageHead, points, section } from "../parts.ts";

/**
 * Who builds Livery, said plainly (the owner's call, 2026-11-17: buyers read the site as a
 * one-person vendor and found nobody named), and what a customer keeps if it stops. The page
 * tells no more of the founder than the owner gave: a name and a LinkedIn profile.
 */
const body = join(
  pageHead(
    "About Livery: who builds it, and what stays yours",
    `Livery is built and run by one person, ${FOUNDER}. This page says why it exists, and what you keep if it ever stops.`,
  ),
  section(
    {
      title: "Who builds it",
      split: true,
    },
    p(
      `I'm ${FOUNDER}. I design, build and run Livery myself, and Livery is new. When you write to [${SUPPORT_EMAIL}](mailto:${SUPPORT_EMAIL}), I'm the one who answers. You can see who I am [on LinkedIn](${FOUNDER_LINKEDIN}).`,
    ),
    p(
      "A product from one person is a fair thing to be wary of. So the rest of this page is about what doesn't depend on me.",
    ),
  ),
  section(
    {
      title: "Why Livery exists",
      split: true,
    },
    p(
      "A product that sends email for other businesses ends up building the same things. First settings for each customer's logo and colours. Then a separate version of an email for the customer who wants other words. Then an editor, so customers stop asking. Until it's all built, every “can you change our email?” lands on an engineer.",
    ),
    p(
      "Livery is that work, done once. Each business gets a Workspace with its own Brand, its own people and its own editor. Your app names the business and the email, and sends. [See how it works](/how-it-works/).",
    ),
  ),
  section(
    {
      title: "If Livery stopped",
      id: "if-livery-stopped",
      lead: "A small company can stop. Here is what you'd keep, because of how Livery is built.",
    },
    points(
      [
        [
          "Your app keeps sending",
          "The SDK renders inside your app from the last Version it downloaded, and keeps that Version on disk. By default that's the OS temp directory, so set `cacheDir` to a directory that survives your deploys. Then, with Livery gone, your app would go on sending the emails it has.",
        ],
        [
          "Your emails can leave as HTML",
          "Each email has Export HTML in its menu (Download a copy, with developer details off), with each plain detail left as a `{{ }}` placeholder for another tool to fill in. It's part of the dashboard, so it works while Livery is running: a way out before a shutdown, not after.",
        ],
        [
          "Sending was never Livery's",
          "Emails go out through your own provider, from your own domain. Your deliverability, your logs and your reputation don't move.",
        ],
        [
          "A Render server you host keeps rendering",
          "The Render server's Docker image runs on your infrastructure, and renders from its disk cache while Livery is unreachable.",
        ],
        [
          "The code is yours to run",
          `Livery is open source under ${LICENSE_NAME}. The whole of it, dashboard and API included, is on [GitHub](${GITHUB}), and you can run it on your own servers.`,
        ],
      ],
      { columns: 2 },
    ),
    p(
      "What would stop on the hosted service: the dashboard, publishing, assistants and `POST /v1/send` all run on Livery's servers. You couldn't change an email there any more, and sends through `POST /v1/send` would fail. If that matters to you, render with the SDK, or run Livery yourself. [What Livery stores, and where](/security/).",
    ),
  ),
  section(
    {
      title: "Reach me",
      split: true,
    },
    p(
      `Questions before you sign up, a limit that doesn't fit, or something the site doesn't say: write to [${SUPPORT_EMAIL}](mailto:${SUPPORT_EMAIL}).`,
    ),
  ),
  closing(
    "Try it with one business",
    "Start with a free Workspace and send yourself a test. No card.",
    ["See how it works", "/how-it-works/"],
  ),
);

export const about: Page = {
  path: "/about/",
  title: "About Livery: who builds it and what stays yours",
  description: `Livery is built and run by one person, ${FOUNDER}. Why it exists, and what stays yours if it ever stops: the emails your app has, your provider and your domain.`,
  body,
  trail: [["About", "/about/"]],
  sources: ["apps/site/src/pages/about.ts", "apps/site/src/facts.ts"],
};
