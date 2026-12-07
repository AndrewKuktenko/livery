/**
 * A deleted Account's stored files go with it (docs/adr/0120): its Workspaces' published bundles
 * and manifests, the images uploaded in them, and the Account's own images. The rows are deleted
 * in the request (workspaces.ts); the files after it, by the worker, which tries again when
 * storage fails. The privacy policy and the DPA promise the files gone within 30 days.
 */
import type { JobOptions, JobQueue } from "./jobs.ts";
import type { BundleStore } from "./storage/bundle-store.ts";
import type { ImageStore } from "./storage/image-store.ts";

/** The worker's queue. A failed try waits a minute, then twice as long each time (about 4 hours in all). */
export const STORED_FILES_REMOVE = {
  queue: "stored-files-remove",
  retry: { retryLimit: 8, retryDelaySeconds: 60 } satisfies JobOptions,
} as const;

/** The stores a removal empties: bundles and manifests in one, images in the other. */
export interface StoredFilesDeps {
  bundles: Pick<BundleStore, "removeAll">;
  images: Pick<ImageStore, "removeAll">;
}

/** Whose files go: an Account's ID and the IDs of the Workspaces it had. */
interface Removal {
  owners: string[];
}

function isRemoval(data: unknown): data is Removal {
  const owners = (data as Removal | null)?.owners;
  return Array.isArray(owners) && owners.every((owner) => typeof owner === "string");
}

/**
 * Sends the removal to the worker. Call it once the Account's rows are gone: from then on only
 * the job, or the API's log if the job can't be queued, still knows whose files these are.
 */
export async function sendStoredFilesRemoval(
  jobs: JobQueue,
  owners: readonly string[],
): Promise<void> {
  await jobs.send(STORED_FILES_REMOVE.queue, { owners: [...owners] }, STORED_FILES_REMOVE.retry);
}

/**
 * The job's handler: removes every file under each owner's ID from both stores, and logs how
 * many. It can run twice over the same owners (a retry after half the files went): what is
 * already gone is skipped.
 */
export function storedFilesRemove(deps: StoredFilesDeps): (data: unknown) => Promise<void> {
  return async (data) => {
    if (!isRemoval(data)) throw new Error("Not a stored-files removal");
    try {
      let removed = 0;
      for (const owner of data.owners) {
        removed += await deps.bundles.removeAll(owner);
        removed += await deps.images.removeAll(owner);
      }
      console.log(
        JSON.stringify({ job: STORED_FILES_REMOVE.queue, owners: data.owners.length, removed }),
      );
    } catch (error) {
      // The owners' IDs are in no table any more: the log keeps them for a removal by hand.
      console.error(
        JSON.stringify({
          job: STORED_FILES_REMOVE.queue,
          owners: data.owners,
          error: String(error),
        }),
      );
      throw error;
    }
  };
}
