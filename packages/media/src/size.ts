/**
 * The size of a picture in pixels, read from its first bytes (PNG, JPEG, WebP). A picture menu keeps it, so a screen knows the shape of
 * the artwork before the picture itself has arrived. Null when the bytes do not say.
 */
export interface PictureSize {
  width: number;
  height: number;
}

const be16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const be32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const le24 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const tag = (b: Uint8Array, i: number) => String.fromCharCode(b[i]!, b[i + 1]!, b[i + 2]!, b[i + 3]!);
const sane = (width: number, height: number): PictureSize | null =>
  width > 0 && height > 0 && width <= 30_000 && height <= 30_000 ? { width, height } : null;

function jpegSize(b: Uint8Array): PictureSize | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = b[i + 1]!;
    // Fill bytes and markers that stand alone.
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    // Start of frame: every C0..CF except the three that are tables.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return sane(be16(b, i + 7), be16(b, i + 5));
    const length = be16(b, i + 2);
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

function webpSize(b: Uint8Array): PictureSize | null {
  if (b.length < 30) return null;
  const chunk = tag(b, 12);
  if (chunk === "VP8 ") return sane(le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff);
  if (chunk === "VP8L") {
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
    return sane((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (chunk === "VP8X") return sane(le24(b, 24) + 1, le24(b, 27) + 1);
  return null;
}

export function pictureSize(b: Uint8Array, mime: string): PictureSize | null {
  if (mime === "image/png") return b.length >= 24 && tag(b, 12) === "IHDR" ? sane(be32(b, 16), be32(b, 20)) : null;
  if (mime === "image/jpeg") return jpegSize(b);
  if (mime === "image/webp") return webpSize(b);
  return null;
}
