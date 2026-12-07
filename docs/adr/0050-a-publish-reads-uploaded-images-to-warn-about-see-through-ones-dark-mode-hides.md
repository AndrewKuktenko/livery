# A publish reads uploaded images to warn about see-through ones dark mode hides

Spec #50 ("Works in every inbox") adds three publish warnings. Two read only the email: the `size` check now warns over 85,000 bytes (real payloads are longer than the sample, and Gmail clips at about 102 KB), and `html_support` warns about what in an `html` Element's HTML mail apps drop (`htmlUnsupported`, `packages/compile/src/html.ts`: a `<style>`, CSS `position`, flex or grid, `<svg>`, forms, `<video>` or `<audio>`). The third, `transparent_image`, needs to know something the email doesn't say: whether an image has see-through parts. A logo with dark lettering on nothing disappears when a phone's dark mode turns the email's background dark.

**What it flags.** An image or logo Element (the logo's own image, else the Brand's `logoUrl` at the level being compiled) with no solid background behind it, whose image has see-through parts (`unbackedImages`, `packages/compile/src/dark-mode.ts`). Images whose URL holds Liquid are skipped, since the payload decides them.

*Amended:* at first the Layout's white card didn't count, as what dark mode darkens, so a logo on the card always warned. But a Box's colour is darkened just the same, and the warning fired on nearly every email with a see-through logo, which teaches people to ignore it. Any solid colour behind the image counts now: its own, its columns', its row's (ADR 0091), its Box's or an outer Box's, a Box's background image, or the card's (`theme.cardColor`, where the Layout prints it behind the body). A Box outside the card (ADR 0090) is on the page, so only its own colour counts there. A colour isn't solid when it's `transparent` or has an alpha under 1 (`#rrggbbaa`, `rgba()`). The image is flagged where only the page is behind it.

**How it knows.** Only images Livery hosts are read, from the image store (`ImageStore.read`, by the key under `hostedAt`), and decided by their bytes (`imageHasTransparency`, `packages/compile/src/transparency.ts`): a PNG with a pixel whose alpha isn't full (each row's filter undone), a `tRNS` chunk (a palette entry or colour key shown see-through), or a GIF with a transparent colour. JPEGs never are. An interlaced PNG, or one too big to decode (over 32 MB of pixels), counts as see-through if it has an alpha channel. `imageCheckOptions` (`apps/api/src/image-checks.ts`) gives every publish, Publish request and preview the same reader, and keeps each URL's answer for the life of the process: an uploaded image's URL names its content (ADR 0020), so the answer never changes.

## Considered options

- **Fetch every image URL at publish.** It would cover images hosted elsewhere, but the API would make requests to any address a draft names (a server-side request forgery risk), and a publish would wait on other people's servers. Images hosted elsewhere aren't checked; the editor already warns that Livery can't keep them online.
- **Warn about every PNG or GIF.** No bytes to read, but most logos exported with an alpha channel are solid, and a warning that's usually wrong teaches people to ignore warnings.
- **Record transparency at upload.** One read per image, but it needs a table or a new URL shape, and every image uploaded before would go unchecked.
- **Look for a background colour in the rendered HTML.** Every image there sits on the Layout's card or a Box, so the HTML can't tell which colour is the email's own: the design can.

## Consequences

- `ImageStore` has `read`, which the R2 store does with a GET on the images bucket. A read that fails only leaves that image unflagged: a warning's check never fails a publish.
- The editor's dark-mode Inbox preview lists `transparent_image` warnings (`DARK_MODE_CHECKS`), so the problem shows beside what it looks like.
- The Brand page no longer suggests a logo with a transparent background.
