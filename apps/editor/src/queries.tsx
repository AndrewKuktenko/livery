import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ApiError } from "./api.ts";
import { queryKeys } from "./data.ts";

/**
 * The editor's server-state cache (TanStack Query). Pages read through `useQuery` and, after a
 * draft is saved, invalidate what it changed (`queries.invalidateQueries`).
 */
export const queries = new QueryClient({
  defaultOptions: {
    queries: {
      // A read that didn't reach the API (offline, a blip) is tried again a few times; one the
      // API answered with an error is not, since asking again gets the same answer.
      retry: (failures, error) => !(error instanceof ApiError) && failures < 3,
      refetchOnWindowFocus: false,
      // No `staleTime`: what a page shows is read again when it mounts. The editors wait for that
      // read (`isFetchedAfterMount`) before they start from what's stored, so a cached answer
      // must never stand in for it.
    },
  },
});

/** Cached data that a draft edit changes: invalidating any of them means the drafts moved. */
const DRAFT_KEYS: ReadonlySet<unknown> = new Set([
  "templates",
  "theme",
  "layout",
  "shared-slots",
  "slots",
  "body-design",
  // Every Theme, Slot and Layout save refreshes the previews, the Layout's only them.
  "preview",
  "versions",
  // The Workspace details publish like drafts (docs/adr/0056).
  "details",
  // Saved sections are drafts too (docs/adr/0066).
  "sections",
]);

// Every edit invalidates what it changed, so following those invalidations keeps "Unpublished
// changes" in the header right without each page having to remember it. One save invalidates
// several of them at once: the drafts are read again once for them all, not once for each.
const moved = new Set<string>();
queries.getQueryCache().subscribe((event) => {
  if (event.type !== "updated" || event.action.type !== "invalidate") return;
  const [kind, workspaceId] = event.query.queryKey;
  if (!DRAFT_KEYS.has(kind) || typeof workspaceId !== "string") return;
  if (moved.size === 0) {
    queueMicrotask(() => {
      const workspaceIds = [...moved];
      moved.clear();
      for (const id of workspaceIds) {
        void queries.invalidateQueries({ queryKey: queryKeys.draftStatus(id) });
        void queries.invalidateQueries({ queryKey: queryKeys.drafts(id) });
      }
    });
  }
  moved.add(workspaceId);
});

export function QueriesProvider({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queries}>{children}</QueryClientProvider>;
}
