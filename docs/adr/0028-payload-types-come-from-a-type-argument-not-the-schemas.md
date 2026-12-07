# `render()` and `send()` get payload types from a type argument, not from the schemas

`render()` and `send()` took `template: string` and `data: Record<string, unknown>`, so the type of a Template's schema never reached the call, though US 2 asks for a missing or misspelled variable to be a type error. `createLivery` now takes an optional type argument, the type of the developer's Template definitions:

```ts
import type * as templates from "./livery.templates.ts";
const livery = createLivery<typeof templates>({ apiKey });
livery.send({ template: "booking.confirmed", data: { reference, nights }, to }); // checked
```

`defineTemplate` keeps the key as a literal type (`TemplateDefinition<S, K>`). `TemplatePayloads<M>` maps each `defineTemplate(...)` export of `M` to its key and the schema's Standard Schema input type, ignoring other exports. `RenderInput<M>` and `SendInput<M>` are a union with one member per Template, so naming a Template narrows `data` to its payload and an unknown key is an error. With no type argument, `M` is `never` and the inputs are the old `string` key and payload object, so JavaScript users and existing callers see no change.

We chose a type argument over passing the definitions to `createLivery` because the import is type-only: nothing loads the developer's templates module, and so no Zod, at send time. The SDK stays Zod-free at runtime (ADR 0018), and the types come from the Standard Schema `types` field that Zod 4 fills in, so any Standard Schema library works.

## Considered options

- **`createLivery({ templates })` with the definitions as values.** Infers without a type argument, but loads every schema (and Zod) into the sending process, and runtime validation would then be expected too.
- **Generated types from the pushed JSON Schemas (`livery types`).** Works for JavaScript projects too, but adds a codegen step that goes stale; the schemas are already TypeScript in the developer's repo.

## Consequences

- The SDK doesn't validate `data` at runtime; the schema check at runtime happens on push, for the sample payload.
- `livery.templates.ts` must export each definition for it to be typed, which `livery push` needs anyway.
- A call with a computed Template key (`template: someString`) no longer compiles on a typed SDK; write one call per Template, as `apps/reference-app/src/emails.ts` does, or use an untyped SDK.
