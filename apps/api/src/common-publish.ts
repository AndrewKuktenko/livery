/**
 * The fan-out of a common Template's revision (docs/adr/0060): the API queues one job per target
 * Workspace, and the worker publishes the revision there. A job that fails is retried (pg-boss,
 * with backoff); each failure is recorded on the Workspace's delivery, with its reason, for the
 * Admin: `retrying` while tries are left, `failed` once they're used up, when the Admin can send
 * it again ("Try again"). An email of the Workspace's own under the
 * same key is refused for good: retrying can't help.
 */
import {
  deliverCommonRevision,
  DeliveryRefused,
  publishRemoval,
  recordDeliveryFailure,
  recordRemovalFailure,
  type Delivery,
  type Removal,
} from "./common-templates.ts";
import type { JobHandlers, JobOptions, JobQueue } from "./jobs.ts";
import type { PublishDeps } from "./publish.ts";
import { STORED_FILES_REMOVE, storedFilesRemove, type StoredFilesDeps } from "./stored-files.ts";

/** The worker's queue, and how its jobs are retried: 4 tries over about 4 minutes. */
export const COMMON_PUBLISH = {
  queue: "common-template-publish",
  retry: { retryLimit: 3, retryDelaySeconds: 30 } satisfies JobOptions,
} as const;

/** Sends each delivery to the worker. Call it after the transaction that queued them. */
export async function sendDeliveries(
  jobs: JobQueue,
  deliveries: readonly Delivery[],
): Promise<void> {
  for (const delivery of deliveries) {
    await jobs.send(COMMON_PUBLISH.queue, { ...delivery }, COMMON_PUBLISH.retry);
  }
}

/**
 * A copy the Account took back from a Workspace (docs/adr/0085): its drafts are gone already, and
 * this publishes the removal there. The removal was written down with the drafts' deletion
 * (`common_template_removals`), so a job that fails, or was never queued, is still known: each
 * failure is recorded on it as a delivery's is, and the Admin sees "Couldn't remove it from
 * <workspace>" on the common email, with Try again. Until it lands the email stays live there
 * (or until that Workspace's next publish, which leaves it out, docs/adr/0064).
 */
export const COMMON_REMOVE = {
  queue: "common-template-remove",
  retry: { retryLimit: 3, retryDelaySeconds: 30 } satisfies JobOptions,
} as const;

/**
 * Sends each removal to the worker. Call it after the transaction that removed the copies and
 * wrote the removals down.
 */
export async function sendRemovals(jobs: JobQueue, removals: readonly Removal[]): Promise<void> {
  for (const removal of removals) {
    await jobs.send(COMMON_REMOVE.queue, { ...removal }, COMMON_REMOVE.retry);
  }
}

function isRemoval(data: unknown): data is Removal {
  const { commonTemplateId, workspaceId, key, memberId } = (data ?? {}) as Record<string, unknown>;
  return (
    (commonTemplateId === undefined || typeof commonTemplateId === "string") &&
    typeof workspaceId === "string" &&
    typeof key === "string" &&
    typeof memberId === "string"
  );
}

/**
 * The removal job's handler: publishes the copy's removal in its Workspace, or records why it
 * couldn't, and throws so the job is tried again.
 */
export function commonRemove(deps: PublishDeps): (data: unknown) => Promise<void> {
  return async (data) => {
    if (!isRemoval(data)) throw new Error("A common Template removal needs its Workspace and key");
    try {
      await publishRemoval(deps, data);
    } catch (error) {
      await recordRemovalFailure(deps.db, data, error, COMMON_REMOVE.retry.retryLimit);
      console.error(JSON.stringify({ job: COMMON_REMOVE.queue, ...data, error: String(error) }));
      throw error;
    }
  };
}

function isDelivery(data: unknown): data is Delivery {
  const { commonTemplateId, workspaceId } = (data ?? {}) as Record<string, unknown>;
  return typeof commonTemplateId === "string" && typeof workspaceId === "string";
}

/**
 * The job's handler: publishes the revision in the Workspace, or records why it couldn't, and
 * throws so the job is tried again unless retrying can't help.
 */
export function commonPublish(deps: PublishDeps): (data: unknown) => Promise<void> {
  return async (data) => {
    if (!isDelivery(data)) throw new Error("A common Template publish needs its IDs");
    try {
      await deliverCommonRevision(deps, data);
    } catch (error) {
      await recordDeliveryFailure(deps.db, data, error, COMMON_PUBLISH.retry.retryLimit);
      console.error(JSON.stringify({ job: COMMON_PUBLISH.queue, ...data, error: String(error) }));
      if (!(error instanceof DeliveryRefused)) throw error;
    }
  };
}

/** The handlers the worker (and the API's in-process jobs) run for the API's own jobs. */
export function jobHandlers(deps: PublishDeps & StoredFilesDeps): JobHandlers {
  return {
    [COMMON_PUBLISH.queue]: commonPublish(deps),
    [COMMON_REMOVE.queue]: commonRemove(deps),
    [STORED_FILES_REMOVE.queue]: storedFilesRemove(deps),
  };
}
