/**
 * The other ways to let each business on a platform edit its own emails, as the Compare,
 * Alternatives and Pricing pages state them. Every fact comes from `founder/competitors.md` and
 * `founder/competitors.csv` (each vendor's own pages, read on `CHECKED`): change one only after
 * reading the vendor's page again, and move the date with it. Where a source doesn't say, the
 * site says "Not stated" rather than guess.
 */

/** The day the vendors' pages were read. */
export const CHECKED = "2026-11-26";

export interface Competitor {
  /** The anchor on the Compare and Alternatives pages: `/alternatives/#unlayer`. */
  id: string;
  name: string;
  /** What it is, in a few words. */
  what: string;
  /** The cheapest plan that does the job, as the vendor's pricing page put it. */
  entry: string;
  /** The Compare table's cells. */
  businessesEdit: string;
  approval: string;
  versions: string;
  /** Whether each email goes through the vendor when it's sent. */
  sendPath: string;
  /** A short, fair account: what it does well, what you still build. */
  summary: string;
  /** When it is the better choice than Livery. */
  better: string;
  /** Why someone looking for an alternative to it might choose Livery. */
  whyLivery: string;
}

export const COMPETITORS: Competitor[] = [
  {
    id: "beefree-sdk",
    name: "Beefree SDK",
    what: "An embeddable drag-and-drop email editor",
    entry: "$400 a month (100 users, white-labelled); free for prototypes",
    businessesEdit: "You build Workspaces around its editor",
    approval: "You build it",
    versions: "You build it",
    sendPath: "No: an editor only",
    summary:
      "A drag-and-drop editor you embed in your own product, white-labelled from its Essentials plan. Keeping each business's emails apart, approving changes, keeping Versions and sending are left to you.",
    better:
      "You want the editor inside your own product and have engineers to build tenancy, approval and sending around it.",
    whyLivery:
      "Livery comes with the parts Beefree leaves to you: a walled-off Workspace for each business, drafts a Manager approves, Versions with rollback, and sending through your own provider. It's free and open source.",
  },
  {
    id: "unlayer",
    name: "Unlayer",
    what: "An embeddable email, page and document builder",
    entry: "$250 a month (white-label from this plan); free tier",
    businessesEdit: "You build Workspaces around its editor",
    approval: "You build it",
    versions: "You build it",
    sendPath: "No: an editor only",
    summary:
      "A builder you embed in your app, with white-labelling from its Launch plan. Like the other editor SDKs, it gives you the editor and leaves tenancy, approval, Versions and sending to you.",
    better:
      "You need the editor embedded in your own product today, and building the rest is work your team wants to own.",
    whyLivery:
      "Livery gives each business a Workspace of its own, with its own Brand, people and keys, plus approval, Versions and sending, at no cost. You call one API to send. Businesses edit in Livery's hosted dashboard; an editor you embed in your own product is planned, with no date yet.",
  },
  {
    id: "stripo",
    name: "Stripo plugin",
    what: "The Stripo email editor, embeddable",
    entry: "$100 a month (400 unique emails a month, unlimited users); free for 100",
    businessesEdit: "You build Workspaces around its editor",
    approval: "You build it",
    versions: "You build it",
    sendPath: "No: an editor only",
    summary:
      "Stripo's editor as a plugin for SaaS products, ESPs and CRMs, with unlimited users on every plan. Its plans are counted in unique emails a month. Tenancy, approval, Versions and sending are yours to build.",
    better:
      "You want Stripo's editor and templates inside your own product, and your volume of unique emails fits its plans.",
    whyLivery:
      "Livery isn't priced by emails: the hosted service is free, and a self-hosted Livery has no limits. Each business gets its own Workspace, and changes go live only when a Manager publishes them.",
  },
  {
    id: "topol",
    name: "Topol.io plugin",
    what: "An embeddable white-label email editor",
    entry: "$70 a month (50 users)",
    businessesEdit: "You build Workspaces around its editor",
    approval: "You build it",
    versions: "You build it",
    sendPath: "No: an editor only",
    summary:
      "A white-label editor to embed, priced by users, with the lowest entry price of the editor SDKs. As with the others, you build what surrounds it.",
    better: "You want a low-cost editor embedded in your own product and will build the rest.",
    whyLivery:
      "Livery is the editor and what surrounds it: Workspaces, Brand settings, approval, Versions and sending, free to use or to run yourself.",
  },
  {
    id: "courier",
    name: "Courier",
    what: "A notification API across channels, with Courier Create, an editor you embed",
    entry:
      "Free to 10,000 sends a month, then $0.005 a send; multi-tenant support listed under Enterprise",
    businessesEdit: "Yes: tenants, and Courier Create in your product",
    approval: "Not described",
    versions: "Yes",
    sendPath: "Yes: Courier sends for you",
    summary:
      "Courier sends notifications across channels, email, SMS and push among them, and Courier Create lets your customers design their own messages inside your product. Its pricing page lists multi-tenant support under Enterprise, while its own guide says per-tenant branding is on every plan; the plan Courier Create needs isn't stated. Its pages describe no approval step before a customer's change goes live.",
    better:
      "You want one service for email, SMS and push together, or an editor embedded in your own product now.",
    whyLivery:
      "With Livery your emails don't depend on a vendor at send time: the SDK renders the last published Version in your own process, or Livery sends through your own provider. A Manager approves each change before it goes live, and there's no charge per send.",
  },
  {
    id: "knock",
    name: "Knock",
    what: "Notification infrastructure across channels",
    entry: "$250 a month plus usage; per-tenant branding on Enterprise",
    businessesEdit: "Logo and colours only, on Enterprise; no editor for them",
    approval: "Not described",
    versions: "Yes",
    sendPath: "Yes: Knock sends for you",
    summary:
      "Knock runs notification workflows across channels. Per-tenant branding is limited to a logo and colours, and only on Enterprise. There's no editor for your customers to change their own emails.",
    better: "You need multi-channel workflows more than customers who edit their own emails.",
    whyLivery:
      "In Livery each business edits its whole email, words and layout as well as logo and colours, in its own Workspace, and a person approves it. It's free, with no Enterprise plan to reach.",
  },
  {
    id: "suprsend",
    name: "SuprSend",
    what: "Notification infrastructure with per-tenant customisation",
    entry: "$250 a month (annual) plus a multi-tenancy add-on; included on Enterprise",
    businessesEdit: "With the multi-tenancy add-on",
    approval: "Not described",
    versions: "Not stated",
    sendPath: "Yes: SuprSend sends for you",
    summary:
      "Notification infrastructure with an embeddable template engine. Multi-tenancy is an add-on on its Business plan and part of Enterprise.",
    better: "You want notification infrastructure across channels, with tenancy as part of it.",
    whyLivery:
      "Livery's Workspaces aren't an add-on: every Account has them, free. Your emails can render in your own process, so sending never waits on Livery.",
  },
  {
    id: "novu",
    name: "Novu",
    what: "Open-source notification infrastructure with a block email editor",
    entry: "Pro from $30 a month (block email editor); its multi-tenant plan isn't stated",
    businessesEdit: "No editor for your customers",
    approval: "Not stated",
    versions: "Not stated",
    sendPath: "Not stated",
    summary:
      "Open-source notification infrastructure with a block email editor for your own team. An editor for your customers to change their own emails is yours to build.",
    better: "You need open-source infrastructure for notifications on several channels.",
    whyLivery:
      "Livery is open source too, and made for the part Novu leaves open: each business on your platform editing its own emails, in its own Brand, with a person approving them.",
  },
  {
    id: "react-email-mjml",
    name: "React Email and MJML",
    what: "Free libraries for writing emails in code",
    entry: "Free",
    businessesEdit: "No: a developer changes the code",
    approval: "Your code review",
    versions: "Your git history",
    sendPath: "No",
    summary:
      "Good ways for developers to write emails as code. Your customers edit nothing: every change they want is a ticket for an engineer.",
    better:
      "Your customers never ask to change their emails, and your team is happy to own every template.",
    whyLivery:
      "Livery hands those changes to the businesses themselves. Developers can still define emails in code (`livery push`), and the people they're for edit them in the editor.",
  },
];

/** Livery's own row in the Compare table. */
export const LIVERY_ROW = {
  name: "Livery",
  entry: "Free, hosted or self-hosted",
  businessesEdit: "Yes, each in its own Workspace",
  approval: "Yes: a Manager publishes",
  versions: "Yes",
  sendPath: "No: the SDK renders in your own process",
};
