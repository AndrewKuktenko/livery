/**
 * The subset of Standard Schema (https://standardschema.dev) Livery relies on. Any Standard
 * Schema library's `types` give `render()` and `send()` their payload types. `livery push`
 * also needs the Standard JSON Schema converter (`~standard.jsonSchema`) to send the schema to
 * Livery, which Zod 4.2 and later provide, and checks each sample payload with `validate`
 * before pushing.
 */
export interface StandardSchema<Input = unknown> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardResult | Promise<StandardResult>;
    readonly types?: { readonly input: Input; readonly output: unknown } | undefined;
    readonly jsonSchema?: {
      readonly input: (options: { target: "draft-2020-12" }) => Record<string, unknown>;
    };
  };
}

/** What a Standard Schema's `validate` returns: the value, or why it doesn't match. */
export type StandardResult =
  | { readonly value: unknown; readonly issues?: undefined }
  | {
      readonly issues: ReadonlyArray<{
        readonly message: string;
        readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
      }>;
    };

type InferInput<S extends StandardSchema> = NonNullable<S["~standard"]["types"]>["input"];

/** Marks values `livery push` should pick up. `Symbol.for` survives duplicate SDK installs. */
export const TEMPLATE_MARKER: unique symbol = Symbol.for("liverymail.template");

export interface TemplateDefinition<
  S extends StandardSchema = StandardSchema,
  K extends string = string,
> {
  readonly [TEMPLATE_MARKER]: true;
  /** Dotted lowercase key, such as `booking.confirmed`. */
  readonly key: K;
  /** The payload schema. Pushed to Livery as JSON Schema. */
  readonly schema: S;
  /** A valid example payload, used for previews and publish checks. */
  readonly sample: InferInput<S>;
}

/** Declares a Template in your own code. Export it so `livery push` can find it. */
export function defineTemplate<K extends string, S extends StandardSchema>(definition: {
  key: K;
  schema: S;
  sample: InferInput<S>;
}): TemplateDefinition<S, K> {
  return { [TEMPLATE_MARKER]: true, ...definition };
}

/**
 * Template key → payload type, read from an object or module whose exports include
 * `defineTemplate(...)` values; other exports are ignored. Types only: pass
 * `typeof templates` from `import type * as templates from "./livery.templates.ts"` and no
 * schema library is loaded at runtime.
 */
export type TemplatePayloads<Templates> = {
  [D in Extract<Templates[keyof Templates], TemplateDefinition> as D["key"]]: InferInput<
    D["schema"]
  >;
};

/** With no Template definitions given: any key, any payload object. */
type Payloads<Templates> = [Templates] extends [never]
  ? Record<string, Record<string, unknown>>
  : TemplatePayloads<Templates>;

/** The Template keys `render()` and `send()` accept: any string with no definitions given. */
export type TemplateKey<Templates> = keyof Payloads<Templates> & string;

/** One Template's key and payload. */
export interface TemplateInputFor<Templates, K extends TemplateKey<Templates>> {
  /** The Template key, such as `booking.confirmed`. */
  template: K;
  /** The payload, matching the Template's schema. Top-level keys are Liquid variables. */
  data: Payloads<Templates>[K];
}

/**
 * One member per Template, so naming a Template narrows `data` to its payload: a missing,
 * misspelled or wrongly typed variable is a type error.
 */
export type TemplateInput<Templates> = {
  [K in TemplateKey<Templates>]: TemplateInputFor<Templates, K>;
}[TemplateKey<Templates>];

/** What `render()` takes. With `createLivery<typeof templates>()`, `data` is typed per Template. */
export type RenderInput<Templates = never> = TemplateInput<Templates> & RenderTarget;

/**
 * `render()`'s input for the Template `K` alone. `render()` and `send()` take it with `K`
 * inferred from `template`, so a type error about `data` names only that Template's payload.
 */
export type RenderInputFor<Templates, K extends TemplateKey<Templates>> = TemplateInputFor<
  Templates,
  K
> &
  RenderTarget;

/** Who and how to render for, beside the Template and its data. */
export interface RenderTarget {
  /**
   * The recipient's locale, such as `fr-CA` (`fr_ca` works too). Defaults to en-US. A locale
   * with no Slot values falls back along its chain (`fr-CA` → `fr` → `en-US`). One that isn't a
   * locale tag, such as `french`, renders en-US and the result's `unknownLocale` names it;
   * `strict` mode throws instead.
   */
  locale?: string;
  /**
   * An IANA time zone name, such as `America/New_York`, for the dates the email formats, in
   * place of the Theme's time zone.
   */
  timeZone?: string;
}

export function isTemplateDefinition(value: unknown): value is TemplateDefinition {
  return typeof value === "object" && value !== null && TEMPLATE_MARKER in value;
}
