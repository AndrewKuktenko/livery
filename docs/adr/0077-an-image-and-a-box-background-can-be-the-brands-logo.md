# An image and a Box's background can be the Brand's logo

Amends ADR 0049. Spec #50 (line 141) says "a colour or image on any Element can be 'Brand'". ADR 0049 bound colours (`theme.primaryColor`, `THEME_COLOURS`) and the Logo Element, but an Image Element's picture and a section's (Box's) background image could only be addresses of their own. The v3 final spec review (a4) found the gap.

**`theme.logoUrl` is an image binding.** An Image's `src` or a section's `style.backgroundImage` may be `theme.logoUrl` (`THEME_IMAGES`, `isThemeImage` in `packages/contract/src/body-design.ts`). The contract's URL fields already take any text, so no design stored before changes meaning. Compile (`withThemeImages`, `packages/compile/src/theme-images.ts`) replaces the binding with the Theme's logo after synced sections are placed and before any check reads an address, so the image checks (https, transparency, dark mode) see the real logo, and a Brand change reaches every bound image at the next publish. With no logo in the Theme, a bound Image is left out with its alt text, and a bound background is none: an email never shows a broken image.

**In the designer** an Image's "Picture" and a Box's "Background image" offer "Your logo" beside a picture of its own; the canvas draws the Brand's logo, or "Your logo, add it in Brand" while there's none.

## Considered options

- **Liquid (`{{ theme.logoUrl }}`) in the address.** It already parses, but it would be resolved at send, after the publish checks, and an empty logo would send `<img src="">`.
- **Every Brand image field (`headerImageUrl` too).** Brand shows only the logo (ADR 0049); `THEME_IMAGES` is a list so another can join when Brand shows it.

## Consequences

- A bound Image needs alt text like any image, though with no logo it isn't sent.
