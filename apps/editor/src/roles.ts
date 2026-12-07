import type { AccountRole, Role } from "@livery/contract";

/** A Workspace Role, as the editor names it. */
export const ROLE_NAMES = {
  manager: "Manager",
  editor: "Editor",
  viewer: "Viewer",
} as const satisfies Record<Role, string>;

/** "a Manager", for sentences. */
export const ROLE_WITH_ARTICLE = {
  manager: "a Manager",
  editor: "an Editor",
  viewer: "a Viewer",
} as const satisfies Record<Role, string>;

/** What each Role may do, in a line. */
export const ROLE_HINTS = {
  manager: "Publishes, invites people, and changes the workspace's settings.",
  editor: "Changes emails and asks a Manager to publish them.",
  viewer: "Looks at emails and sends themselves tests.",
} as const satisfies Record<Role, string>;

/** An Account role, as the editor names it. */
export const ACCOUNT_ROLE_NAMES = {
  owner: "Account owner",
  admin: "Account admin",
} as const satisfies Record<AccountRole, string>;
