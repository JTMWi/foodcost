import type { CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Pictures for recipes and their steps, ported from the old app. The phone
 * shrinks photos before upload (about 200-500 KB); IMAGE_MAX_BYTES is the
 * hard limit. Only JPEG, PNG and WebP, read from the bytes, never from what
 * the browser claims.
 */
export const IMAGE_MAX_BYTES = 6 * 1024 * 1024;
export const MAX_PHOTOS = 12;
/** Pictures nobody uses are kept this long, so an upload in progress or an undo still finds them. */
export const IMAGE_GRACE_MS = 24 * 3600 * 1000;
export type ImageMime = "image/jpeg" | "image/png" | "image/webp";

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function sniffImage(b: Uint8Array): ImageMime | null {
  if (b.length <= 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "image/png";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function saveImage(scope: CompanyScope, bytes: Uint8Array, opts: { userId: string | null; now?: number }): Promise<string> {
  if (bytes.length > IMAGE_MAX_BYTES)
    throw new InputError(`That picture is too large. The limit is ${IMAGE_MAX_BYTES / 1024 / 1024} MB.`, undefined, {
      key: "That picture is too large. The limit is {{v1}} MB.",
      values: { v1: IMAGE_MAX_BYTES / 1024 / 1024 },
    });
  const mime = sniffImage(bytes);
  if (!mime) throw new InputError("That file isn't a JPEG, PNG or WebP picture.");
  const id = crypto.randomUUID();
  await scope
    .insertInto("images", { id, mime, size: bytes.length, data: bytes, created_by: opts.userId, created_at: opts.now ?? Date.now() })
    .execute();
  return id;
}

export async function getImage(scope: CompanyScope, id: string): Promise<{ mime: string; data: Uint8Array } | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const r = await scope.selectFrom("images").select(["mime", "data"]).where("id", "=", id).executeTakeFirst();
  return r ? { mime: r.mime, data: new Uint8Array(r.data) } : null;
}

/** Image ids a recipe row points at: its photos and its step photos. */
export function imagesOfRecipeRow(row: { photos?: string | null; steps?: string | null }): string[] {
  const ids: string[] = [];
  try {
    for (const id of JSON.parse(row.photos ?? "[]") as unknown[]) if (typeof id === "string") ids.push(id);
  } catch {
    /* not ours */
  }
  try {
    for (const s of JSON.parse(row.steps ?? "[]") as { imageId?: unknown }[]) if (typeof s?.imageId === "string") ids.push(s.imageId);
  } catch {
    /* not ours */
  }
  return ids;
}

/** Checks that every id is a picture of this company; returns them de-duplicated. */
export async function checkImages(scope: CompanyScope, ids: string[], field: string): Promise<string[]> {
  const unique = [...new Set(ids.map(String))];
  if (!unique.length) return [];
  const found = new Set((await scope.selectFrom("images").select("id").where("id", "in", unique).execute()).map((r) => r.id));
  if (unique.some((id) => !found.has(id))) throw new InputError("A picture is missing. Add it again.", field);
  return unique;
}

/**
 * Removes pictures older than the grace period that no recipe or screen uses and no
 * recorded change could bring back (an undo restores the photo list too).
 * Returns how many were removed.
 */
export async function sweepImages(scope: CompanyScope, opts: { now?: number; graceMs?: number } = {}): Promise<number> {
  const before = (opts.now ?? Date.now()) - (opts.graceMs ?? IMAGE_GRACE_MS);
  const old = await scope.selectFrom("images").select("id").where("created_at", "<", before).execute();
  if (!old.length) return 0;
  const used = new Set<string>();
  for (const r of await scope.selectFrom("recipes").select(["photos", "steps"]).execute())
    for (const id of imagesOfRecipeRow(r)) used.add(id);
  // The pictures of how a dish is served, and the ones a recorded change of a dish could bring back.
  const servingPhotos = (json: string | null | undefined) => {
    try {
      for (const id of JSON.parse(json ?? "[]") as unknown[]) if (typeof id === "string") used.add(id);
    } catch {
      /* not a list: names no picture */
    }
  };
  for (const r of await scope.selectFrom("menu_items").select("serving_photos").execute()) servingPhotos(r.serving_photos);
  for (const ch of await scope.selectFrom("changes").select(["before", "after"]).where("entity", "=", "menu_items").execute())
    for (const json of [ch.before, ch.after]) {
      if (!json) continue;
      try {
        servingPhotos((JSON.parse(json) as { serving_photos?: string | null }).serving_photos);
      } catch {
        /* skip */
      }
    }
  // A picture on a paired screen is in use too (ADR 0029, phase 5).
  for (const r of await scope.selectFrom("display_slides").select("image_id").execute()) used.add(r.image_id);
  // And the artwork of a picture menu.
  for (const r of await scope.selectFrom("menus").select("image_id").where("image_id", "is not", null).execute()) used.add(r.image_id!);
  // And the picture a schedule shows when nothing is scheduled (kept in the schedule's `outside` JSON).
  for (const r of await scope.selectFrom("menu_schedules").select("outside").execute()) {
    try {
      const id = (JSON.parse(r.outside) as { picture?: { imageId?: unknown } } | null)?.picture?.imageId;
      if (typeof id === "string") used.add(id);
    } catch {
      /* skip */
    }
  }
  // So is the business's logo (ADR 0029, phase 6).
  for (const r of await scope.selectFrom("company_settings").select("value").where("key", "=", "menus.logo").execute()) used.add(r.value);
  for (const ch of await scope.selectFrom("changes").select(["before", "after"]).where("entity", "=", "recipes").execute()) {
    for (const json of [ch.before, ch.after]) {
      if (!json) continue;
      try {
        for (const id of imagesOfRecipeRow(JSON.parse(json))) used.add(id);
      } catch {
        /* skip */
      }
    }
  }
  const unused = old.map((r) => r.id).filter((id) => !used.has(id));
  for (let i = 0; i < unused.length; i += 200)
    await scope
      .deleteFrom("images")
      .where("id", "in", unused.slice(i, i + 200))
      .execute();
  return unused.length;
}
