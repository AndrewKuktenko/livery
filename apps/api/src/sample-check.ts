import { fromJSONSchema } from "zod";

/**
 * Why a pushed sample payload doesn't match its pushed JSON Schema, one line per mismatch, or
 * an empty list when it does.
 *
 * The check runs through Zod's JSON Schema converter (Zod is pinned exactly, so its behaviour
 * can't drift under us). It covers everything Zod's own converter emits, which is what
 * `livery push` sends. A schema it can't read (conditionals, `unevaluatedProperties`,
 * `dependentSchemas`, or not JSON Schema at all) isn't checked here: the CLI has already
 * checked the sample with the schema's own validator, and refinements JSON Schema can't
 * express (such as an https-only URL) are only ever checked there.
 */
export function sampleMismatches(
  schema: Record<string, unknown>,
  sample: Record<string, unknown>,
): string[] {
  let validator: ReturnType<typeof fromJSONSchema>;
  try {
    validator = fromJSONSchema(schema);
  } catch {
    return [];
  }
  const result = validator.safeParse(sample);
  if (result.success) return [];
  return result.error.issues.map((issue) => {
    const path = issue.path.map(String).join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}
