import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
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
};

/**
 * Serves a built front end (apps/web/dist at /, apps/inventory/dist under /inventory). Files under /assets/ have a
 * content hash in their name, so browsers may keep them for a year; the page
 * itself is checked on every visit so an update shows up straight away.
 * Unknown types and anything outside the folder are not served.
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
    const body = await readFile(file);
    return c.body(body, 200, {
      "Content-Type": type,
      "Cache-Control": rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
  };
}
