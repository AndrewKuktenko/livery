# The site's font files: where they came from

Four files, 50 KB together, made on 2026-11-17. `src/site.ts` reads them and writes them into one
stylesheet (`/assets/fonts.<hash>.css`) as `data:` addresses. They are cut down from the
Fontsource packages to the weights, the optical size and the characters the site sets, so the
site needs no font package at build time: none is in `package.json` or the pnpm catalog.

| File | Bytes | From | What it is |
|---|---|---|---|
| `source-serif-4-display.woff2` | 15,200 | `@fontsource-variable/source-serif-4` 5.3.1, `files/source-serif-4-latin-opsz-normal.woff2` | Source Serif 4 pinned at weight 420, optical size 60: headings and the wordmark |
| `source-serif-4-display-italic.woff2` | 11,480 | the same package, `files/source-serif-4-latin-opsz-italic.woff2` | Its italic, pinned the same: the home headline's stressed word |
| `hanken-grotesk-400-600.woff2` | 18,260 | `@fontsource-variable/hanken-grotesk` 5.3.0, `files/hanken-grotesk-latin-wght-normal.woff2` | Hanken Grotesk with its weight axis kept from 400 to 600: text and controls |
| `commit-mono-400.woff2` | 5,324 | `@fontsource/commit-mono` 5.3.0, `files/commit-mono-latin-400-normal.woff2` | Commit Mono 400: code |

All three faces are under the SIL Open Font License 1.1.

## Characters

- Serif roman and sans (`TEXT`): `U+0020-007E, U+00A0-00FF, U+2010-2027, U+2030-203A, U+20AC,
  U+2190-2193, U+2212, U+2713`. The built pages were scanned (every text node outside code): they
  use nothing outside these ranges. A character the source file doesn't have (the arrows, the
  check mark) is simply absent, and would show in the fallback face.
- Serif italic (`STRESS`): `U+0020-007E, U+2010-2027`: letters and punctuation, for one word.
- Mono (`CODE`): `U+0020-007E, U+00E0, U+00E9, U+00F4, U+2026`: printable ASCII and the four
  other characters the site's code samples hold (à é ô …).

`test/site.test.ts` fails if a page sets a character outside these ranges, so a new one is
noticed: add it to the range here and in the test, and rebuild the file.

## Layout features kept

Kerning and standard ligatures everywhere (`kern`, `liga`); lining and tabular figures in the
serif roman (`lnum`, `tnum`: step numerals and prices); tabular figures in the sans (`tnum`:
tables of prices); none in the mono. Hinting is dropped (`--no-hinting`).

## How to rebuild them

With fontTools 4.60.2 and brotli in a Python virtual environment, and the three packages
unpacked (`npm pack <name>@<version>`, then `tar -xzf`):

```sh
python3 -m venv venv && venv/bin/pip install fonttools brotli

TEXT="U+0020-007E,U+00A0-00FF,U+2010-2027,U+2030-203A,U+20AC,U+2190-2193,U+2212,U+2713"
STRESS="U+0020-007E,U+2010-2027"
CODE="U+0020-007E,U+00E0,U+00E9,U+00F4,U+2026"

venv/bin/fonttools varLib.instancer source-serif-4-latin-opsz-normal.woff2 wght=420 opsz=60 -o serif.ttf
venv/bin/pyftsubset serif.ttf --unicodes="$TEXT" --layout-features=kern,liga,lnum,tnum \
  --no-hinting --flavor=woff2 --output-file=source-serif-4-display.woff2

venv/bin/fonttools varLib.instancer source-serif-4-latin-opsz-italic.woff2 wght=420 opsz=60 -o serif-italic.ttf
venv/bin/pyftsubset serif-italic.ttf --unicodes="$STRESS" --layout-features=kern,liga \
  --no-hinting --flavor=woff2 --output-file=source-serif-4-display-italic.woff2

venv/bin/fonttools varLib.instancer hanken-grotesk-latin-wght-normal.woff2 wght=400:600 -o sans.ttf
venv/bin/pyftsubset sans.ttf --unicodes="$TEXT" --layout-features=kern,liga,tnum \
  --no-hinting --flavor=woff2 --output-file=hanken-grotesk-400-600.woff2

venv/bin/pyftsubset commit-mono-latin-400-normal.woff2 --unicodes="$CODE" --layout-features= \
  --no-hinting --flavor=woff2 --output-file=commit-mono-400.woff2
```

After rebuilding, measure the fallback faces again (`src/styles.css`, "Serif Fallback" and "Sans
Fallback"): they are sized to these files' widths.
