import type { Hono } from "hono";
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
  type ItemInput,
  type MarkInput,
  type TableInput,
  type WallInput,
  roomOf,
  ROOM_KINDS,
} from "@foodcost/floor";
import { photoReaderConfig, photoType, readRoomPhotos, PHOTOS_MAX, PHOTOS_MIN, PHOTO_BYTES_MAX, type RoomPhoto } from "@foodcost/importer";
import { InputError, type Sealer } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The floor plan (ADR 0037): the zones and tables of a site, with their seats and their place on the plan. Whoever may read the plan
 * sees it (front of house, cooks); drawing and changing it needs `floor write`. No prices, no people.
 */
export function floorRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null = null) {
  const { allowed, refuse, changeContext, run, body, log } = k;
  app.get("/floor", async (c) => {
    if (!allowed(c, "floor", "read")) return refuse(c);
    const siteId = c.req.query("siteId") || null;
    return c.json(
      await run(c, async (s) => ({
        ...(await listPlan(s, siteId, c.req.query("room") || null)),
        widthM: siteId ? await getPlanWidth(s, siteId) : null,
      })),
    );
  });
  /** How many metres the plan of a site is across, for the sizes shown on screen; moves and resizes nothing. */
  app.put("/floor/scale", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; widthM?: unknown }>(c);
    return c.json({ widthM: await run(c, (s) => setPlanWidth(s, input)) });
  });
  app.post("/floor/zones", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; name?: unknown }>(c);
    const id = await run(c, (s) => addZone(s, changeContext(c), { siteId: input.siteId, name: input.name }));
    return c.json({ id }, 201);
  });
  app.patch("/floor/zones/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ name?: unknown; area?: unknown }>(c);
    if (!(await run(c, (s) => updateZone(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That zone is gone." }, 404);
    return c.json({ ok: true });
  });
  app.put("/floor/zones/:id/tables", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ tableIds?: unknown }>(c);
    if (!(await run(c, (s) => setZoneTables(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That zone is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/zones/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeZone(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That zone is gone." }, 404);
    return c.json({ ok: true });
  });
  app.post("/floor/tables", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<TableInput>(c);
    const id = await run(c, (s) => addTable(s, changeContext(c), input));
    return c.json({ id }, 201);
  });
  app.patch("/floor/tables/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<TableInput>(c);
    if (!(await run(c, (s) => updateTable(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That table is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/tables/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeTable(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That table is gone." }, 404);
    return c.json({ ok: true });
  });
  app.post("/floor/walls", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<WallInput>(c);
    const id = await run(c, (s) => addWall(s, changeContext(c), input));
    return c.json({ id }, 201);
  });
  app.patch("/floor/walls/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<WallInput>(c);
    if (!(await run(c, (s) => updateWall(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That wall is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/walls/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeWall(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That wall is gone." }, 404);
    return c.json({ ok: true });
  });
  app.post("/floor/items", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<ItemInput>(c);
    const id = await run(c, (s) => addItem(s, changeContext(c), input));
    return c.json({ id }, 201);
  });
  app.patch("/floor/items/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<ItemInput>(c);
    if (!(await run(c, (s) => updateItem(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That piece is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/items/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeItem(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That piece is gone." }, 404);
    return c.json({ ok: true });
  });
  // The kitchen plan (ADR 0037, amendment): a station or a stock location placed on it, and moved.
  app.post("/floor/marks", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<MarkInput>(c);
    const id = await run(c, (s) => placeMark(s, changeContext(c), input));
    return c.json({ id }, 201);
  });
  app.patch("/floor/marks/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<MarkInput>(c);
    if (!(await run(c, (s) => updateMark(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That one is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/marks/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeMark(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That one is gone." }, 404);
    return c.json({ ok: true });
  });

  // A draft of the walls, doors and windows of a room, read from photos (plan doc "Kitchen floor plan from photos"). The photos go to
  // Anthropic with the business's own key and are not kept; nothing is written until the person keeps the draft.
  app.post("/floor/draft", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; room?: unknown; photos?: unknown }>(c);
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
    return c.json({ reading, draft: fitDraft(reading) });
  });
  // The same draft again at the length the person measured: no photos, no key, nothing saved.
  app.post("/floor/draft/fit", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ reading?: unknown; anchor?: unknown }>(c);
    return c.json({ draft: fitDraft(readingFrom(input.reading), input.anchor) });
  });
  app.post("/floor/draft/keep", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{
      siteId?: unknown;
      room?: unknown;
      reading?: unknown;
      anchor?: unknown;
      replace?: unknown;
      things?: unknown;
    }>(c);
    return c.json(await run(c, (s) => keepDraft(s, changeContext(c), input)), 201);
  });
}
