import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/db";
import {
  PDF_MAX_BYTES,
  PICTURE_MAX_BYTES,
  SLIDES_MAX_PER_SCREEN,
  SLIDES_TOTAL_MAX_BYTES,
  SLIDE_SECONDS_MAX,
  SLIDE_SECONDS_MIN,
} from "./limits.ts";
import { drawPdf, PdfBusyError, PdfLockedError, PdfTooHeavyError, PdfTooManyPagesError, PdfUnreadableError } from "./pdf-pages.ts";
import { sniffPicture } from "./sniff.ts";

/*
 * Menu pictures on a paired screen (ADR 0029, phase 5). A picture is a slide: how long it shows, whole or filled, and the days it shows from
 * and until. The bytes are a row of `images`, as recipe photos are. Nothing here knows what is on a picture, so it does not follow prices.
 */
export interface Slide {
  id: string;
  deviceId: string;
  imageId: string;
  seconds: number;
  fit: "whole" | "fill";
  from: string | null;
  until: string | null;
  sort: number;
}
/** A picture ready to be saved: its bytes and what they are. */
export interface Prepared {
  bytes: Uint8Array;
  mime: "image/png" | "image/jpeg" | "image/webp";
}

const MB = 1024 * 1024;

/**
 * Checks an upload and, for a PDF, draws its pages. Reads no database, so it is called before the company transaction (a drawing
 * takes seconds and runs on a thread of its own). Plain messages for the person, who is told what to do next.
 */
export async function prepareUpload(bytes: Uint8Array): Promise<Prepared[]> {
  const kind = sniffPicture(bytes);
  if (!kind) throw new InputError("That file isn't a PNG, JPG or PDF. Save the design as one of those and try again.", "file");
  if (kind === "application/pdf") {
    if (bytes.length > PDF_MAX_BYTES)
      throw new InputError(`That PDF is too large. The limit is ${PDF_MAX_BYTES / MB} MB.`, "file", {
        key: "That PDF is too large. The limit is {{v1}} MB.",
        values: { v1: PDF_MAX_BYTES / MB },
      });
    let pages: Buffer[];
    try {
      pages = await drawPdf(bytes);
    } catch (e) {
      if (
        e instanceof PdfBusyError ||
        e instanceof PdfLockedError ||
        e instanceof PdfTooManyPagesError ||
        e instanceof PdfTooHeavyError ||
        e instanceof PdfUnreadableError
      )
        throw new InputError(e.message, "file");
      throw e;
    }
    for (const p of pages)
      if (p.length > PICTURE_MAX_BYTES)
        throw new InputError("A page of that PDF makes too large a picture. Save it as a picture (PNG or JPG) and upload that.", "file");
    return pages.map((p) => ({ bytes: new Uint8Array(p), mime: "image/jpeg" as const }));
  }
  if (bytes.length > PICTURE_MAX_BYTES)
    throw new InputError(`That picture is too large. The limit is ${PICTURE_MAX_BYTES / MB} MB.`, "file", {
      key: "That picture is too large. The limit is {{v1}} MB.",
      values: { v1: PICTURE_MAX_BYTES / MB },
    });
  return [{ bytes, mime: kind }];
}

const rowToSlide = (r: {
  id: string;
  device_id: string;
  image_id: string;
  seconds: number;
  fit: string;
  show_from: string | null;
  show_until: string | null;
  sort: number;
}): Slide => ({
  id: r.id,
  deviceId: r.device_id,
  imageId: r.image_id,
  seconds: r.seconds,
  fit: r.fit === "fill" ? "fill" : "whole",
  from: r.show_from,
  until: r.show_until,
  sort: r.sort,
});

const COLUMNS = ["id", "device_id", "image_id", "seconds", "fit", "show_from", "show_until", "sort"] as const;

export async function listSlides(scope: CompanyScope, deviceId: string): Promise<Slide[]> {
  const rows = await scope
    .selectFrom("display_slides")
    .select(COLUMNS)
    .where("device_id", "=", deviceId)
    .orderBy("sort")
    .orderBy("created_at")
    .execute();
  return rows.map(rowToSlide);
}

/** The slides that show on `day` (an ISO date in the screen's site), in order. */
export async function activeSlides(scope: CompanyScope, deviceId: string, day: string): Promise<Slide[]> {
  return (await listSlides(scope, deviceId)).filter((s) => (!s.from || s.from <= day) && (!s.until || s.until >= day));
}

/** Bytes of all slide pictures of the business. */
export async function slideBytes(scope: CompanyScope): Promise<number> {
  const rows = await scope
    .selectFrom("display_slides")
    .innerJoin("images", "images.id", "display_slides.image_id")
    .select("images.size")
    .execute();
  return rows.reduce((n, r) => n + Number(r.size), 0);
}

/** The picture ids the schedules name for when nothing is scheduled, read from their stored JSON. */
export async function schedulePictureIds(scope: CompanyScope): Promise<string[]> {
  const ids: string[] = [];
  for (const r of await scope.selectFrom("menu_schedules").select("outside").execute()) {
    try {
      const id = (JSON.parse(r.outside) as { picture?: { imageId?: unknown } } | null)?.picture?.imageId;
      if (typeof id === "string" && id) ids.push(id);
    } catch {
      /* an unreadable row names no picture */
    }
  }
  return ids;
}

/**
 * Bytes of the artwork of all picture menus of the business, and of the pictures its schedules show when nothing is scheduled: they share
 * the total with the slides.
 */
export async function menuPictureBytes(scope: CompanyScope): Promise<number> {
  const rows = await scope.selectFrom("menus").innerJoin("images", "images.id", "menus.image_id").select("images.size").execute();
  const ids = await schedulePictureIds(scope);
  const more = ids.length ? await scope.selectFrom("images").select("size").where("id", "in", ids).execute() : [];
  return [...rows, ...more].reduce((n, r) => n + Number(r.size), 0);
}

/** Saves the pictures as slides at the end of the screen's list, with the limits for one screen and for the business. */
export async function addSlides(
  scope: CompanyScope,
  deviceId: string,
  pictures: Prepared[],
  opts: { userId: string | null; now?: number; /** Tests only: a smaller business total. */ totalMax?: number },
): Promise<Slide[]> {
  const device = await scope
    .selectFrom("devices")
    .select(["id", "mode"])
    .where("id", "=", deviceId)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  if (!device) throw new InputError("That screen isn't here any more.", "screen");
  if (device.mode !== "pictures")
    throw new InputError("Only a screen set to show pictures takes pictures. Change what it shows first.", "screen");
  if (pictures.length === 0) throw new InputError("There is nothing to add.", "file");
  const have = await listSlides(scope, deviceId);
  if (have.length + pictures.length > SLIDES_MAX_PER_SCREEN)
    throw new InputError(`A screen shows at most ${SLIDES_MAX_PER_SCREEN} pictures. Remove some first.`, "file", {
      key: "A screen shows at most {{SLIDES_MAX_PER_SCREEN}} pictures. Remove some first.",
      values: { SLIDES_MAX_PER_SCREEN },
    });
  const add = pictures.reduce((n, p) => n + p.bytes.length, 0);
  const totalMax = opts.totalMax ?? SLIDES_TOTAL_MAX_BYTES;
  if ((await slideBytes(scope)) + (await menuPictureBytes(scope)) + add > totalMax)
    throw new InputError(`Pictures on screens may take ${totalMax / MB} MB together. Remove some you no longer show first.`, "file", {
      key: "Pictures on screens may take {{v1}} MB together. Remove some you no longer show first.",
      values: { v1: totalMax / MB },
    });
  const now = opts.now ?? Date.now();
  let sort = have.reduce((m, s) => Math.max(m, s.sort), -1) + 1;
  const made: Slide[] = [];
  for (const p of pictures) {
    const imageId = crypto.randomUUID();
    const id = crypto.randomUUID();
    await scope
      .insertInto("images", { id: imageId, mime: p.mime, size: p.bytes.length, data: p.bytes, created_by: opts.userId, created_at: now })
      .execute();
    await scope
      .insertInto("display_slides", {
        id,
        device_id: deviceId,
        image_id: imageId,
        seconds: 10,
        fit: "whole",
        show_from: null,
        show_until: null,
        sort,
        created_at: now,
      })
      .execute();
    made.push({ id, deviceId, imageId, seconds: 10, fit: "whole", from: null, until: null, sort });
    sort += 1;
  }
  return made;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown, field: string): string | null => {
  if (v == null || v === "") return null;
  if (
    typeof v !== "string" ||
    !DAY.test(v) ||
    Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ||
    new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v
  )
    throw new InputError("Write the day like 2027-03-14.", field);
  return v;
};

export interface SlideChange {
  seconds?: unknown;
  fit?: unknown;
  from?: unknown;
  until?: unknown;
}
export async function updateSlide(scope: CompanyScope, slideId: string, input: SlideChange): Promise<Slide> {
  const row = await scope.selectFrom("display_slides").select(COLUMNS).where("id", "=", slideId).executeTakeFirst();
  if (!row) throw new InputError("That picture isn't on the screen any more.", "slide");
  const cur = rowToSlide(row);
  let seconds = cur.seconds;
  if (input.seconds !== undefined) {
    if (
      typeof input.seconds !== "number" ||
      !Number.isInteger(input.seconds) ||
      input.seconds < SLIDE_SECONDS_MIN ||
      input.seconds > SLIDE_SECONDS_MAX
    )
      throw new InputError(`Show each picture for ${SLIDE_SECONDS_MIN} to ${SLIDE_SECONDS_MAX} seconds.`, "seconds", {
        key: "Show each picture for {{SLIDE_SECONDS_MIN}} to {{SLIDE_SECONDS_MAX}} seconds.",
        values: { SLIDE_SECONDS_MIN, SLIDE_SECONDS_MAX },
      });
    seconds = input.seconds;
  }
  let fit = cur.fit;
  if (input.fit !== undefined) {
    if (input.fit !== "whole" && input.fit !== "fill") throw new InputError("Choose whole picture or fill the screen.", "fit");
    fit = input.fit;
  }
  const from = input.from !== undefined ? day(input.from, "from") : cur.from;
  const until = input.until !== undefined ? day(input.until, "until") : cur.until;
  if (from && until && from > until) throw new InputError("The last day can't be before the first day.", "until");
  await scope.updateTable("display_slides").set({ seconds, fit, show_from: from, show_until: until }).where("id", "=", slideId).execute();
  return { ...cur, seconds, fit, from, until };
}

/** Moves a slide one place earlier or later in the screen's order. */
export async function moveSlide(scope: CompanyScope, slideId: string, direction: "up" | "down"): Promise<Slide[]> {
  const row = await scope.selectFrom("display_slides").select(["device_id"]).where("id", "=", slideId).executeTakeFirst();
  if (!row) throw new InputError("That picture isn't on the screen any more.", "slide");
  const all = await listSlides(scope, row.device_id);
  const i = all.findIndex((s) => s.id === slideId);
  const j = direction === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= all.length) return all;
  const moved = [...all];
  [moved[i], moved[j]] = [moved[j]!, moved[i]!];
  for (const [n, s] of moved.entries()) await scope.updateTable("display_slides").set({ sort: n }).where("id", "=", s.id).execute();
  return listSlides(scope, row.device_id);
}

/** Takes a slide off its screen and deletes its picture. */
export async function removeSlide(scope: CompanyScope, slideId: string): Promise<boolean> {
  const row = await scope.selectFrom("display_slides").select("image_id").where("id", "=", slideId).executeTakeFirst();
  if (!row) return false;
  await scope.deleteFrom("display_slides").where("id", "=", slideId).execute();
  await scope.deleteFrom("images").where("id", "=", row.image_id).execute();
  return true;
}

/** The picture of one slide, for the screen that shows it and for the back office list. */
export async function slidePicture(
  scope: CompanyScope,
  slideId: string,
  deviceId?: string,
): Promise<{ mime: string; data: Uint8Array } | null> {
  let q = scope
    .selectFrom("display_slides")
    .innerJoin("images", "images.id", "display_slides.image_id")
    .select(["images.mime", "images.data"])
    .where("display_slides.id", "=", slideId);
  if (deviceId) q = q.where("display_slides.device_id", "=", deviceId);
  const r = await q.executeTakeFirst();
  return r ? { mime: r.mime, data: new Uint8Array(r.data) } : null;
}
