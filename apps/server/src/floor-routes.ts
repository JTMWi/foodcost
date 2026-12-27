import type { Hono } from "hono";
import type { FloorApi } from "@foodcost/api-contract";
import {
  addTable,
  addItem,
  addWall,
  addZone,
  fitDraft,
  keepDraft,
  readingFrom,
  siteOf,
  listPlan,
  placeMark,
  removeMark,
  updateMark,
  removeItem,
  removeTable,
  removeWall,
  removeZone,
  setZoneTables,
  updateItem,
  updateTable,
  updateWall,
  updateZone,
  getPlanWidth,
  setPlanWidth,
  roomOf,
  ROOM_KINDS,
} from "@foodcost/floor";
import { photoReaderConfig, photoType, readRoomPhotos, PHOTOS_MAX, PHOTOS_MIN, PHOTO_BYTES_MAX, type RoomPhoto } from "@foodcost/importer";
import { InputError, type Sealer } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";
import { typedRoutes } from "./typed-routes.ts";

/**
 * The floor plan (ADR 0037): the zones and tables of a site, with their seats and their place on the plan. Whoever may read the plan
 * sees it (front of house, cooks); drawing and changing it needs `floor write`. No prices, no people.
 */
export function floorRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null = null) {
  const { allowed, refuse, changeContext, run, log } = k;
  const route = typedRoutes<FloorApi>(app, k);
  route("GET /floor", async (c, t) => {
    if (!allowed(c, "floor", "read")) return refuse(c);
    const siteId = c.req.query("siteId") || null;
    return t.answer(
      await run(c, async (s) => ({
        ...(await listPlan(s, siteId, c.req.query("room") || null)),
        widthM: siteId ? await getPlanWidth(s, siteId) : null,
      })),
    );
  });
  /** How many metres the plan of a site is across, for the sizes shown on screen; moves and resizes nothing. */
  route("PUT /floor/scale", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    return t.answer({ widthM: await run(c, (s) => setPlanWidth(s, input)) });
  });
  route("POST /floor/zones", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    const id = await run(c, (s) => addZone(s, changeContext(c), { siteId: input.siteId, name: input.name }));
    return t.answer({ id }, 201);
  });
  route("PATCH /floor/zones/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    if (!(await run(c, (s) => updateZone(s, changeContext(c), t.params.id, input)))) return c.json({ error: "That zone is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("PUT /floor/zones/:id/tables", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    if (!(await run(c, (s) => setZoneTables(s, changeContext(c), t.params.id, input)))) return c.json({ error: "That zone is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("DELETE /floor/zones/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeZone(s, changeContext(c), t.params.id)))) return c.json({ error: "That zone is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("POST /floor/tables", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    const id = await run(c, (s) => addTable(s, changeContext(c), input));
    return t.answer({ id }, 201);
  });
  route("PATCH /floor/tables/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    if (!(await run(c, (s) => updateTable(s, changeContext(c), t.params.id, input)))) return c.json({ error: "That table is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("DELETE /floor/tables/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeTable(s, changeContext(c), t.params.id)))) return c.json({ error: "That table is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("POST /floor/walls", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    const id = await run(c, (s) => addWall(s, changeContext(c), input));
    return t.answer({ id }, 201);
  });
  route("PATCH /floor/walls/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    if (!(await run(c, (s) => updateWall(s, changeContext(c), t.params.id, input)))) return c.json({ error: "That wall is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("DELETE /floor/walls/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeWall(s, changeContext(c), t.params.id)))) return c.json({ error: "That wall is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("POST /floor/items", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    const id = await run(c, (s) => addItem(s, changeContext(c), input));
    return t.answer({ id }, 201);
  });
  route("PATCH /floor/items/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    if (!(await run(c, (s) => updateItem(s, changeContext(c), t.params.id, input)))) return c.json({ error: "That piece is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("DELETE /floor/items/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeItem(s, changeContext(c), t.params.id)))) return c.json({ error: "That piece is gone." }, 404);
    return t.answer({ ok: true });
  });
  // The kitchen plan (ADR 0037, amendment): a station or a stock location placed on it, and moved.
  route("POST /floor/marks", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    const id = await run(c, (s) => placeMark(s, changeContext(c), input));
    return t.answer({ id }, 201);
  });
  route("PATCH /floor/marks/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    if (!(await run(c, (s) => updateMark(s, changeContext(c), t.params.id, input)))) return c.json({ error: "That one is gone." }, 404);
    return t.answer({ ok: true });
  });
  route("DELETE /floor/marks/:id", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeMark(s, changeContext(c), t.params.id)))) return c.json({ error: "That one is gone." }, 404);
    return t.answer({ ok: true });
  });

  // A draft of the walls, doors and windows of a room, read from photos (plan doc "Kitchen floor plan from photos"). The photos go to
  // Anthropic with the business's own key and are not kept; nothing is written until the person keeps the draft.
  route("POST /floor/draft", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    if (typeof input.siteId !== "string" || !input.siteId) throw new InputError("Choose the site.", "siteId");
    if (!Array.isArray(input.photos) || input.photos.length < PHOTOS_MIN || input.photos.length > PHOTOS_MAX)
      throw new InputError(`Send ${PHOTOS_MIN} to ${PHOTOS_MAX} photos of the room.`, "photos");
    const photos: RoomPhoto[] = [];
    for (const raw of input.photos) {
      const bytes = typeof raw === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(raw) ? Buffer.from(raw, "base64") : null;
      const mime = bytes ? photoType(bytes) : null;
      if (!bytes || !mime) throw new InputError("One of the photos is not a picture this can read. Use JPEG, PNG or WebP.", "photos");
      if (bytes.length > PHOTO_BYTES_MAX) throw new InputError("One of the photos is too large. Send smaller ones.", "photos");
      photos.push({ bytes, mime });
    }
    // The room and site are checked before anything leaves this server.
    await run(c, async (s) => {
      await siteOf(s, input.siteId);
      await listPlan(s, input.siteId as string, input.room);
    });
    const cfg = await run(c, (s) => photoReaderConfig(s, sealer));
    await log(c, "floor.photo_draft", { photos: photos.length });
    let text: string;
    try {
      const room = roomOf(input.room);
      text = await readRoomPhotos(cfg, photos, {
        kinds: ROOM_KINDS[room].filter((k) => k !== "door" && k !== "window"),
        tables: room === "dining",
      });
    } catch (e) {
      return c.json({ error: String((e as Error)?.message ?? e).slice(0, 400), field: "photos" }, 502);
    }
    const reading = readingFrom(text, input.room);
    return t.answer({ reading, draft: fitDraft(reading) });
  });
  // The same draft again at the length the person measured: no photos, no key, nothing saved.
  route("POST /floor/draft/fit", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    return t.answer({ draft: fitDraft(readingFrom(input.reading), input.anchor) });
  });
  route("POST /floor/draft/keep", async (c, t) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await t.sent();
    return t.answer(await run(c, (s) => keepDraft(s, changeContext(c), input)), 201);
  });
}
