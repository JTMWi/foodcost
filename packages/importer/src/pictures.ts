import { createHash } from "node:crypto";
import { IMAGE_MAX_BYTES, sniffImage, type ImageMime } from "@foodcost/kitchen";
import { safeGet } from "./fetch.ts";
import { cleanBase } from "./sources.ts";
import type { MealieConfig } from "./mealie.ts";

/** A picture fetched for an import, not stored yet (store it with saveImage, outside the fetch). */
export interface Picture {
  bytes: Uint8Array;
  mime: ImageMime;
  from: string;
}

async function fetchPicture(
  url: string,
  opts: { headers?: Record<string, string>; allowHost?: string },
): Promise<Omit<Picture, "from"> | null> {
  const r = await safeGet(url, {
    headers: { Accept: "image/webp,image/png,image/jpeg,*/*", ...opts.headers },
    timeoutMs: 15_000,
    maxBytes: IMAGE_MAX_BYTES,
    ...(opts.allowHost ? { allowHost: opts.allowHost } : {}),
  });
  if (r.status !== 200) return null;
  const mime = sniffImage(r.raw);
  return mime ? { bytes: new Uint8Array(r.raw), mime } : null;
}

/** Up to four different pictures a recipe page names; failures are skipped. */
export async function pagePictures(urls: string[], page: string): Promise<Picture[]> {
  const out: Picture[] = [];
  const seen = new Set<string>();
  for (const u of urls) {
    if (out.length >= 4) break;
    try {
      const p = await fetchPicture(u, { headers: { Referer: page } });
      if (!p) continue;
      const hash = createHash("sha1").update(p.bytes).digest("hex");
      if (seen.has(hash)) continue;
      seen.add(hash);
      out.push({ ...p, from: new URL(u).hostname });
    } catch {
      /* skip this picture */
    }
  }
  return out;
}

/** The recipe's picture from Mealie, if it has one. */
export async function mealiePicture(cfg: MealieConfig, recipeId: string): Promise<Picture[]> {
  const base = cleanBase(cfg.url);
  const allowHost = new URL(base).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  for (const f of ["original", "min-original"]) {
    try {
      const p = await fetchPicture(`${base}/api/media/recipes/${encodeURIComponent(recipeId)}/images/${f}.webp`, {
        headers: { Authorization: `Bearer ${cfg.token}` },
        allowHost,
      });
      if (p) return [{ ...p, from: "Mealie" }];
    } catch {
      /* none */
    }
  }
  return [];
}
