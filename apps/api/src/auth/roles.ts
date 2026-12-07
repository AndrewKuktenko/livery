import { ACCOUNT_ROLES, ROLES, type AccountRole, type Role } from "@livery/contract";

/**
 * What a Member may do in a Workspace (docs/adr/0048). Viewers read and send themselves tests.
 * Editors also draft, send a published email from the editor to up to 50 people, manage (not make) their own
 * developer keys (routes/keys.ts, ADR 0023) and ask for a publish:
 * their publish is a Publish request a Manager approves. Managers also publish, roll back,
 * approve publish requests, and manage Workspace keys, Members, Workspace settings (critical
 * Templates among them), the Workspace's name, and how it sends (its Sending method
 * and Provider connection, docs/adr/0051). An Account's Owners and Admins act as
 * Managers in every Workspace of it. A developer key carries its member's permissions, looked up on
 * every request, so changing a member's role changes what their keys can do.
 */
export const PERMISSIONS = [
  "read",
  "testSend",
  "draft",
  "send",
  "publish",
  "rollback",
  "manageKeys",
  "manageMembers",
  "readAudit",
  "manageSettings",
  "renameWorkspace",
  "manageSending",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const VIEWER: readonly Permission[] = ["read", "testSend"];
const EDITOR: readonly Permission[] = [...VIEWER, "draft", "send"];

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  manager: PERMISSIONS,
  editor: EDITOR,
  viewer: VIEWER,
};

/** `members.role` is plain text in the database; this narrows it. */
export function isRole(role: string): role is Role {
  return (ROLES as readonly string[]).includes(role);
}

export function roleCan(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/**
 * What an Account's Owners and Admins may do in the Account itself, on top of acting as Managers
 * in each of its Workspaces. Admins see its Workspaces and people, create Workspaces and make
 * other Admins, make Account keys and see and revoke every key in it (docs/adr/0055), set
 * how its Workspaces send (docs/adr/0051), and make and publish its common Templates and common
 * templates (docs/adr/0060), set the Theme new Workspaces start with (docs/adr/0063), and add,
 * change and remove the Account's fields, which every email of it can use; Owners
 * also make Owners, see its plan, rename it and delete it (docs/adr/0075), and set up the domain
 * every Workspace of it sends from (docs/adr/0078).
 */
export const ACCOUNT_PERMISSIONS = [
  "readAccount",
  "createWorkspaces",
  "manageAdmins",
  "manageKeys",
  "manageSending",
  "manageCommonTemplates",
  "manageTheme",
  "manageFields",
  "manageOwners",
  "manageSendingDomain",
  "readPlan",
  "renameAccount",
  "answerHeardFrom",
  "deleteAccount",
] as const;

export type AccountPermission = (typeof ACCOUNT_PERMISSIONS)[number];

const ACCOUNT_ROLE_PERMISSIONS: Record<AccountRole, readonly AccountPermission[]> = {
  owner: ACCOUNT_PERMISSIONS,
  admin: [
    "readAccount",
    "createWorkspaces",
    "manageAdmins",
    "manageKeys",
    "manageSending",
    "manageCommonTemplates",
    "manageTheme",
    "manageFields",
  ],
};

/** `account_members.role` is plain text in the database; this narrows it. */
export function isAccountRole(role: string): role is AccountRole {
  return (ACCOUNT_ROLES as readonly string[]).includes(role);
}

export function accountRoleCan(role: AccountRole, permission: AccountPermission): boolean {
  return ACCOUNT_ROLE_PERMISSIONS[role].includes(permission);
}
