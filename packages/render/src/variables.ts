import { htmlEngine } from "./engine.ts";

/** A payload path such as `["booking", "date"]` or `["items", 0, "name"]`. */
export type VariablePath = (string | number)[];

/**
 * The payload variables a Slot's Liquid reads, found by static analysis. Loop and other local
 * variables are left out, so each path starts at a top-level key of the Template's data. A
 * dynamic index such as `items[i]` ends the path there. Liquid that doesn't parse reads nothing
 * (publish rejects it anyway).
 */
export function slotVariables(source: string): VariablePath[] {
  let segments;
  try {
    segments = htmlEngine.globalVariableSegmentsSync(source);
  } catch {
    return [];
  }
  return segments.map((variable) => {
    const path: VariablePath = [];
    for (const segment of variable) {
      if (typeof segment !== "string" && typeof segment !== "number") break;
      path.push(segment);
    }
    return path;
  });
}
