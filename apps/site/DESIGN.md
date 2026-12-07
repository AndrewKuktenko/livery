---
name: Livery site
description: liverymail.com as a morning on the coast, one painted bay dissolving into warm paper
colors:
  ground: "#fbf9f4"
  surface: "#ffffff"
  ink: "#1c2a2e"
  ink-2: "#51605f"
  line: "rgb(28 42 46 / 0.13)"
  edge: "rgb(28 42 46 / 0.24)"
  accent: "#1f6f78"
  ink-hover: "#0b3f46"
  primary: "#1c2a2e"
  primary-ink: "#fbf9f4"
  lamp: "#f0b44c"
  published: "#2f9e62"
  sky: "#cfe0ee"
  on-paint: "#22363a"
  plate: "rgb(251 249 244 / 0.86)"
  code-ground: "#17272b"
  code-ink: "#d6e2e2"
  code-ink-2: "#9db1b1"
  ground-dark: "#10181b"
  surface-dark: "#172226"
  ink-dark: "#eef2ee"
  ink-2-dark: "#a3b2b1"
  line-dark: "rgb(255 255 255 / 0.12)"
  edge-dark: "rgb(255 255 255 / 0.24)"
  accent-dark: "#7cc7cf"
  ink-hover-dark: "#7cc7cf"
  primary-dark: "#eef2ee"
  primary-ink-dark: "#10181b"
  sky-dark: "#16242c"
  on-paint-dark: "#e1e8e4"
  plate-dark: "rgb(23 34 38 / 0.84)"
  code-ground-dark: "#0b1214"
  mark-tile: "#1c2330"
  mark-blue: "#5b7fe8"
  mark-teal: "#2bb3c4"
  mark-plum: "#c176d6"
typography:
  display:
    fontFamily: "Source Serif 4, Serif Fallback, Times New Roman, serif"
    fontSize: "clamp(2.5rem, 4.6vw + 0.6rem, 4.25rem)"
    fontWeight: 420
    lineHeight: 1.04
    letterSpacing: "-0.022em"
  headline:
    fontFamily: "Source Serif 4, Serif Fallback, Times New Roman, serif"
    fontSize: "clamp(1.875rem, 3vw, 2.625rem)"
    fontWeight: 420
    lineHeight: 1.1
    letterSpacing: "-0.018em"
  numeral:
    fontFamily: "Source Serif 4, Serif Fallback, Times New Roman, serif"
    fontSize: "2.25rem"
    fontWeight: 420
    lineHeight: 1
  title:
    fontFamily: "Hanken Grotesk, Sans Fallback, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  lead:
    fontFamily: "Hanken Grotesk, Sans Fallback, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 400
    lineHeight: 1.5
  body:
    fontFamily: "Hanken Grotesk, Sans Fallback, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Hanken Grotesk, Sans Fallback, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 550
    lineHeight: 1.3
  fine:
    fontFamily: "Hanken Grotesk, Sans Fallback, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.3
  mono:
    fontFamily: "Commit Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.7
rounded:
  chip: "6px"
  control: "10px"
  card: "12px"
spacing:
  gutter: "clamp(16px, 4vw, 48px)"
  width: "1200px"
  bar: "64px"
  section: "clamp(72px, 9vw, 128px)"
  section-inner: "clamp(32px, 4vw, 48px)"
  control-gap: "12px"
  card-gap: "16px"
  card-padding: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-ink}"
    rounded: "{rounded.control}"
    padding: "10px 22px"
    height: "46px"
  button-secondary:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 22px"
    height: "46px"
  button-small:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "6px 16px"
    height: "38px"
  nav-link:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "4px 12px"
    height: "40px"
  nav-link-hover:
    textColor: "{colors.ink-hover}"
  segmented-switch:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "40px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "26px 24px 24px"
  cell:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    padding: "24px 26px 28px"
  product-window:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
  code-card:
    backgroundColor: "{colors.code-ground}"
    textColor: "{colors.code-ink}"
    typography: "{typography.mono}"
    rounded: "{rounded.card}"
    padding: "18px 20px"
  inline-code:
    textColor: "{colors.ink}"
    rounded: "{rounded.chip}"
    padding: "0.12em 0.4em"
  prompt-chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.chip}"
    padding: "10px 14px"
---

# Design System: Livery site

## Overview

**Creative North Star: "Morning light"**

One painted bay with a lighthouse lies across the top of every page and dissolves into warm paper. Below it the page is calm and editorial: serif headlines, plain grotesk text, and structure drawn with hairlines. The product (the demo's email and API call, dashboard screenshots, the approval card) is the only thing on the page that casts a shadow.

The page is still. Nothing moves when it opens, the header never animates, cards do not lift or tilt, and nothing follows the pointer. Dark is the default theme (the owner asked for it on 2026-11-17, after the lamp was lit): the bay at blue hour, the same painting darkened in CSS with the lighthouse's lamp lit. Light, the bay in the morning, is one press of the switch away.

Two looks were tried and rejected by the owner, and the system is built to stay clear of both: an operating system's interface (a tvOS home screen of uniform rounded slabs that lift and catch light) and the dark, glowing developer page.

**Key Characteristics:**

- One painting, used three ways: the home hero, a band behind each page's head, and the band that ends the footer.
- Warm paper and deep sea-ink, with one sea-green accent for links and focus.
- Serif headlines at regular weight (420), never bold; grotesk for everything else.
- Hairlines carry the structure. One shadow exists and belongs to product windows.
- Corners by role: 6px chips, 10px controls, 12px cards and product windows.
- Static surfaces. Hover changes a colour and nothing else.

## Colors

Paper, ink and one sea-green, all taken from the painting. Each token has a light and a dark value; the dark ones carry the `-dark` suffix here and share one custom property name in the CSS (`:root` is dark, the served default; `:root[data-mode="light"]` is light).

### Primary

- **Sea Green** (`accent`, #1f6f78; dark #7cc7cf): links, the focus ring (2px, 3px offset), text selection, the open question's hover, the current page in the phone menu.
- **Sea Ink Fill** (`primary`, #1c2a2e with `primary-ink` #fbf9f4; reversed on dark): the filled button. It is the ink colour, so the main action reads as ink on paper, not as a brand colour.

### Secondary

- **Lamp Amber** (`lamp`, #f0b44c): a small highlight only, never text. At rest it appears in one place, the 2px mark beside the current page in the docs list; in the approval card it is the dot while a change waits on a person; in the dark theme it is the lighthouse's lamp and glow.

### Tertiary

- **Published Green** (`published`, #2f9e62): the approval card's dot and tick once a change is published, and an 18% wash of it behind "Published".
- **Mark bands** (`mark-blue` #5b7fe8, `mark-teal` #2bb3c4, `mark-plum` #c176d6 on `mark-tile` #1c2330): the brand mark only. They appear nowhere else on the site.

### Neutral

- **Warm Paper** (`ground`, #fbf9f4; dark #10181b): the page, the scrolled header, the cells, the phone menu.
- **Sheet White** (`surface`, #ffffff; dark #172226): cards, product windows, prompt chips.
- **Sea Ink** (`ink`, #1c2a2e; dark #eef2ee): headings, body text on cards, controls.
- **Muted Ink** (`ink-2`, #51605f; dark #a3b2b1): supporting paragraphs, table cells, captions, footer links.
- **Hairline** (`line`, ink at 13%; white at 12% on dark): every rule, card border and divider.
- **Edge** (`edge`, ink at 24%; white at 24% on dark): the outline of something that can be pressed (secondary button, switch, menu button), and a table head's rule.
- **Header Hover Ink** (`ink-hover`, #0b3f46; dark #7cc7cf): what header items turn to under a pointer; chosen to read on the painting as well as on paper.
- **Sky** (`sky`, #cfe0ee; dark #16242c): the painting's place before the image arrives.
- **On-paint Ink** (`on-paint`, #22363a; dark #e1e8e4): leads and docs links that stand on the painted sky, where muted ink would fall short.
- **Plate** (`plate`, paper at 86%; dark surface at 84%): the fill under a secondary button or pause button, so it reads on the painting and on paper alike. It is a flat translucent fill, not frost: there is no backdrop blur.
- **Code Ground** (`code-ground`, #17272b; dark #0b1214) with **Code Ink** (#d6e2e2) and **Code Caption** (#9db1b1): code cards, dark in both themes.

The three hotels' colours in the demo (#0f766e, #b45309, #0369a1) and the white email cards' own greys are sample content, the Brands of example Workspaces. They are not system tokens and are not for the site's own UI.

### Named Rules

**The One Painting Rule.** The bay with the lighthouse is the site's whole image world. The dark theme darkens the same files in CSS (`brightness(0.5) saturate(0.75)` under a 40% blue-black wash); there is no second painting.

**The Lamp Rule.** Amber marks one small thing at a time and is never a text colour, a fill for a control, or a background.

**The Ink Button Rule.** The main action is filled with ink, not with the accent. Sea green is for links and focus.

## Typography

**Display Font:** Source Serif 4 (with "Serif Fallback", Times New Roman, serif)
**Body Font:** Hanken Grotesk (with "Sans Fallback", ui-sans-serif, system-ui, sans-serif)
**Label/Mono Font:** Commit Mono (with ui-monospace, "SFMono-Regular", Menlo, monospace)

**Character:** A bookish serif at regular weight over a plain, slightly warm grotesk. Headlines get their presence from size and the display cut, not from weight.

Source Serif 4 ships as one instance: weight 420, optical size 60, roman and italic. Hanken Grotesk keeps its weight axis from 400 to 600; the site sets 400, 500, 550 and 600. Commit Mono is 400 only. The four files are generated subsets in `fonts/` (see `fonts/README.md`) and are embedded as `data:` addresses in one cached stylesheet with `font-display: block`, so they are present at the first paint and never swap. "Serif Fallback" and "Sans Fallback" are local faces (Times New Roman, Arial) scaled to the real faces' widths and line metrics, for the page whose font stylesheet never arrived.

### Hierarchy

- **Display** (420, clamp(2.5rem, 4.6vw + 0.6rem, 4.25rem), 1.04, -0.022em, balanced): a page's one headline, in ink on the painted sky. About 68px at full width.
- **Headline** (420, clamp(1.875rem, 3vw, 2.625rem), 1.1, -0.018em): section headings, a docs article's title, plan prices.
- **Numeral** (420, 2.25rem, line-height 1, lining figures): the serif numbers over numbered lists and steps.
- **Title** (Hanken Grotesk 600, 1.1875rem, 1.3, -0.01em): headings inside cells, cards, steps and questions.
- **Lead** (400, 1.1875rem, 1.5): the sentence under a headline. Up to about 40em wide.
- **Body** (400, 1.0625rem, 1.6): running text. Paragraphs are capped at 68ch; the docs column at 72ch.
- **Label** (550, 0.9375rem, line-height 1.3 rounded to a whole pixel): small buttons and switch segments; header links use the same size at 500. Full-size buttons keep the body size (1.0625rem) at 550.
- **Fine** (500, 0.8125rem, 1.3): figure captions, docs group names, small table labels.
- **Mono** (400, 0.875rem, 1.7): code cards. Inline code is 0.86em of the sentence it sits in, the scale's one declared exception.

The wordmark is the serif at 1.625rem, weight 420, beside the 24px mark.

### Named Rules

**The Never Bold Rule.** Serif is always weight 420. Emphasis in a headline is one italic word, used once (the home headline's stressed word). Bold belongs to the grotesk, at 600.

**The Centred Label Rule.** A label sits in the middle of its control: controls are flex boxes centred both ways with a set minimum height, and the label's line height is `round(1.3em, 1px)` so it is not half a pixel high.

**The First Frame Rule.** The first frame anyone sees is already in the site's faces. Do not add a webfont that loads separately or swaps.

## Layout

Content sits in one column 1200px wide with a gutter of clamp(16px, 4vw, 48px). The header is a 64px bar on the same width.

Each section opens with a hairline across the column, then a serif heading and one sentence, then its content on the paper. Sections are separated by clamp(72px, 9vw, 128px), with clamp(32px, 4vw, 48px) between the hairline and the heading. A section's head takes one of three shapes so pages do not repeat one skeleton: heading above content; heading beside a text-only body (two columns from 960px); heading on the left with its sentence on the right, on one foot.

The home hero centres its words in the painting's sky. The painting runs from the top of the window (behind the header) to below the words, and the demo crosses its lower edge, half on the water and half on paper. Other pages have a band of the painting behind their head: sky alone below 1100px and on docs, the lighthouse whole from 1100px up. The footer ends on the painting's water and rocks rising out of the paper.

The painting always dissolves into the page through a stepped linear mask; it never ends on an edge. Where words stand on dark parts of it in the light theme, a soft radial bank of the ground colour lies behind them. It has no edge and is not a panel.

Docs are a 232px list of pages beside a reading column from 900px; below that the list follows the article.

Layout is reserved before content arrives: the nav, account side, switch segments and pause button have set widths, so nothing shifts as a page streams in.

Breakpoints in use: 640px (phone hero, stacked tables, two-column cells), 760px (demo stacks, call above email), 900px (docs columns), 960px (section heads beside bodies), 980px (header collapses to logo, Start free and a menu button), 1000px (three-column cells, paired code), 1040px (four plans in a row), 1100px (lighthouse in page bands).

## Elevation & Depth

The site is flat. Depth comes from the painting behind the page and from hairlines on it. There is one shadow, and only the product casts it.

### Shadow Vocabulary

- **Window** (`box-shadow: 0 0 0 1px var(--line), 0 34px 70px -30px rgb(12 30 36 / 0.5)`; dark `0 0 0 1px rgb(255 255 255 / 0.12), 0 34px 70px -30px rgb(0 0 0 / 0.7)`): dashboard screenshots, the approval card, the demo's email, the three hotel email cards. The demo's API call card uses the same shape a little tighter (`0 30px 60px -30px`).
- **Edge ring** (`box-shadow: inset 0 0 0 1px var(--edge)`): the outline of a pressable control. It is a line, not a shadow.

### Named Rules

**The Product Casts the Shadow Rule.** If it is not a picture of the product or a live piece of it, it gets a hairline, not a shadow. Cards, cells, plans and flow steps are bordered and flat.

**The Still Card Rule.** No lift, tilt, sheen, frost, glow or magnet on any surface, in any state. Under a pointer a control changes colour and nothing else.

## Shapes

Corners are small and set by role: 6px for chips and inline code, 10px for controls (buttons, header items, the switch, icon buttons), 12px for cards, cells' outer box, code cards and product windows. Buttons are rounded rectangles, not capsules. Circles appear only as the 9px status dot and the parts of the lighthouse's light.

Borders are 1px hairlines in `line`. A stronger border means "this is the one": the Team plan has an ink border (1px plus a 0.5px inset) and no fill of its own. Groups of described things share one box ruled into cells by 1px gaps instead of sitting as separate cards.

The brand mark is a dark rounded tile (20-unit square, radius 5) with three slanted bands in blue, teal and plum. The owner tried a redrawn lamp mark on 2026-11-17 and asked for this one back the same day. Do not redraw it unasked.

## Components

### Buttons

Plain rounded rectangles with the label centred.

- **Shape:** 10px corners, minimum height 46px, padding 10px 22px, label at body size and weight 550.
- **Primary:** ink fill with paper text. Hover mixes the fill 86% with the ground.
- **Secondary:** the plate fill with an inset 1px edge ring and ink text, so it reads on the painting and on paper. Hover is ink at 7% over the ground.
- **Small:** minimum height 38px, padding 6px 16px, 0.9375rem. Used in the header and on plan cards.
- **Quiet:** an underlined ink link (underline at 35%, full on hover) for "read on" actions.
- **Focus:** the global ring, 2px sea green at 3px offset.

### Segmented switch (the hotel switch)

The home demo's signature control. One bar of paper with 10px corners and a 1px edge ring, in three equal segments ruled apart by hairlines, each 40px high (44px on a phone). The chosen segment is filled with that hotel's own colour with white text, so the control wears the change it makes to the email. A 40px pause button on a plate sits beside it and disappears, keeping its room, once the demo has finished turning.

### Cards / Containers

- **Card** (plans, flow steps): 12px corners, surface fill, 1px hairline border, no shadow. Plan padding 26px 24px 24px.
- **Cells:** one bordered 12px box divided by 1px hairline gaps into ground-coloured cells (padding 24px 26px 28px), two or three across. An odd last cell stretches to the box's edge.
- **Product window:** 12px corners, surface fill, the window shadow. Holds a screenshot saved dark and light; the right one shows for the theme.
- **Email cards:** white in both themes, in the example Workspace's font, colour and button radius. They are the product and carry its shadow.
- **Code card:** code-ground fill in both themes, 12px corners, optional caption band with a hairline under it, a 44px copy button at the top right. Code never wraps; a line that runs past the edge fades out over 64px while there is more to scroll to. On dark the card gets an inset 1px white-10% ring.

### Chips

- **Inline code:** ink at 7% behind the token, 6px corners, 0.86em. A token moves to the next line whole.
- **Prompt chip:** what people type to an assistant. Surface fill, hairline border, 6px corners, padding 10px 14px.

### Lists and tables

- **Numbered and steps:** each item under a hairline with a serif numeral (2.25rem). Steps set the numeral in an 88px left column.
- **Ruled list, terms, questions:** rows separated by hairlines on the paper, no bullets. A question row is at least 60px high with a chevron drawn from two 1.5px borders.
- **Tables:** rows ruled by hairlines, the head's rule in `edge`, no fills or zebra. On a phone a `stack` table turns each row into a block with its labels.

### Navigation

- **Header:** logo left, six links, then the theme switch, Sign in and Start free. Items are 40px boxes with 10px corners and centred labels at 0.9375rem/500. Hover changes the text to `ink-hover`; there is no slab behind it. The current page is underlined (1.5px, 6px offset).
- **States:** clear over the painting at the top of a page; paper with a hairline once scrolled more than 4px. The change is one attribute set at once, with no fade.
- **Phone (980px and below):** logo, Start free and a 40px menu button that opens a sheet of paper under the bar with 50px link rows ruled by hairlines.
- **Tabs:** one thing done several ways (connecting each assistant). The chosen tab is filled like the main button (10px corners, 40px high), the others are plain muted words; one panel shows under them, at most 760px wide, holding a code card and a short note. They wrap to a second row on a phone. Without scripts there are no tabs and every panel shows under its name.
- **Theme switch:** a 40px icon button (sun or moon, 18px stroke icons). The change is instant; the choice is kept in `localStorage` `livery.darkMode` and applied before paint.
- **Docs list:** muted links at 0.9375rem; the current page is ink at 550 with a 2px amber mark on its left.
- **Footer:** columns of muted links above a hairline, then the painting's lower band.

### The lighthouse's light (dark theme only)

Three gradients laid over the painting in its own coordinates (the lamp at 85.65% across, 34.78% down), blended with `screen`: a small bright core, an amber glow, and on the home hero a soft beam. The beam sweeps about once every nine seconds and the glow swells as it passes; only `transform` and `opacity` move, it starts after the page has loaded, and it pauses while the painting is off screen. Page bands show the lamp and glow without the beam. Under reduced motion the lamp is lit and steady.

### Motion

- Nothing in a page's first screen moves when it opens, and a change of page is not animated.
- Below the first screen, headings and cards arrive once as they scroll into view: opacity and a 16px rise over 0.5s on `cubic-bezier(0.16, 1, 0.3, 1)`, staggered by 60ms. No scale, no blur.
- The demo turns once round by itself (every 3.2s while on screen), then stops. A press, the pause button, hover or focus holds it. The email cross-fades (140ms out, 320ms in); nothing changes size or place.
- Prompt chips type out and the approval card plays once in view.
- `prefers-reduced-motion: reduce` removes all of it, including mid-visit.

## Do's and Don'ts

### Do:

- **Do** use the one painting for every image background, at the widths in `public/backgrounds/`, and let it dissolve into the page through a mask.
- **Do** set headlines in Source Serif 4 at weight 420, with at most one italic word.
- **Do** draw structure with 1px hairlines in `line`, and outline pressable things with `edge`.
- **Do** pick corners by role: 6px chips, 10px controls, 12px cards and product windows.
- **Do** keep the window shadow for the product: screenshots, the approval card and the emails.
- **Do** centre every label in its control and give controls a set minimum height (46px buttons, 40px header items, 44px on phones for the switch).
- **Do** keep both themes on the same token names; serve dark (no `data-mode`), and read light from `livery.darkMode` ("off") before paint.
- **Do** record where every raster and font file came from beside it (`public/backgrounds/PROVENANCE.md`, `public/shots/PROVENANCE.md`, `fonts/README.md`).
- **Do** check shared decisions with the dashboard in the repo's `.claude/design-sync.md`.

### Don't:

- **Don't** make the site resemble an operating system's interface: no uniform rounded slabs, capsules, frosted bars or cards that lift and catch light. The tvOS look was tried and rejected.
- **Don't** build the dark, glowing developer page. The dark theme is the bay at blue hour, not a neon surface.
- **Don't** add light that follows the pointer, or tilt, lift, sheen or magnet on any card.
- **Don't** move anything when a page opens, and don't animate the header or the theme switch.
- **Don't** use capsule (fully rounded) buttons or fill the main button with the accent.
- **Don't** use lamp amber for text, fills or more than one small mark at a time.
- **Don't** set the serif bold, or add a second painting, a second shadow or a second easing curve.
- **Don't** redraw the brand mark. The three-band tile stays as it is unless the owner asks.
- **Don't** use the example hotels' colours for the site's own UI.
