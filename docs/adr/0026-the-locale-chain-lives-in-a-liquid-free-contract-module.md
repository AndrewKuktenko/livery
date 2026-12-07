# The locale chain lives in a Liquid-free contract module

The Template page has to know which locale a Slot's value comes from before anything is published: a locale no level has yet (just added) shows what its recipients get, walking the Locale chain (ADR 0004). It had its own copy of the rule, which split on the first `-` where render walks subtags from the right after canonicalising, so the two agreed only because the contract's Locale regex is narrow. The editor can't import `@livery/render`: its entry point pulls in LiquidJS, and Liquid runs only in render.

So `localeChain` and `DEFAULT_LOCALE` move to `packages/contract/src/locale.ts`, exported as `@livery/contract/locale` (no Zod, no Liquid) and from the contract's main entry. Render re-exports them from `src/locale.ts`, so compile, the SDK and render's own code are unchanged, and `@livery/contract` becomes a runtime dependency of render. `liverymail` vendors the new file next to the other Zod-free contract modules (ADR 0018). The editor imports `localeChain` from `@livery/contract`; its production bundle still contains no Liquid.

## Considered options

- **Import `localeChain` from `@livery/render` in the editor** and rely on tree-shaking: the editor would depend on the package that runs Liquid, and one stray import would ship LiquidJS to the browser.
- **A `@livery/render/locale` entry point**: also Liquid-free, but the editor would still depend on render, and the rule is a contract between the API, the SDK and the editor rather than rendering.
- **Have the API return the chain**: a request per keystroke on the locale field for a pure function.

## Consequences

- A change to the Locale chain is made once, in the contract, and reaches render, compile, the SDK and the editor.
- A new runtime import from the contract into the SDK still needs a `vendor` entry and a `tsconfig.emit.json` file (ADR 0018); `locale.ts` has both.
