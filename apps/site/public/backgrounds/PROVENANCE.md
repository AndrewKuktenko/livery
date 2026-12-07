# Background images: where they came from

One painting, the bay with the lighthouse, is the site's whole image world: the home page's hero,
the band behind each page's head and the band that ends the footer are the same files. It shows an
invented place: no text, logos, people or real brands. The owner asked for painted backgrounds
like marklayer.app's; this is an original image, not a copy of its art.

## bay-{960,1440,1920,2560}.avif and .webp (16:9)

- **Generated** 2026-11-17 with Figma AI image generation, model `gpt-image-2.5-sunburst`, in the
  Figma file "Livery site backgrounds" (https://www.figma.com/design/9ZAiWyCOegDQ1x8Rdl9I98),
  node 2:2, at 1536×864, the largest the tool gives.
- **Prompt:** "A finely detailed gouache and oil landscape painting, museum quality, crisp
  brushwork, wide panoramic format. A calm coastal bay on a clear early morning. On the right
  third, a white lighthouse with a small keeper's cottage stands on a grassy rocky headland,
  painted clearly and in detail, catching warm low sunlight. Layered green hills and a rocky shore
  on the far left edge. Between them, still pale-blue water with a few small white sailboats and
  soft reflections. A large open sky, pale blue with thin high clouds, fills the upper half and
  the whole centre is calm and uncluttered. Natural light, soft atmospheric haze toward the
  horizon, rich but gentle colour, visible painterly texture, sharp focus, high resolution. No
  text, no logos, no people, no frame, no watermark."
- **Enlarged** four times to 6144×3456 with Upscayl 2.15.0 (`upscayl-bin`, model `remacri-4x`),
  an open-source upscaler run on this machine, so the files below are scaled down from more
  pixels than they show, never up.
- **Encoded** from that master with ffmpeg (lanczos scale): AVIF with libsvtav1 (10-bit, preset 3,
  crf 28 at 960, 30 at 1440 and 1920, 32 at 2560) and WebP with `cwebp -m 6 -sharp_yuv` (q 80, 78,
  76, 74). A page fetches one of them: the AVIF where the browser reads it, at the width its
  window needs.

The dark theme uses the same files, darkened in CSS; there is no second painting.
