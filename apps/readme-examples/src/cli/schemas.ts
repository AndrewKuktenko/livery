// #region readme
import { z } from "zod";

// A union of strings `as const`, not a TypeScript `enum`: Node can't strip an enum's types.
export const ROOM_TYPES = ["single", "double", "suite"] as const;

export const upgrade = z.object({
  firstName: z.string(),
  reference: z.string(),
  room: z.enum(ROOM_TYPES),
});
// #endregion
