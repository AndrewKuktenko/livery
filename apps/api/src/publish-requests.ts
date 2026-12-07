/**
 * Publish requests: how an agent gets its drafts published without publish rights (spec #1,
 * story 67). A request snapshots the drafts; a Manager, signed in, approves it (which
 * publishes those drafts in their own name) or rejects it. Approving after the drafts changed is
 * refused, so a reviewer never publishes something they didn't see.
 *
 * When the Workspace lets agents publish, a CLI key's request that changes no critical Template
 * publishes at once (`published`), through the same rules as `POST /v1/publish`.
 */
import type {
  CreatedPublishRequest,
  PublishRequest,
  PublishRequestStatus,
  PublishSelection,
} from "@livery/contract";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  AgentPublishError,
  changedCriticalTemplates,
  criticalTemplateKeys,
  publishedBundle,
} from "./agent-publishing.ts";
import { roleCan } from "./auth/roles.ts";
import { resetDrafts } from "./draft-reset.ts";
import { lastWriters, writtenBy } from "./draft-writers.ts";
import type { Principal } from "./context.ts";
import { withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import { publishRequests } from "./db/schema.ts";
import {
  NoChangesError,
  publishCompiled,
  selectedCandidate,
  withFirstTheme,
  snapshotCandidate,
  type Candidate,
  type PublishDeps,
} from "./publish.ts";
import { selectedPaths, selectedSource } from "./publish-scope.ts";
import {
  authorOf,
  diffSources,
  lockPublishing,
  readSource,
  liveSource,
  sameSources,
  type Source,
} from "./versions.ts";

type Member = Extract<Principal, { kind: "member" }>;
type Deps = PublishDeps;
type Row = typeof publishRequests.$inferSelect;

/** A request refused with an HTTP status and error code. */
export class PublishRequestError extends Error {
  readonly status: 404 | 409;
  readonly code: string;
  constructor(status: 404 | 409, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const DRAFTS_CHANGED =
  "The drafts changed after this request was made, so approving it would publish something else. Reject it and review the drafts in the editor.";

/** Every path a diff names. */
function diffPaths(diff: Row["diff"]): string[] {
  return [...diff.added, ...diff.changed, ...diff.removed];
}

/**
 * The paths of a request's diff whose drafts no longer hold what it requested: of a pending one,
 * and of a declined one, whose decline is about the drafts only while they're as they were.
 */
function editedSince(row: Row, drafts: Source): string[] {
  if (row.status !== "pending" && row.status !== "rejected") return [];
  return diffPaths(row.diff).filter((path) => drafts[path] !== row.source[path]);
}

/** A request as the API returns it; `drafts` (the current ones) say what was edited since. */
export function toPublishRequest(row: Row, drafts?: Source): PublishRequest {
  return {
    requestId: row.id,
    status: row.status,
    only: row.selection,
    requestedBy: {
      type: "member",
      memberId: row.memberId,
      keyId: row.keyId,
      assistantName: row.assistantName,
    },
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    diff: row.diff,
    checks: row.checks,
    criticalTemplates: row.criticalTemplates,
    fromRequester: row.fromRequester,
    editedSince: drafts ? editedSince(row, drafts) : [],
    version: row.version,
    decidedBy: row.decidedByMemberId === null ? null : { memberId: row.decidedByMemberId },
    decidedAt: row.decidedAt?.toISOString() ?? null,
    reason: row.reason,
  };
}

/**
 * What a request for every draft, or for the parts `only` names, would publish now: compiled as
 * the next Version, with the Source it came from and the Source published now.
 */
async function requestCandidate(
  tx: WorkspaceTx,
  deps: Omit<Deps, "db">,
  workspaceId: string,
  only: PublishSelection | undefined,
): Promise<Candidate & { published: Source }> {
  if (only) {
    try {
      const drafts = await readSource(tx, workspaceId);
      return await selectedCandidate(tx, deps, workspaceId, only, drafts);
    } catch (error) {
      if (!(error instanceof NoChangesError)) throw error;
      throw new PublishRequestError(409, "no_changes", "Those drafts are already published");
    }
  }
  // Read once and compiled from that reading, as a publish does (publish.ts).
  const source = await readSource(tx, workspaceId);
  const published = await liveSource(tx, workspaceId);
  if (sameSources(published, source)) {
    throw new PublishRequestError(409, "no_changes", "The drafts are already published");
  }
  return { ...(await snapshotCandidate(tx, deps, workspaceId, source)), published };
}

/** Matches a Member's requests for exactly the parts `only` names. */
function forSelection(only: PublishSelection) {
  return sql`${publishRequests.selection} = ${JSON.stringify(only)}::jsonb`;
}

/**
 * Checks and records a request for the current drafts, or for the parts `only` names (an email's,
 * when an Editor asks from it), replacing a pending request for the same parts. Throws
 * `CompileError` (422) when they fail the publish checks, and `no_changes` when they are what's
 * published already.
 */
export async function requestPublish(
  deps: Deps,
  member: Member,
  note: string | undefined,
  asked?: PublishSelection,
): Promise<CreatedPublishRequest> {
  const { workspaceId } = member;
  return withWorkspace(deps.db, workspaceId, async (tx) => {
    // It may publish at once, so it takes its turn like a publish.
    await lockPublishing(tx, workspaceId);
    // An email's request takes the Brand along as its publish would (docs/adr/0074).
    const only = asked && (await withFirstTheme(tx, workspaceId, asked));
    const compiled = await requestCandidate(tx, deps, workspaceId, only);
    const { source, published } = compiled;
    const diff = diffSources(published, source);
    const criticalTemplates = changedCriticalTemplates(
      await publishedBundle(tx, deps.bundles, workspaceId),
      compiled.bundle,
      await criticalTemplateKeys(tx, workspaceId),
    );
    const { checks } = compiled;
    const writers = await lastWriters(tx, workspaceId, diffPaths(diff));
    const requester = { memberId: member.memberId, keyId: member.keyId ?? null };
    const fromRequester = diffPaths(diff)
      .filter((path) => writtenBy(writers[path], requester))
      .toSorted();

    // An agent whose member may publish goes through the publish pipeline, whose agent rules
    // decide; anything they refuse waits for a person instead.
    let version: number | null = null;
    let refusal: CreatedPublishRequest["refusal"];
    if (member.keyId !== undefined && roleCan(member.role, "publish")) {
      try {
        ({ version } = await publishCompiled(tx, deps, workspaceId, authorOf(member), compiled));
      } catch (error) {
        if (!(error instanceof AgentPublishError)) throw error;
        refusal = {
          code: error.code,
          message: error.message,
          ...(error.templates && { templates: error.templates }),
        };
      }
    }

    if (only) {
      await tx
        .update(publishRequests)
        .set({ status: "superseded", decidedAt: new Date() })
        .where(
          and(
            eq(publishRequests.workspaceId, workspaceId),
            eq(publishRequests.status, "pending"),
            forSelection(only),
          ),
        );
    }
    const [row] = await tx
      .insert(publishRequests)
      .values({
        workspaceId,
        status: version === null ? "pending" : "published",
        selection: only ?? null,
        memberId: member.memberId,
        keyId: member.keyId ?? null,
        assistantName: member.assistant?.name ?? null,
        note: note ?? null,
        source,
        diff,
        checks,
        criticalTemplates,
        fromRequester,
        version,
      })
      .returning();
    return { ...toPublishRequest(row!, source), ...(refusal && { refusal }) };
  });
}

export async function listPublishRequests(
  db: Database,
  workspaceId: string,
  query: { status?: PublishRequestStatus; limit: number },
): Promise<PublishRequest[]> {
  return withWorkspace(db, workspaceId, async (tx) => {
    const rows = await tx
      .select()
      .from(publishRequests)
      .where(
        and(
          eq(publishRequests.workspaceId, workspaceId),
          query.status ? eq(publishRequests.status, query.status) : undefined,
        ),
      )
      .orderBy(desc(publishRequests.createdAt), desc(publishRequests.id))
      .limit(query.limit);
    // Pending and declined requests say what changed since; the rest need no read of the drafts.
    const drafts = rows.some((row) => row.status === "pending" || row.status === "rejected")
      ? await readSource(tx, workspaceId)
      : undefined;
    return rows.map((row) => toPublishRequest(row, drafts));
  });
}

/**
 * What approving a request would publish, for its preview: the request's snapshot, or for a
 * Selected one its parts over the Version published now. Undefined if there's no such request.
 */
export async function requestedSource(
  db: Database,
  workspaceId: string,
  requestId: string,
): Promise<{ source: Source } | undefined> {
  return withWorkspace(db, workspaceId, async (tx) => {
    const [row] = await tx
      .select({ source: publishRequests.source, selection: publishRequests.selection })
      .from(publishRequests)
      .where(and(eq(publishRequests.workspaceId, workspaceId), eq(publishRequests.id, requestId)));
    if (!row) return undefined;
    if (!row.selection) return { source: row.source };
    const base = await liveSource(tx, workspaceId);
    return { source: selectedSource(base, row.source, row.selection) };
  });
}

async function pendingRequest(tx: WorkspaceTx, workspaceId: string, requestId: string) {
  const [row] = await tx
    .select()
    .from(publishRequests)
    .where(and(eq(publishRequests.workspaceId, workspaceId), eq(publishRequests.id, requestId)))
    .for("update");
  if (!row) throw new PublishRequestError(404, "not_found", "No such publish request");
  if (row.status !== "pending") {
    throw new PublishRequestError(409, "not_pending", `This request is already ${row.status}`);
  }
  return row;
}

/**
 * Publishes a pending request's drafts in the approver's name, if the drafts are still what was
 * requested: all of them for an agent's request, the chosen parts' for a Selected one (other
 * drafts, and publishes of them since, don't matter). What publishes is the request's snapshot, so a draft saved after the check never ships unreviewed. Throws `CompileError` (422)
 * if the drafts no longer pass the checks.
 */
export async function approvePublishRequest(
  deps: Deps,
  approver: Member,
  requestId: string,
): Promise<PublishRequest> {
  const { workspaceId } = approver;
  return withWorkspace(deps.db, workspaceId, async (tx) => {
    // The publish lock before the request's row, in the order a request takes them (it
    // supersedes pending requests holding the lock), so the two can't deadlock.
    await lockPublishing(tx, workspaceId);
    const request = await pendingRequest(tx, workspaceId, requestId);
    const only = request.selection ?? undefined;
    const drafts = await readSource(tx, workspaceId);
    // The drafts the request is for: its parts', or all of them.
    const ours = (source: Source) => (only ? selectedPaths(source, only) : source);
    if (!sameSources(ours(request.source), ours(drafts))) {
      throw new PublishRequestError(409, "drafts_changed", DRAFTS_CHANGED);
    }
    try {
      const candidate = only
        ? await selectedCandidate(tx, deps, workspaceId, only, request.source)
        : await snapshotCandidate(tx, deps, workspaceId, request.source);
      const author = authorOf(approver);
      const { version } = await publishCompiled(tx, deps, workspaceId, author, candidate);
      return await decide(tx, request.id, approver, { status: "approved", version });
    } catch (error) {
      if (!(error instanceof NoChangesError)) throw error;
      throw new PublishRequestError(409, "no_changes", `${error.message} Reject this request.`);
    }
  });
}

/**
 * Rejects a pending request. With `discardChanges`, the drafts it changed go back to their
 * published values, except any edited since the request: those are someone's newer work.
 */
export async function rejectPublishRequest(
  db: Database,
  rejecter: Member,
  requestId: string,
  input: { reason?: string; discardChanges?: boolean },
): Promise<PublishRequest> {
  const { workspaceId } = rejecter;
  return withWorkspace(db, workspaceId, async (tx) => {
    // In the same order as an approval: the publish lock, then the request's row.
    await lockPublishing(tx, workspaceId);
    const request = await pendingRequest(tx, workspaceId, requestId);
    if (input.discardChanges) {
      const drafts = await readSource(tx, workspaceId);
      const edited = new Set(editedSince(request, drafts));
      const published = await liveSource(tx, workspaceId);
      const unchanged = diffPaths(request.diff).filter((path) => !edited.has(path));
      await resetDrafts(tx, workspaceId, published, unchanged);
    }
    return decide(tx, request.id, rejecter, {
      status: "rejected",
      reason: input.reason ?? null,
    });
  });
}

async function decide(
  tx: WorkspaceTx,
  id: string,
  member: Member,
  outcome: { status: "approved"; version: number } | { status: "rejected"; reason: string | null },
): Promise<PublishRequest> {
  const [row] = await tx
    .update(publishRequests)
    .set({ ...outcome, decidedByMemberId: member.memberId, decidedAt: new Date() })
    .where(eq(publishRequests.id, id))
    .returning();
  return toPublishRequest(row!);
}
