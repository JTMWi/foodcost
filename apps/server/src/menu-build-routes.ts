import type { Context, Hono } from "hono";
import { InputError } from "@foodcost/db";
import { safeGet } from "@foodcost/importer";
import {
  addedFontFile,
  addFont,
  fetchFont,
  FONTS,
  listAddedFonts,
  removeFont,
  draftMenu,
  getMenu,
  layoutFile,
  listMenus,
  listSchedules,
  logoId,
  logoPicture,
  menuPicture,
  prepareMenuPicture,
  putBackLayout,
  readLayoutFile,
  removeLogo,
  schedulePicture,
  setSchedulePicture,
  removeMenu,
  removeSchedule,
  saveMenu,
  saveSchedule,
  setLogo,
  setMenuPicture,
} from "@foodcost/media";
import { builtAnswer, builtFromMenu, dishesForBoxes, goneBoxes } from "./built-menu.ts";
import { type Env, type Kit } from "./route-kit.ts";
import { servePicture } from "./slide-routes.ts";

/**
 * Built menus from the back office (ADR 0029, phase 6): named menus with a look, week schedules that pick one, the business's logo, the
 * list of fonts with their licences, and a preview that is the same answer a screen gets. `device read` / `device write`, as the screens
 * themselves, so managers may too. A screen's config names a menu or a schedule (`PATCH /screens/:id`).
 * A picture menu (kind `picture`) is the owner's artwork with boxes on it: the artwork is sent to `PUT /menus/:id/picture` (read and, for
 * a PDF, drawn before the company transaction opens), the boxes are part of the menu's own save (`layout`).
 */
export function menuBuildRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, log, company } = k;
  async function companyFacts(c: Parameters<typeof company>[0]) {
    const co = await company(c);
    const row = await k.db.kysely
      .selectFrom("companies")
      .select("currency")
      .where("id", "=", c.get("member").companyId)
      .executeTakeFirstOrThrow();
    return { pricesIncludeTax: co.pricesIncludeTax, currency: row.currency };
  }

  app.get("/menus", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const co = await company(c);
    return c.json(
      await run(c, async (s) => {
        const items = await s.selectFrom("menu_items").select("category").where("archived_at", "is", null).execute();
        const menus = await listMenus(s);
        return {
          menus,
          // Boxes of picture menus that show nothing now, by menu id (only menus that have some).
          gone: await goneBoxes(s, menus, co),
          schedules: await listSchedules(s),
          logo: await logoId(s),
          // Categories of the live menu, to choose from.
          categories: [...new Set(items.map((i) => i.category).filter((n): n is string => !!n))].sort((a, b) => a.localeCompare(b)),
          // The built-in families and, marked `added`, the ones this business fetched by name.
          fonts: [...FONTS, ...(await listAddedFonts(s))],
        };
      }),
    );
  });
  /**
   * Adds a Google font by its name: the server fetches the family once (before the company transaction opens), checks its licence and
   * keeps the files, so screens get them from here and never from another site.
   */
  app.post("/menus/fonts", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    const fetched = await fetchFont((url, opts) => safeGet(url, opts), input.name);
    const font = await run(c, (s) => addFont(s, fetched, { userId: c.get("member").userId }));
    await log(c, "menus.font", { id: font.id, added: 1 });
    return c.json({ font }, 201);
  });
  app.delete("/menus/fonts/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    if (!(await run(c, (s) => removeFont(s, c.req.param("id"))))) return c.json({ error: "That font isn't in your list any more." }, 404);
    await log(c, "menus.font", { id: c.req.param("id"), removed: 1 });
    return c.json({ ok: true });
  });
  /** The style sheet, licence text and files of an added font, for the editor's preview (a screen has its own address for them). */
  app.get("/menus/fonts/:id/:file", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const file = await run(c, (s) => addedFontFile(s, c.req.param("id"), c.req.param("file")));
    return file ? serveFontFile(c, file) : c.json({ error: "That font file isn't here." }, 404);
  });
  app.post("/menus", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{
      name?: unknown;
      channel?: unknown;
      categories?: unknown;
      look?: unknown;
      kind?: unknown;
      layout?: unknown;
      dishIds?: unknown;
    }>(c);
    const menu = await run(c, (s) => saveMenu(s, null, input));
    await log(c, "menus.changed", { id: menu.id, made: 1 });
    return c.json({ menu }, 201);
  });
  app.put("/menus/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{
      name?: unknown;
      channel?: unknown;
      categories?: unknown;
      look?: unknown;
      kind?: unknown;
      layout?: unknown;
      dishIds?: unknown;
    }>(c);
    const menu = await run(c, (s) => saveMenu(s, c.req.param("id"), input));
    await log(c, "menus.changed", { id: menu.id });
    return c.json({ menu });
  });
  app.delete("/menus/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    if (!(await run(c, (s) => removeMenu(s, c.req.param("id"))))) return c.json({ error: "That menu isn't here any more." }, 404);
    await log(c, "menus.changed", { id: c.req.param("id"), removed: 1 });
    return c.json({ ok: true });
  });
  /** The answer for a look that is not saved yet, so the owner sees a change (and a refusal, such as a colour that can't be read) while typing. */
  app.post("/menus/preview", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const input = await body<{ name?: unknown; channel?: unknown; categories?: unknown; look?: unknown; dishIds?: unknown }>(c);
    const co = await companyFacts(c);
    return c.json(await run(c, (s) => builtFromMenu(s, draftMenu(input), co)));
  });
  /** What a screen would show for this menu now: the same answer as the screen's own route. */
  app.get("/menus/:id/preview", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const co = await companyFacts(c);
    const answer = await run(c, (s) => builtAnswer(s, { menuId: c.req.param("id"), siteId: "", at: Date.now(), ...co }));
    if (!answer) return c.json({ error: "That menu isn't here any more." }, 404);
    return c.json(answer);
  });
  /**
   * The artwork of a picture menu: a PNG, JPG or WebP, or one page of a PDF (`?page=`, the first when not said). The answer says how many
   * pages the file has, so the back office can offer the others. Replacing the picture keeps the boxes.
   */
  app.put("/menus/:id/picture", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length === 0) throw new InputError("Choose a file first.", "file");
    const page = c.req.query("page") ? Number(c.req.query("page")) : 1;
    const { picture, pages } = await prepareMenuPicture(bytes, page);
    const menu = await run(c, (s) => setMenuPicture(s, c.req.param("id"), picture, { userId: c.get("member").userId }));
    await log(c, "menus.changed", { id: menu.id, picture: 1 });
    return c.json({ menu, pages });
  });
  app.get("/menus/:id/picture", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const picture = await run(c, (s) => menuPicture(s, { menuId: c.req.param("id") }));
    return picture ? servePicture(c, picture) : c.json({ error: "That menu has no picture yet." }, 404);
  });
  /** The dishes a box of this menu can name, with what each would show now. Customer fields only, as a menu display gets them. */
  app.get("/menus/:id/dishes", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const co = await companyFacts(c);
    const dishes = await run(c, async (s) => {
      const menu = await getMenu(s, c.req.param("id"));
      // Every kind of price: the editor shows a box's own kind, and the menu's kind can be changed there without asking again.
      return menu
        ? dishesForBoxes(s, { channel: menu.channel, pricesIncludeTax: co.pricesIncludeTax, channels: ["dine_in", "takeaway", "delivery"] })
        : null;
    });
    if (!dishes) return c.json({ error: "That menu isn't here any more." }, 404);
    return c.json({ dishes, currency: co.currency });
  });
  /** Puts back the layout from before the last save that changed it (the two change places). */
  app.post("/menus/:id/layout-back", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const menu = await run(c, (s) => putBackLayout(s, c.req.param("id")));
    await log(c, "menus.changed", { id: menu.id, putBack: 1 });
    return c.json({ menu });
  });
  /** A picture menu's layout as a file to keep: the boxes and the names of their dishes. No picture, no prices. */
  app.get("/menus/:id/layout-file", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const file = await run(c, async (s) => {
      const menu = await getMenu(s, c.req.param("id"));
      if (!menu || menu.kind !== "picture") return null;
      const items = await s.selectFrom("menu_items").select(["id", "name"]).execute();
      return layoutFile(menu, new Map(items.map((i) => [i.id, i.name])));
    });
    if (!file) return c.json({ error: "That picture menu isn't here any more." }, 404);
    const name = file.name.replace(/[^A-Za-z0-9 _-]/g, "").trim() || "menu";
    c.header("Content-Disposition", `attachment; filename="${name} layout.json"`);
    c.header("Cache-Control", "no-store");
    return c.json(file);
  });
  /**
   * Reads a layout file for this business and answers the layout it would give, without saving: the editor shows it, and the person saves
   * or discards. Dishes are matched by id, then by name; a box whose dish is not here is left out and counted.
   */
  app.post("/menus/:id/layout-file", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ file?: unknown }>(c);
    const read = await run(c, async (s) => {
      const menu = await getMenu(s, c.req.param("id"));
      if (!menu || menu.kind !== "picture") return null;
      const items = await s.selectFrom("menu_items").select(["id", "name"]).where("archived_at", "is", null).execute();
      return readLayoutFile(input.file, items);
    });
    if (!read) return c.json({ error: "That picture menu isn't here any more." }, 404);
    return c.json(read);
  });
  /** What a screen at a site would show on this schedule at a moment (`at`, epoch ms; default now): to check a plan without waiting for it. */
  app.get("/menu-schedules/:id/preview", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const co = await companyFacts(c);
    const at = c.req.query("at") ? Number(c.req.query("at")) : Date.now();
    if (!Number.isFinite(at)) throw new InputError("That isn't a moment in time.", "at");
    const answer = await run(c, async (s) => {
      const site = c.req.query("site") || (await s.selectFrom("sites").select("id").orderBy("created_at").executeTakeFirst())?.id || "";
      return builtAnswer(s, { scheduleId: c.req.param("id"), siteId: site, at, ...co });
    });
    if (!answer) return c.json({ error: "That schedule isn't here any more." }, 404);
    return c.json(answer);
  });

  app.post("/menu-schedules", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ name?: unknown; entries?: unknown; outside?: unknown }>(c);
    const schedule = await run(c, (s) => saveSchedule(s, null, input));
    await log(c, "menus.schedule", { id: schedule.id, made: 1 });
    return c.json({ schedule }, 201);
  });
  app.put("/menu-schedules/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ name?: unknown; entries?: unknown; outside?: unknown }>(c);
    const schedule = await run(c, (s) => saveSchedule(s, c.req.param("id"), input));
    await log(c, "menus.schedule", { id: schedule.id });
    return c.json({ schedule });
  });
  app.delete("/menu-schedules/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    if (!(await run(c, (s) => removeSchedule(s, c.req.param("id"))))) return c.json({ error: "That schedule isn't here any more." }, 404);
    await log(c, "menus.schedule", { id: c.req.param("id"), removed: 1 });
    return c.json({ ok: true });
  });
  /**
   * The picture a schedule shows when nothing is scheduled: a PNG, JPG or WebP, or one page of a PDF (`?page=`, the first when not said).
   * Uploading one makes the picture the schedule's choice for that time.
   */
  app.put("/menu-schedules/:id/picture", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length === 0) throw new InputError("Choose a file first.", "file");
    const page = c.req.query("page") ? Number(c.req.query("page")) : 1;
    const { picture, pages } = await prepareMenuPicture(bytes, page);
    const schedule = await run(c, (s) => setSchedulePicture(s, c.req.param("id"), picture, { userId: c.get("member").userId }));
    await log(c, "menus.schedule", { id: schedule.id, picture: 1 });
    return c.json({ schedule, pages });
  });
  app.get("/menu-schedules/:id/picture", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const picture = await run(c, (s) => schedulePicture(s, { scheduleId: c.req.param("id") }));
    return picture ? servePicture(c, picture) : c.json({ error: "That schedule has no picture yet." }, 404);
  });

  app.put("/menu-logo", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length === 0) throw new InputError("Choose a file first.", "file");
    const id = await run(c, (s) => setLogo(s, bytes, c.get("member").userId));
    await log(c, "menus.logo", { set: 1 });
    return c.json({ logo: id });
  });
  app.delete("/menu-logo", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    await run(c, (s) => removeLogo(s));
    await log(c, "menus.logo", { removed: 1 });
    return c.json({ ok: true });
  });
  app.get("/menu-logo", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const picture = await run(c, (s) => logoPicture(s));
    return picture ? servePicture(c, picture) : c.json({ error: "There is no logo." }, 404);
  });
}

/** Sends one file of an added font. The files of a family never change under one name; the style sheet and licence are asked again. */
export function serveFontFile(c: Context, file: { type: string; body: string | Uint8Array }) {
  c.header("Content-Type", file.type);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Cache-Control", typeof file.body === "string" ? "no-cache" : "private, max-age=86400");
  return typeof file.body === "string" ? c.body(file.body) : c.body(file.body as Uint8Array<ArrayBuffer>);
}
