/**
 * Small PNG and GIF files built byte by byte, for the checks that read an uploaded image: with
 * see-through pixels or without, in each way the formats store transparency.
 */
import { crc32, deflateSync } from "node:zlib";

/** One PNG chunk: length, type, data and the CRC of type and data. */
function chunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * A `width`×`height` PNG of colour type `colorType` (2 RGB, 3 palette, 6 RGBA) at 8 bits, every
 * row filtered with `filter` (0 None, 1 Sub, 2 Up, 4 Paeth), whose pixel bytes `pixel(x, y)` gives.
 */
function png(
  width: number,
  height: number,
  colorType: 2 | 3 | 6,
  pixel: (x: number, y: number) => number[],
  { filter = 0, extra = [] as Buffer[] } = {},
): Uint8Array {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, colorType, 0, 0, 0], 8);
  const rows: number[] = [];
  let previous: number[] = [];
  for (let y = 0; y < height; y++) {
    const raw = Array.from({ length: width }, (_, x) => pixel(x, y)).flat();
    const bpp = raw.length / width;
    rows.push(filter);
    raw.forEach((byte, i) => {
      const left = i >= bpp ? raw[i - bpp]! : 0;
      const up = previous[i] ?? 0;
      const upLeft = i >= bpp ? (previous[i - bpp] ?? 0) : 0;
      const predicted =
        filter === 1 ? left : filter === 2 ? up : filter === 4 ? paeth(left, up, upLeft) : 0;
      rows.push((byte - predicted + 256) % 256);
    });
    previous = raw;
  }
  return new Uint8Array(
    Buffer.concat([
      SIGNATURE,
      chunk("IHDR", ihdr),
      ...extra,
      chunk("IDAT", deflateSync(Buffer.from(rows))),
      chunk("IEND", new Uint8Array()),
    ]),
  );
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** A 4×3 RGBA logo whose bottom-right pixel is see-through: dark lettering on nothing. */
export const TRANSPARENT_PNG = png(4, 3, 6, (x, y) => [20, 20, 20, x === 3 && y === 2 ? 0 : 255], {
  filter: 4,
});

/** A 4×3 RGBA image with every pixel solid: an alpha channel, but nothing see-through. */
export const OPAQUE_RGBA_PNG = png(4, 3, 6, (x, y) => [x * 40, y * 40, 90, 255], { filter: 1 });

/** A 4×3 RGB image: no alpha channel at all. */
export const OPAQUE_PNG = png(4, 3, 2, (x) => [x * 60, 30, 30], { filter: 2 });

/** A 2×2 palette image whose first colour is see-through (a `tRNS` chunk). */
export const PALETTE_PNG = png(2, 2, 3, (x) => [x % 2], {
  extra: [
    chunk("PLTE", new Uint8Array([255, 255, 255, 0, 0, 0])),
    chunk("tRNS", new Uint8Array([0])),
  ],
});

/** A 1×1 GIF89a, with or without a transparent colour in its Graphic Control Extension. */
function gif(transparent: boolean): Uint8Array {
  // prettier-ignore
  return new Uint8Array([
    ...Buffer.from("GIF89a", "latin1"),
    // Logical screen: 1×1, a global colour table of 2 colours.
    1, 0, 1, 0, 0x80, 0, 0,
    // The colour table: black, white.
    0, 0, 0, 255, 255, 255,
    // A Graphic Control Extension: no delay, colour 0 transparent when `transparent`.
    0x21, 0xf9, 4, transparent ? 1 : 0, 0, 0, 0, 0,
    // The image: 1×1 at 0,0, no local table, LZW data for one pixel of colour 0.
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0,
    2, 2, 0x44, 0x01, 0,
    0x3b,
  ]);
}

export const TRANSPARENT_GIF = gif(true);
export const OPAQUE_GIF = gif(false);
