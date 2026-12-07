// A Standard Schema that validates but has no JSON Schema converter (`~standard.jsonSchema`),
// as Zod before 4.2 and some other libraries are.
import { defineTemplate, type StandardSchema } from "liverymail";

const schema: StandardSchema<{ name: string }> = {
  "~standard": { version: 1, vendor: "handmade", validate: (value) => ({ value }) },
};

export const welcome = defineTemplate({ key: "welcome", schema, sample: { name: "Ada" } });
