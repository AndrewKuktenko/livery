/**
 * The site's running example: one booking confirmation, as three Workspaces send it. The hotels,
 * their towns and their addresses are invented (no business found under these names, 2026-11-15),
 * so the site never shows a real business as if it used Livery. The home page's demo switches
 * between them; other pages show them side by side.
 */
import type { Piece } from "./content.ts";

export const WORKSPACES = [
  { slug: "quillmoor-hotel", name: "Quillmoor Hotel", address: "410 Grand Avenue, Larkmere" },
  { slug: "bramblecove-lodge", name: "Bramblecove Lodge", address: "12 Quay Road, Bramblecove" },
  {
    slug: "saltwhistle-inn",
    name: "Saltwhistle Inn",
    address: "3 Shoreline Drive, Saltwhistle Bay",
  },
] as const;

export type WorkspaceSlug = (typeof WORKSPACES)[number]["slug"];

export const LOGOS: Record<WorkspaceSlug, string> = {
  "quillmoor-hotel": `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11.5" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="3.5"/><path d="M14.5 15.5 20 21" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/></svg>`,
  "bramblecove-lodge": `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a3 3 0 0 1 1.2 5.75V10H17v2h-3.8v7.86A6.5 6.5 0 0 0 18.4 14H21a9 9 0 0 1-18 0h2.6a6.5 6.5 0 0 0 5.2 5.86V12H7v-2h3.8V7.75A3 3 0 0 1 12 2z" fill="currentColor"/></svg>`,
  "saltwhistle-inn": `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 9c2.5 0 2.5-3 5-3s2.5 3 5 3 2.5-3 5-3 2.5 3 5 3v3c-2.5 0-2.5-3-5-3s-2.5 3-5 3-2.5-3-5-3-2.5 3-5 3zm0 7c2.5 0 2.5-3 5-3s2.5 3 5 3 2.5-3 5-3 2.5 3 5 3v3c-2.5 0-2.5-3-5-3s-2.5 3-5 3-2.5-3-5-3-2.5 3-5 3z" fill="currentColor"/></svg>`,
};

/** "Quillmoor Hotel, Bramblecove Lodge and Saltwhistle Inn". */
export const EXAMPLE_NAMES = `${WORKSPACES.slice(0, -1)
  .map((workspace) => workspace.name)
  .join(", ")} and ${WORKSPACES.at(-1)!.name}`;

/**
 * The same email three times, each in its Workspace's Brand: a picture, described for readers
 * who can't see it, and said to be an example, since the hotels aren't customers.
 */
export const liveries = (): Piece => ({
  html: `<figure class="liveries-figure"><div class="liveries" role="img" aria-label="One booking confirmation email shown three times, as Quillmoor Hotel in green, Bramblecove Lodge in amber with a serif face, and Saltwhistle Inn in blue with a rounded button.">${WORKSPACES.map(
    (workspace) => `<div class="livery" data-workspace="${workspace.slug}">
  <p class="email-logo"><span class="logo logo-${workspace.slug}">${LOGOS[workspace.slug]}</span>${workspace.name}</p>
  <p class="email-title">Your stay is confirmed, Ada</p>
  <p>Reference B-1042, May 12, 3 nights.</p>
  <p><span class="email-button">View your booking</span></p>
  <p class="email-foot">${workspace.name}, ${workspace.address}</p>
</div>`,
  ).join(
    "",
  )}</div><figcaption>An example: one booking confirmation, sent as three hotels on one platform.</figcaption></figure>`,
  md: `In this example, the same \`booking.confirmed\` email goes out as three hotels, ${EXAMPLE_NAMES}, each in its own logo, colours, font and sender.`,
});
