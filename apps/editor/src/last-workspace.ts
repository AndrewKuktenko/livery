/**
 * The Workspace opened last in this browser, so sign-in returns to it: kept for this session, and
 * per person (by email, never shown to anyone else) for after signing out.
 */
export const LAST_WORKSPACE = "livery.lastWorkspace";

/**
 * The one `email` opened last here, else this session's. The person's own comes first: the
 * session's may be someone else's, left by a browser closed without signing out.
 */
export function lastWorkspace(email?: string): string | null {
  try {
    return (
      (email ? localStorage.getItem(`${LAST_WORKSPACE}:${email}`) : null) ??
      localStorage.getItem(LAST_WORKSPACE)
    );
  } catch {
    return null;
  }
}

/** Remembers `workspaceId` as opened last, for this session and for `email`. */
export function rememberWorkspace(workspaceId: string, email: string | undefined): void {
  try {
    localStorage.setItem(LAST_WORKSPACE, workspaceId);
    if (email) localStorage.setItem(`${LAST_WORKSPACE}:${email}`, workspaceId);
  } catch {
    // A browser that refuses storage opens the first Workspace after sign-in instead.
  }
}

/** At sign-out: the session's is forgotten; each person's own stays. */
export function forgetSessionWorkspace(): void {
  try {
    localStorage.removeItem(LAST_WORKSPACE);
  } catch {
    // Nothing stored to forget.
  }
}
