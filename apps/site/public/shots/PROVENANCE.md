# Screenshots: where they came from

Every picture here is a capture of Livery's own dashboard (apps/editor), dark and light, saved
with cwebp at several widths (`name-800.webp`, `name-light-800.webp`, `name-phone.webp`, ...).
The `-phone` file is what a phone gets: a closer crop of the same capture, 800 wide.

Crops were cut with ffmpeg (lanczos) from each capture at 1600 × 1000, the picture its
`-1600.webp` holds, and encoded with cwebp (-q 82 -m 6 at full size, -q 80 for the smaller
sizes). Every edge falls in empty space: no crop cuts a word. Regions are x, y, width × height
of the 1600 × 1000 capture. The two phone crops of workspace-brand-settings are 800 wide from a
640-wide region, so they are cut from the capture at the 2400 × 1500 it was taken at.

| Files | Cropped from | Region | Shown |
|---|---|---|---|
| tour-blocks-{480,1216,phone}.webp and `-light-` | email-template-editor | 0, 0, 1216 × 760: the block list and the canvas, past the email's right edge, above the end of its button | home tour, how-it-works |
| tour-brand-colours-{480,640,phone}.webp and `-light-` | workspace-brand-settings | 40, 530, 640 × 400: the Colours rows | home tour |
| tour-publish-{480,1280,phone}.webp and `-light-` | publish-checks | 160, 96, 1280 × 800: the publish dialog | home tour, how-it-works |
| publish-dialog-{480,880,1278,phone}.webp and `-light-` | publish-checks | 161, 96, 1278 × 810: the publish dialog to its own edge, nothing of the dimmed editor behind it (phone: 800 wide) | features, shown at most about 820px wide |
| email-template-editor-phone.webp and `-light-` | email-template-editor | 282, 60, 896 × 560: the email, down to the Guests row | features, on a phone |
| workspace-brand-settings-phone.webp and `-light-` | workspace-brand-settings | 20, 206, 640 × 400: the Logo card, down to the Colours card's heading | no page now |

History (2026-11-17): the first tour-blocks crop (960 × 600) cut the email's words; the second
(1184 × 800) had another ratio than the other tour pictures. publish-checks' 800, 1200 and
phone files, which showed the editor's words cut at the capture's left edge, were replaced by
publish-dialog; publish-checks-1600 stays as the source of the crops above. The first
publish-dialog crop (136, 90, 1304 × 815) kept a sliver of the dimmed editor at its left and
top; it was cut again to the dialog's edge the same day.

History (2026-11-17): every picture was re-taken from the dashboard restyled to the site's
"Morning light" look, light and dark, and every crop cut again. The designer capture is one
CSS pixel narrower (1134 wide, not 1135), which leaves the designer's border out of its right
edge. publish-dialog moved from 160 to 161: the dialog's border is two pixels wide at each side
(160–161 and 1438–1439), and the old region kept both at the left and neither at the right.
workspace-brand-settings-phone, which had no row here and began inside the Publish button
(about 12, 186, 655 × 409), now begins under it.
