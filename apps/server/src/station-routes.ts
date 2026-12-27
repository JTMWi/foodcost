import type { Hono } from "hono";
import {
  BAR_WASTE_REASONS,
  setUpBar,
  addDefaultStations,
  addStation,
  dishStations,
  getCourses,
  listStations,
  removeStation,
  renameStation,
  setCategoryCourse,
  setCategoryStation,
  setCourses,
  setDishAddons,
  setDishService,
  setDishStation,
} from "@foodcost/kitchen";
import { getNoticeMinutes, setNoticeMinutes, setWasteReasons, wasteReasons } from "@foodcost/stock";
import { UNIT_NAMES } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Kitchen stations, from the back office (ADR 0029, amendment "stations"): the stations of a site, and which station makes each dish
 * there. Whoever may change screens may change these; the answers carry names and categories, never a price.
 */
export function stationRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;
  app.get("/stations", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const siteId = c.req.query("siteId") || null;
    return c.json(
      await run(c, async (s) => ({
        stations: await listStations(s, siteId),
        dishes: siteId ? await dishStations(s, siteId) : [],
        courses: await getCourses(s),
        // For a dish's add-ons: the ingredients by name (never a price), and the minutes a server has to confirm a kitchen notice.
        ingredients: siteId
          ? await s.selectFrom("ingredients").select(["id", "name"]).where("archived_at", "is", null).orderBy("name").execute()
          : [],
        units: [...UNIT_NAMES],
        noticeMinutes: await getNoticeMinutes(s),
      })),
    );
  });
  app.post("/stations", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; name?: unknown }>(c);
    const id = await run(c, (s) => addStation(s, changeContext(c), { siteId: input.siteId, name: input.name }));
    return c.json({ id }, 201);
  });
  app.post("/stations/defaults", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; names?: unknown }>(c);
    const added = await run(c, (s) => addDefaultStations(s, changeContext(c), { siteId: input.siteId, names: input.names }));
    return c.json({ added }, 201);
  });
  // Sets up a bar at a site: the Bar station, drink menu groups with starting targets and, for someone who sets up stock, the reasons
  // for throwing a drink away. Adds what is missing and never changes what is there (ADR 0045).
  app.post("/stations/bar", async (c) => {
    if (!allowed(c, "device", "write") || !allowed(c, "menu", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown }>(c);
    const withReasons = allowed(c, "stock", "setup");
    const done = await run(c, async (s) => {
      const made = await setUpBar(s, changeContext(c), { siteId: input.siteId });
      let reasons = 0;
      if (withReasons) {
        const have = await wasteReasons(s);
        const add = BAR_WASTE_REASONS.filter((r) => !have.some((h) => h.toLowerCase() === r.toLowerCase()));
        if (add.length) {
          await setWasteReasons(s, [...have, ...add].slice(0, 20));
          reasons = add.length;
        }
      }
      return { ...made, wasteReasons: reasons };
    });
    return c.json(done, 201);
  });
  // The two fixed paths come before "/stations/:id", so neither is read as a station's id.
  // What is sent is changed and what is left out stays: the station (per site), the course and the minutes to plate (per dish).
  app.put("/stations/dish", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{
      siteId?: unknown;
      menuItemId?: unknown;
      stationId?: unknown;
      course?: unknown;
      plateMinutes?: unknown;
      addons?: unknown;
    }>(c);
    await run(c, async (s) => {
      if (input.stationId !== undefined)
        await setDishStation(s, changeContext(c), { siteId: input.siteId, menuItemId: input.menuItemId, stationId: input.stationId });
      if (input.course !== undefined || input.plateMinutes !== undefined)
        await setDishService(s, changeContext(c), { menuItemId: input.menuItemId, course: input.course, plateMinutes: input.plateMinutes });
      if (input.addons !== undefined) await setDishAddons(s, changeContext(c), { menuItemId: input.menuItemId, addons: input.addons });
    });
    return c.json({ ok: true });
  });
  app.put("/stations/category", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; category?: unknown; stationId?: unknown; course?: unknown }>(c);
    const changed = await run(c, async (s) => {
      let n = 0;
      if (input.stationId !== undefined)
        n += await setCategoryStation(s, changeContext(c), { siteId: input.siteId, category: input.category, stationId: input.stationId });
      if (input.course !== undefined) n += await setCategoryCourse(s, changeContext(c), { category: input.category, course: input.course });
      return n;
    });
    return c.json({ changed });
  });
  app.put("/stations/courses", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ courses?: unknown }>(c);
    return c.json({ courses: await run(c, (s) => setCourses(s, changeContext(c), input.courses)) });
  });
  // How long the person who booked an order has to confirm what the kitchen said, before the others who book orders get it.
  app.put("/stations/notice", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ minutes?: unknown }>(c);
    return c.json({ noticeMinutes: await run(c, (s) => setNoticeMinutes(s, input.minutes)) });
  });
  app.patch("/stations/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    if (!(await run(c, (s) => renameStation(s, changeContext(c), c.req.param("id"), { name: input.name }))))
      return c.json({ error: "That station is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/stations/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    if (!(await run(c, (s) => removeStation(s, changeContext(c), c.req.param("id")))))
      return c.json({ error: "That station is gone." }, 404);
    return c.json({ ok: true });
  });
}
