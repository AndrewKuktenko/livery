// What a Zod 3 schema looks like to push: Zod's vendor name, a validator, and no JSON Schema
// converter (`~standard.jsonSchema`). Zod 3.25's `zod/v4` has none either; Zod 4.2 added it.
import { defineTemplate, type StandardSchema } from "liverymail";

const schema: StandardSchema<{ name: string }> = {
  "~standard": { version: 1, vendor: "zod", validate: (value) => ({ value }) },
};

export const welcome = defineTemplate({ key: "welcome", schema, sample: { name: "Ada" } });
