// When the Alerts page was last opened. Apart from `alerts-page.tsx`, so the sidebar's count of
// new alerts loads without the page.

const VISITED = "livery.alertsVisited";

/**
 * When this browser last opened the Alerts page for `workspaceId` (ISO 8601; the epoch if never),
 * so the sidebar counts what's new since. Per browser, like the last Workspace.
 */
export function lastAlertsVisit(workspaceId: string): string {
  try {
    return localStorage.getItem(`${VISITED}.${workspaceId}`) ?? new Date(0).toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}

export function rememberVisit(workspaceId: string): void {
  try {
    localStorage.setItem(`${VISITED}.${workspaceId}`, new Date().toISOString());
  } catch {
    // Without storage the sidebar keeps counting every alert as new.
  }
}
