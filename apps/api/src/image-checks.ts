/**
 * What the publish checks need from the image store (docs/adr/0050): where Livery hosts uploaded
 * images, so their URLs pass the URL check, and whether one has see-through parts, read from its
 * bytes for the `transparent_image` check. Images hosted anywhere else are never fetched.
 */
import { imageHasTransparency, type CheckOptions } from "@livery/compile";
import type { ImageHost } from "./storage/image-store.ts";

/**
 * Answers by URL, kept for the life of the process: an uploaded image's URL names its content
 * (ADR 0020), so its answer never changes. Bounded, the oldest going first.
 */
const answers = new Map<string, boolean>();
const MAX_ANSWERS = 2000;

/** The publish checks' options for images stored in `images`. */
export function imageCheckOptions(images: ImageHost): CheckOptions {
  const prefix = `${images.hostedAt}/`;
  return {
    ownImageHost: images.hostedAt,
    async transparentImage(url) {
      if (!url.startsWith(prefix)) return false;
      const known = answers.get(url);
      if (known !== undefined) return known;
      let bytes: Uint8Array | undefined;
      try {
        bytes = await images.read(url.slice(prefix.length));
      } catch (error) {
        // A warning's check never fails a publish: unread, the image isn't flagged.
        console.error(error);
        return false;
      }
      if (bytes === undefined) return false;
      const transparent = imageHasTransparency(bytes);
      if (answers.size >= MAX_ANSWERS) answers.delete(answers.keys().next().value!);
      answers.set(url, transparent);
      return transparent;
    },
  };
}
