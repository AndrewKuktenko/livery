/**
 * Whether an image has see-through parts, read from its bytes (docs/adr/0050): what the
 * `transparent_image` check needs to know of an uploaded PNG or GIF. A transparent logo with dark
 * lettering disappears when a phone's dark mode turns the email's background dark.
 */
import { inflateSync } from "node:zlib";

/**
 * True when the image has see-through parts: a PNG with a pixel whose alpha isn't full, a palette
 * entry or colour key marked transparent (`tRNS`), or a GIF with a transparent colour. JPEGs and
 * anything unreadable are false. A PNG too big to decode here, or interlaced, counts as
 * see-through whenever it has an alpha channel.
 */
export function imageHasTransparency(bytes: Uint8Array): boolean {
  if (startsWith(bytes, PNG_SIGNATURE)) return pngHasTransparency(bytes);
  if (startsWith(bytes, GIF87) || startsWith(bytes, GIF89)) return gifHasTransparency(bytes);
  return false;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GIF87 = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61];
const GIF89 = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];

/** The most decoded pixel data a check reads (a 2,000 × 2,000 RGBA image is 16 MB). */
const MAX_PIXEL_BYTES = 32 * 1024 * 1024;

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

function pngHasTransparency(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlaced = false;
  const data: Uint8Array[] = [];
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR" && body.length >= 13) {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      bitDepth = body[8]!;
      colorType = body[9]!;
      interlaced = body[12] === 1;
    }
    if (type === "tRNS") {
      // A palette's alpha per entry; for grey and RGB, a colour key shown see-through.
      return colorType === 3 ? body.some((alpha) => alpha < 255) : true;
    }
    if (type === "IDAT") data.push(body);
    if (type === "IEND") break;
    at += 12 + length;
  }
  // Only grey + alpha (4) and RGBA (6) have an alpha channel.
  if (colorType !== 4 && colorType !== 6) return false;
  if (bitDepth !== 8 && bitDepth !== 16) return true;
  const channels = colorType === 6 ? 4 : 2;
  const pixelBytes = (channels * bitDepth) / 8;
  const stride = width * pixelBytes;
  const size = (stride + 1) * height;
  if (interlaced || size > MAX_PIXEL_BYTES || size === 0) return true;
  let pixels: Uint8Array;
  try {
    pixels = new Uint8Array(inflateSync(Buffer.concat(data), { maxOutputLength: size }));
  } catch {
    return true;
  }
  if (pixels.length < size) return true;
  return rowsHaveTransparency(pixels, width, height, pixelBytes, bitDepth === 16);
}

/**
 * Undoes each row's PNG filter (None, Sub, Up, Average, Paeth) and looks for an alpha below full:
 * the last byte of each pixel, or its last two at 16 bits.
 */
function rowsHaveTransparency(
  pixels: Uint8Array,
  width: number,
  height: number,
  pixelBytes: number,
  sixteen: boolean,
): boolean {
  const stride = width * pixelBytes;
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = pixels[start]!;
    const row = pixels.slice(start + 1, start + 1 + stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= pixelBytes ? row[i - pixelBytes]! : 0;
      const up = previous[i]!;
      const upLeft = i >= pixelBytes ? previous[i - pixelBytes]! : 0;
      const predicted =
        filter === 1
          ? left
          : filter === 2
            ? up
            : filter === 3
              ? (left + up) >> 1
              : filter === 4
                ? paeth(left, up, upLeft)
                : 0;
      row[i] = (row[i]! + predicted) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const end = (x + 1) * pixelBytes;
      if (row[end - 1] !== 255 || (sixteen && row[end - 2] !== 255)) return true;
    }
    previous = row;
  }
  return false;
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

/**
 * Whether a GIF has a transparent colour: a Graphic Control Extension with its transparency flag,
 * found by walking the GIF's blocks.
 */
function gifHasTransparency(bytes: Uint8Array): boolean {
  let at = 6;
  const packed = bytes[at + 4] ?? 0;
  at += 7;
  if (packed & 0x80) at += 3 * 2 ** ((packed & 0x07) + 1);
  /** Skips data sub-blocks (each a length byte, then that many bytes) to the terminator. */
  const skipSubBlocks = () => {
    while (at < bytes.length && bytes[at] !== 0) at += bytes[at]! + 1;
    at += 1;
  };
  while (at < bytes.length) {
    const introducer = bytes[at];
    if (introducer === 0x21) {
      const label = bytes[at + 1];
      if (label === 0xf9 && ((bytes[at + 3] ?? 0) & 0x01) === 1) return true;
      at += 2;
      skipSubBlocks();
    } else if (introducer === 0x2c) {
      const local = bytes[at + 9] ?? 0;
      at += 10;
      if (local & 0x80) at += 3 * 2 ** ((local & 0x07) + 1);
      at += 1; // The LZW minimum code size.
      skipSubBlocks();
    } else {
      break;
    }
  }
  return false;
}
