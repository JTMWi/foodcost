import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import type { Context } from "hono";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
  // The licence texts of the menu fonts (`/screen/fonts/<family>/LICENSE.txt`).
  ".txt": "text/plain; charset=utf-8",
};

/** Text shrinks to about a third; fonts and pictures are packed already. */
const PACKS = new Set([".html", ".js", ".css", ".svg", ".webmanifest", ".json", ".txt"]);
const MIN_TO_PACK = 1024;
const pack = {
  br: (b: Buffer) =>
    promisify(brotliCompress)(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }),
  gzip: (b: Buffer) => promisify(gzip)(b, { level: 9 }),
};
type Packing = keyof typeof pack;
/** Packed once per file and kept: the files only change when the app is updated (new size or time means a new entry). */
const packed = new Map<string, Promise<Buffer>>();
const MAX_KEPT = 400;

/** What the browser says it can unpack (Accept-Encoding), brotli before gzip; "q=0" means not that one. */
export function packingFor(acceptEncoding: string | undefined): Packing | null {
  const offered = new Map<string, number>();
  for (const part of (acceptEncoding ?? "").split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find((x) => x != null);
    if (name) offered.set(name.trim(), q == null ? 1 : Number(q));
  }
  const takes = (n: Packing) => (offered.get(n) ?? 0) > 0;
  return takes("br") ? "br" : takes("gzip") ? "gzip" : null;
}

/**
 * Serves a built front end (apps/web/dist at /, apps/inventory/dist under /inventory). Files under /assets/ have a
 * content hash in their name, so browsers may keep them for a year; the page
 * itself is checked on every visit so an update shows up straight away.
 * Unknown types and anything outside the folder are not served. Text files go out packed
 * (brotli or gzip, whichever the browser takes); only these files, never an API answer.
 */
export function staticFiles(root: string, prefix = "") {
  const base = normalize(root.endsWith(sep) ? root : root + sep);
  return async (c: Context) => {
    let rel: string;
    try {
      rel = decodeURIComponent(c.req.path.slice(prefix.length));
    } catch {
      return null;
    }
    if (rel.includes("\0")) return null;
    if (rel === "/" || rel === "") rel = "/index.html";
    const file = normalize(join(base, rel));
    if (!file.startsWith(base)) return null;
    const type = TYPES[extname(file).toLowerCase()];
    if (!type) return null;
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return null;
    const headers: Record<string, string> = {
      "Content-Type": type,
      "Cache-Control": rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    };
    const how = PACKS.has(extname(file).toLowerCase()) && info.size >= MIN_TO_PACK ? packingFor(c.req.header("accept-encoding")) : null;
    if (PACKS.has(extname(file).toLowerCase())) headers.Vary = "Accept-Encoding";
    if (!how) return c.body(await readFile(file), 200, headers);
    const key = `${how}:${file}:${info.size}:${info.mtimeMs}`;
    let body = packed.get(key);
    if (!body) {
      if (packed.size >= MAX_KEPT) packed.clear();
      body = readFile(file).then(pack[how]);
      packed.set(key, body);
      // A file that couldn't be read or packed is tried again next time.
      body.catch(() => packed.delete(key));
    }
    return c.body(new Uint8Array(await body), 200, { ...headers, "Content-Encoding": how });
  };
}
