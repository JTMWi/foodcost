/** What a file is, read from its bytes and never from its name or what the browser says it is. */
export type PictureKind = "image/png" | "image/jpeg" | "image/webp" | "application/pdf";

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function sniffPicture(b: Uint8Array): PictureKind | null {
  if (b.length <= 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "image/png";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "image/webp";
  // A PDF starts with %PDF- (some writers put a few bytes first, never more than 1 KB).
  if (ascii(b.subarray(0, 1024), 0, Math.min(1024, b.length)).includes("%PDF-")) return "application/pdf";
  return null;
}
