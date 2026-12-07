/**
 * Type tests: `tsc` (in `pnpm check`) fails if a `@ts-expect-error` below stops being an error,
 * so these pin down what the editor flags. At runtime the assertions are no-ops.
 */
import {
  createLivery,
  defineTemplate,
  type Livery,
  type RenderInput,
  type SendInput,
  type StandardSchema,
  type TemplatePayloads,
} from "liverymail";
import { describe, expectTypeOf, test } from "vitest";

/** A Standard Schema that only carries a type, as a Zod schema's `~standard` does. */
function schemaOf<T>(): StandardSchema<T> {
  return { "~standard": { version: 1, vendor: "test", validate: (value) => ({ value }) } };
}

const welcome = defineTemplate({
  key: "welcome",
  schema: schemaOf<{ name: string; nights?: number }>(),
  sample: { name: "Ada" },
});
const receipt = defineTemplate({
  key: "invoice.paid",
  schema: schemaOf<{ amount: string }>(),
  sample: { amount: "€120" },
});
/** As `import type * as templates from "./livery.templates.ts"` would see the module. */
const templates = { welcome, receipt, notATemplate: 42 };
type Templates = typeof templates;

/** Never called: `tsc` checks these calls, and each `@ts-expect-error` must be an error. */
function typedCalls(livery: Livery<Templates>) {
  void livery.render({ template: "welcome", data: { name: "Ada", nights: 2 } });
  // @ts-expect-error `name` is missing
  void livery.render({ template: "welcome", data: {} });
  // @ts-expect-error `nmae` is misspelled
  void livery.render({ template: "welcome", data: { name: "Ada", nmae: "Ada" } });
  // @ts-expect-error `nights` is a number
  void livery.render({ template: "welcome", data: { name: "Ada", nights: "2" } });
  // @ts-expect-error no Template has this key
  void livery.render({ template: "welcom", data: { name: "Ada" } });
  // @ts-expect-error this is welcome's payload, not invoice.paid's
  void livery.send({ template: "invoice.paid", data: { name: "Ada" }, to: "a@example.com" });
}

/**
 * Never called. render() and send() are generic over the Template key, so naming a Template
 * gives `data` that Template's payload alone, and an excess-property error names only it.
 */
function narrowedCalls(livery: Livery<Templates>) {
  expectTypeOf<Parameters<typeof livery.render<"welcome">>[0]["data"]>().toEqualTypeOf<{
    name: string;
    nights?: number;
  }>();
  expectTypeOf<Parameters<typeof livery.send<"invoice.paid">>[0]["data"]>().toEqualTypeOf<{
    amount: string;
  }>();
}

/** Never called: options that do nothing in snapshot mode are type errors there. */
function snapshotOptions() {
  // @ts-expect-error a snapshot SDK never fetches, so an apiKey would be ignored
  createLivery({ snapshot: "livery.snapshot.json", apiKey: "lv_sdk_x" });
  // @ts-expect-error nor is there a baseUrl to call
  createLivery({ snapshot: "livery.snapshot.json", baseUrl: "https://api.liverymail.com" });
}

/** Never called, like `typedCalls`. */
function untypedCalls(livery: Livery) {
  void livery.render({ template: "anything", data: { whatever: 1 } });
  void livery.send({ template: "anything", data: {}, to: "a@example.com" });
}

describe("payload types from Template definitions", () => {
  test("the keys and payloads come from the definitions, ignoring other exports", () => {
    expectTypeOf<TemplatePayloads<Templates>>().toEqualTypeOf<{
      welcome: { name: string; nights?: number };
      "invoice.paid": { amount: string };
    }>();
    expectTypeOf(createLivery<Templates>).returns.toEqualTypeOf<Livery<Templates>>();
  });

  test("render() and send() accept a payload that matches the named Template's schema", () => {
    expectTypeOf<{ template: "welcome"; data: { name: "Ada" } }>().toExtend<
      RenderInput<Templates>
    >();
    expectTypeOf<{
      template: "invoice.paid";
      data: { amount: "€1" };
      to: "a@example.com";
    }>().toExtend<SendInput<Templates>>();
  });

  test("a missing, misspelled or wrongly typed variable, or an unknown Template, is a type error", () => {
    expectTypeOf(typedCalls).toBeFunction();
  });

  test("naming a Template narrows data to its payload alone", () => {
    expectTypeOf(narrowedCalls).toBeFunction();
  });

  test("apiKey and baseUrl are type errors in snapshot mode", () => {
    expectTypeOf(snapshotOptions).toBeFunction();
  });

  test("without a type argument, any Template key and payload object is accepted", () => {
    expectTypeOf(untypedCalls).toBeFunction();
    expectTypeOf(createLivery({ snapshot: "unused.json" })).toEqualTypeOf<Livery>();
  });
});
