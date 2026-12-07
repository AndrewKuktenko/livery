/**
 * The privacy policy, the terms of service and the data processing agreement: the repository's
 * own documents (`docs/`), so there is one copy of each, as the documentation pages are
 * (docs.ts). Each is an article in the reading column, with no list of pages beside it.
 */
import { box, wrap } from "../content.ts";
import { fromRepo } from "../docs.ts";
import type { Page } from "../layout.ts";

interface Legal {
  path: string;
  file: string;
  /** Its heading, and its name in the footer and the breadcrumbs. */
  name: string;
  title: string;
  description: string;
}

const LEGAL: Legal[] = [
  {
    path: "/privacy/",
    file: "docs/privacy-policy.md",
    name: "Privacy policy",
    title: "Privacy policy: what Livery collects and why | Livery",
    description:
      "What Livery keeps about the people who use it and about the recipients of their emails, who else handles it, how long it is kept, and your rights.",
  },
  {
    path: "/terms/",
    file: "docs/terms-of-service.md",
    name: "Terms of service",
    title: "Terms of service | Livery",
    description:
      "The agreement for using Livery: your Account and content, the emails you send, what isn't allowed, limits, and what happens if either side stops.",
  },
  {
    path: "/dpa/",
    file: "docs/dpa.md",
    name: "Data processing agreement",
    title: "Data processing agreement (DPA) | Livery",
    description:
      "Livery's data processing agreement: what personal data it handles for you and how, its sub-processors, transfers out of Europe and its security measures.",
  },
];

export const legalPages = (): Page[] =>
  LEGAL.map((legal) => ({
    path: legal.path,
    title: legal.title,
    description: legal.description,
    sources: [legal.file],
    trail: [[legal.name, legal.path]],
    body: box(
      "inner legal",
      wrap("article", { class: "prose" }, fromRepo(legal.file, { title: legal.name })),
    ),
  }));
