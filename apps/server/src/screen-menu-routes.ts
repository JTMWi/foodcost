import type { Hono } from "hono";
import { withCompany, type Db } from "@foodcost/db";
import { menuForDisplay } from "@foodcost/kitchen";
import type { SalesChannel } from "@foodcost/db";
import { addedFontFile, logoPicture, menuPicture, schedulePicture } from "@foodcost/media";
import { builtAnswer } from "./built-menu.ts";
import { serveFontFile } from "./menu-build-routes.ts";
import { servePicture } from "./slide-routes.ts";
import type { ScreenKit, Vars } from "./screen-routes.ts";

/**
 * The menu display's one route (ADR 0029). It lives apart from the other screen routes because it reads food costing, which
 * shift planning may not import. The answer is `menuForDisplay`: customer fields only. The screen sends the version it holds
 * and hears "unchanged" (304) while nothing a guest sees has moved.
 */
export function screenMenuRoutes(db: Db) {
  return (app: Hono<Vars>, kit: ScreenKit) => {
    app.get("/menu", kit.need("menu"), async (c) => {
      const d = c.get("screen");
      if (!(await kit.appOn(d, "kitchen"))) return c.json({ error: "Food costing is switched off, so there is no menu to show." }, 403);
      const o = d.config as {
        channel?: SalesChannel;
        categories?: string[];
        menuId?: string;
        scheduleId?: string;
        menuIds?: string[];
        turnSeconds?: number;
      };
      const co = await db.kysely
        .selectFrom("companies")
        .select(["prices_include_tax", "currency"])
        .where("id", "=", d.companyId)
        .executeTakeFirstOrThrow();
      const includeTax = co.prices_include_tax === 1;
      // Several menus in turn: the screen asks for each by its place (`?n=`), and the answer says how many there are and how long each stays.
      const inTurn = !o.scheduleId && Array.isArray(o.menuIds) && o.menuIds.length >= 2 ? o.menuIds : null;
      const n = inTurn ? Math.abs(Math.trunc(Number(c.req.query("n")) || 0)) % inTurn.length : 0;
      const turn = inTurn ? { count: inTurn.length, seconds: o.turnSeconds ?? 20 } : null;
      // A screen that names a built menu or a schedule shows that look; one that names neither keeps the plain list.
      if (o.menuId || o.scheduleId || inTurn) {
        const found = await withCompany(db, d.companyId, (s) =>
          builtAnswer(s, {
            menuId: inTurn ? inTurn[n] : o.menuId,
            scheduleId: o.scheduleId,
            siteId: d.siteId,
            at: Date.now(),
            pricesIncludeTax: includeTax,
            currency: co.currency,
          }),
        );
        c.header("Cache-Control", "no-cache");
        // A menu of the turn that was removed shows nothing for its time; the others go on.
        if (!found) return c.json({ kind: "outside", notice: null, picture: null, version: "none", ...(turn ? { turn } : {}) });
        const answer = turn ? { ...found, turn, version: `${found.version}-${turn.count}-${turn.seconds}` } : found;
        c.header("ETag", `"${answer.version}"`);
        if (c.req.header("if-none-match") === `"${answer.version}"`) return c.body(null, 304);
        return c.json(answer);
      }
      const menu = await withCompany(db, d.companyId, (s) =>
        menuForDisplay(s, {
          channel: o.channel ?? "dine_in",
          categories: o.categories ?? [],
          pricesIncludeTax: includeTax,
          siteId: d.siteId,
        }),
      );
      c.header("ETag", `"${menu.version}"`);
      c.header("Cache-Control", "no-cache");
      if (c.req.header("if-none-match") === `"${menu.version}"`) return c.body(null, 304);
      return c.json({ ...menu, currency: co.currency });
    });
    // A font the business added by name: its style sheet and files, kept by this server. The built-in fonts are plain files of the page.
    app.get("/fonts/:id/:file", kit.need("menu"), async (c) => {
      const file = await withCompany(db, c.get("screen").companyId, (s) =>
        addedFontFile(s, c.req.param("id") ?? "", c.req.param("file") ?? ""),
      );
      return file ? serveFontFile(c, file) : c.json({ error: "That font file isn't here." }, 404);
    });
    // The business's logo, for a screen that shows a built menu. The address carries the picture's id, so a changed logo is a new address.
    app.get("/menu-logo", kit.need("menu"), async (c) => {
      const picture = await withCompany(db, c.get("screen").companyId, (s) => logoPicture(s));
      return picture ? servePicture(c, picture) : c.json({ error: "There is no logo." }, 404);
    });
    // The artwork of a picture menu, or the picture a schedule shows when nothing is scheduled, by the id the menu answer gave: only a
    // picture that is one of those in this business is served.
    app.get("/menu-picture/:imageId", kit.need("menu"), async (c) => {
      const imageId = c.req.param("imageId") ?? "";
      const picture = await withCompany(
        db,
        c.get("screen").companyId,
        async (s) => (await menuPicture(s, { imageId })) ?? (await schedulePicture(s, { imageId })),
      );
      return picture ? servePicture(c, picture) : c.json({ error: "That picture isn't here." }, 404);
    });
  };
}
