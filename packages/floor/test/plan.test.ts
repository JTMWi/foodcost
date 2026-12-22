import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addItem,
  placeMark,
  removeMark,
  updateMark,
  addTable,
  addWall,
  addZone,
  listPlan,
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
} from "../src/index.ts";
import { BY, world } from "./setup.ts";

/* The floor plan, worked by hand: a terrace of two tables and a main room of one, in business a; business b must never see them. */
for (const target of TARGETS) {
  describe(`floor plan on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    const ids: Record<string, string> = {};
    const refused = async (p: Promise<unknown>) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(InputError);
      return err as InputError;
    };

    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());

    it("keeps a colour for a table and a piece of furniture as #rrggbb, and refuses anything else", async () => {
      const t = await a((s) => addTable(s, BY, { siteId: "a-site", name: "Colour", seats: 2, color: "#FF8800" }));
      const item = await a((s) => addItem(s, BY, { siteId: "a-site", kind: "plant", color: "#0a0" }));
      let plan = await a((s) => listPlan(s, "a-site"));
      expect(plan.tables.find((x) => x.id === t)!.color).toBe("#ff8800");
      expect(plan.items.find((x) => x.id === item)!.color).toBe("#00aa00");
      expect((await refused(a((s) => updateTable(s, BY, t, { color: "red" })))).field).toBe("color");
      expect((await refused(a((s) => updateItem(s, BY, item, { color: "url(x)" })))).field).toBe("color");
      await a((s) => updateTable(s, BY, t, { color: null }));
      plan = await a((s) => listPlan(s, "a-site"));
      expect(plan.tables.find((x) => x.id === t)!.color).toBeNull();
      await a((s) => removeTable(s, BY, t));
      await a((s) => removeItem(s, BY, item));
    });

    it("keeps where each chair stands, one per seat, and spreads them again when the seats change", async () => {
      const t = await a((s) =>
        addTable(s, BY, {
          siteId: "a-site",
          name: "Chairs",
          seats: 2,
          chairs: [
            [0.12345, -0.2],
            [0.5, 1.2],
          ],
        }),
      );
      let plan = await a((s) => listPlan(s, "a-site"));
      expect(plan.tables.find((x) => x.id === t)!.chairs).toEqual([
        [0.123, -0.2],
        [0.5, 1.2],
      ]);
      expect((await refused(a((s) => updateTable(s, BY, t, { chairs: [[0, 0]] })))).field).toBe("chairs");
      expect(
        (
          await refused(
            a((s) =>
              updateTable(s, BY, t, {
                chairs: [
                  [0, 0],
                  [5, 0],
                ],
              }),
            ),
          )
        ).field,
      ).toBe("chairs");
      await a((s) => updateTable(s, BY, t, { seats: 3 }));
      plan = await a((s) => listPlan(s, "a-site"));
      expect(plan.tables.find((x) => x.id === t)!.chairs).toBeNull();
      await a((s) => removeTable(s, BY, t));
    });

    it("adds zones and tables, and puts a table without a place on a free spot", async () => {
      ids.terrace = await a((s) => addZone(s, BY, { siteId: "a-site", name: "  Terrace " }));
      ids.room = await a((s) => addZone(s, BY, { siteId: "a-site", name: "Main room" }));
      ids.t1 = await a((s) => addTable(s, BY, { siteId: "a-site", zoneId: ids.terrace, name: "T1", seats: 2, shape: "round" }));
      ids.t2 = await a((s) => addTable(s, BY, { siteId: "a-site", zoneId: ids.terrace, name: "T2", seats: 4 }));
      ids.t3 = await a((s) => addTable(s, BY, { siteId: "a-site", zoneId: ids.room, name: "12", seats: 6, shape: "rect", minParty: 4 }));
      const plan = await a((s) => listPlan(s, "a-site"));
      expect(plan.zones.map((z) => [z.name, z.tables])).toEqual([
        ["Terrace", 2],
        ["Main room", 1],
      ]);
      expect(plan.seats).toBe(12);
      const [t1, t2, t3] = plan.tables;
      // The grid is five to a row, 190 apart from 20; a rectangle is wider than a square or a circle.
      expect([t1!.x, t1!.y, t1!.w, t1!.h]).toEqual([20, 20, 130, 130]);
      expect([t2!.x, t2!.y]).toEqual([210, 20]);
      expect([t3!.x, t3!.y, t3!.w, t3!.h, t3!.shape, t3!.minParty]).toEqual([400, 20, 190, 110, "rect", 4]);
      expect(t1!.combinable).toBe(true);
    });

    it("refuses what does not make sense, naming the field", async () => {
      expect((await refused(a((s) => addTable(s, BY, { siteId: "a-site", name: "t1", seats: 2 })))).field).toBe("name");
      expect((await refused(a((s) => addTable(s, BY, { siteId: "a-site", name: "X", seats: 0 })))).field).toBe("seats");
      expect((await refused(a((s) => addTable(s, BY, { siteId: "a-site", name: "X", seats: 4, minParty: 5 })))).field).toBe("minParty");
      expect((await refused(a((s) => addTable(s, BY, { siteId: "a-site", name: "X", seats: 4, shape: "star" })))).field).toBe("shape");
      expect((await refused(a((s) => addTable(s, BY, { siteId: "a-site", name: "X", seats: 4, x: 950, w: 90 })))).field).toBe("x");
      expect((await refused(a((s) => addTable(s, BY, { siteId: "a-site", name: "X", seats: 4, zoneId: "nope" })))).field).toBe("zoneId");
      expect((await refused(a((s) => addZone(s, BY, { siteId: "a-site", name: "terrace" })))).field).toBe("name");
      expect((await refused(a((s) => addZone(s, BY, { siteId: "nowhere", name: "Bar" })))).field).toBe("siteId");
    });

    it("moves, resizes and changes a table, leaving the rest as it was", async () => {
      await a((s) => updateTable(s, BY, ids.t2!, { x: 500, y: 400 }));
      await a((s) => updateTable(s, BY, ids.t2!, { seats: 5, combinable: false, zoneId: null }));
      const t2 = (await a((s) => listPlan(s, "a-site"))).tables.find((t) => t.id === ids.t2)!;
      expect(t2).toMatchObject({ name: "T2", seats: 5, x: 500, y: 400, w: 130, h: 130, combinable: false, zoneId: null });
      // Less seats than the smallest party is refused, and nothing changes.
      expect((await refused(a((s) => updateTable(s, BY, ids.t3!, { seats: 3 })))).field).toBe("minParty");
      expect((await a((s) => listPlan(s, "a-site"))).tables.find((t) => t.id === ids.t3)!.seats).toBe(6);
      expect(await a((s) => updateTable(s, BY, "nope", { seats: 3 }))).toBe(false);
    });

    it("renames a zone, and takes one away while its tables stay", async () => {
      expect(await a((s) => updateZone(s, BY, ids.room!, { name: "Dining room" }))).toBe(true);
      expect(await a((s) => removeZone(s, BY, ids.room!))).toBe(true);
      const plan = await a((s) => listPlan(s, "a-site"));
      expect(plan.zones.map((z) => z.name)).toEqual(["Terrace"]);
      expect(plan.tables.find((t) => t.id === ids.t3)!.zoneId).toBeNull();
      expect(await a((s) => removeZone(s, BY, ids.room!))).toBe(false);
    });

    it("takes a table off the plan", async () => {
      expect(await a((s) => removeTable(s, BY, ids.t3!))).toBe(true);
      expect((await a((s) => listPlan(s))).seats).toBe(7);
      expect(await a((s) => removeTable(s, BY, ids.t3!))).toBe(false);
    });

    it("reshapes a table by its corners and takes the corners along when it moves or is resized", async () => {
      const corners = [
        [210, 20],
        [340, 20],
        [300, 150],
        [210, 150],
      ];
      expect(await a((s) => updateTable(s, BY, ids.t2!, { points: corners }))).toBe(true);
      let t = (await a((s) => listPlan(s, "a-site"))).tables.find((x) => x.id === ids.t2)!;
      expect(t.points).toEqual(corners);
      expect([t.x, t.y, t.w, t.h]).toEqual([210, 20, 130, 130]);
      // Moved 200 to the right: every corner moves 200.
      await a((s) => updateTable(s, BY, ids.t2!, { x: 410 }));
      t = (await a((s) => listPlan(s, "a-site"))).tables.find((x) => x.id === ids.t2)!;
      expect(t.points).toEqual([
        [410, 20],
        [540, 20],
        [500, 150],
        [410, 150],
      ]);
      // Twice as wide: the corners keep their share of the width.
      await a((s) => updateTable(s, BY, ids.t2!, { w: 260 }));
      t = (await a((s) => listPlan(s, "a-site"))).tables.find((x) => x.id === ids.t2)!;
      expect(t.points!.map((p) => p[0])).toEqual([410, 670, 590, 410]);
      expect(t.w).toBe(260);
    });

    it("refuses corners that do not fit, and drops them when the table becomes round", async () => {
      const bad = async (points: unknown) =>
        expect((await refused(a((s) => updateTable(s, BY, ids.t2!, { points })))).field).toBe("points");
      await bad([
        [0, 0],
        [100, 100],
      ]);
      await bad([
        [0, 0],
        [100, 0],
        [100, 1200],
      ]);
      await bad([
        [0, 0],
        [100.5, 0],
        [100, 100],
      ]);
      await bad("not a list");
      await bad([
        [0, 0],
        [5, 0],
        [5, 5],
      ]);
      expect(
        (
          await refused(
            a((s) =>
              updateTable(s, BY, ids.t1!, {
                points: [
                  [0, 0],
                  [100, 0],
                  [100, 100],
                ],
              }),
            ),
          )
        ).field,
      ).toBe("points");
      await a((s) => updateTable(s, BY, ids.t2!, { shape: "round" }));
      expect((await a((s) => listPlan(s, "a-site"))).tables.find((x) => x.id === ids.t2)!.points).toBeNull();
      await a((s) => updateTable(s, BY, ids.t2!, { shape: "square", points: null }));
    });

    it("draws walls and divisions, and changes and removes them", async () => {
      ids.wall = await a((s) =>
        addWall(s, BY, {
          siteId: "a-site",
          points: [
            [100, 500],
            [500, 500],
            [500, 900],
          ],
        }),
      );
      let walls = (await a((s) => listPlan(s, "a-site"))).walls;
      expect(walls.map((w) => [w.points.length, w.thickness])).toEqual([[3, 12]]);
      expect(
        await a((s) =>
          updateWall(s, BY, ids.wall!, {
            thickness: 30,
            points: [
              [100, 500],
              [500, 500],
            ],
          }),
        ),
      ).toBe(true);
      walls = (await a((s) => listPlan(s, "a-site"))).walls;
      expect(walls.map((w) => [w.points.length, w.thickness])).toEqual([[2, 30]]);
      expect((await refused(a((s) => addWall(s, BY, { siteId: "a-site", points: [[1, 1]] })))).field).toBe("points");
      expect(
        (
          await refused(
            a((s) =>
              addWall(s, BY, {
                siteId: "a-site",
                points: [
                  [1, 1],
                  [5, 5],
                ],
                thickness: 1,
              }),
            ),
          )
        ).field,
      ).toBe("thickness");
      expect((await b((s) => listPlan(s))).walls).toEqual([]);
      expect(await b((s) => removeWall(s, BY, ids.wall!))).toBe(false);
      expect(await a((s) => removeWall(s, BY, ids.wall!))).toBe(true);
      expect(await a((s) => removeWall(s, BY, ids.wall!))).toBe(false);
      expect((await a((s) => listPlan(s, "a-site"))).walls).toEqual([]);
    });

    it("gives a zone an outline, and puts exactly the picked tables in it", async () => {
      const outline = [
        [0, 0],
        [500, 0],
        [500, 500],
        [0, 500],
      ];
      expect(await a((s) => updateZone(s, BY, ids.terrace!, { area: outline }))).toBe(true);
      expect((await a((s) => listPlan(s, "a-site"))).zones[0]!.area).toEqual(outline);
      // The name stays when only the outline is sent.
      expect((await a((s) => listPlan(s, "a-site"))).zones[0]!.name).toBe("Terrace");
      expect(
        (
          await refused(
            a((s) =>
              updateZone(s, BY, ids.terrace!, {
                area: [
                  [0, 0],
                  [5, 5],
                ],
              }),
            ),
          )
        ).field,
      ).toBe("area");
      ids.t4 = await a((s) => addTable(s, BY, { siteId: "a-site", name: "T4", seats: 2 }));
      expect(await a((s) => setZoneTables(s, BY, ids.terrace!, { tableIds: [ids.t1!, ids.t4!] }))).toBe(true);
      let plan = await a((s) => listPlan(s, "a-site"));
      const zoneOf = (n: string) => plan.tables.find((t) => t.name === n)!.zoneId;
      expect([zoneOf("T1"), zoneOf("T2"), zoneOf("T4")]).toEqual([ids.terrace, null, ids.terrace]);
      expect((await refused(a((s) => setZoneTables(s, BY, ids.terrace!, { tableIds: ["nope"] })))).field).toBe("tableIds");
      expect(await b((s) => setZoneTables(s, BY, ids.terrace!, { tableIds: [] }))).toBe(false);
      expect(await a((s) => updateZone(s, BY, ids.terrace!, { area: null }))).toBe(true);
      plan = await a((s) => listPlan(s, "a-site"));
      expect(plan.zones[0]!.area).toBeNull();
    });

    it("places furniture from a fixed list, turns and resizes it, and refuses the rest", async () => {
      ids.bench = await a((s) => addItem(s, BY, { siteId: "a-site", kind: "bench" }));
      let items = (await a((s) => listPlan(s, "a-site"))).items;
      expect(items.map((i) => [i.kind, i.w, i.h, i.rotation])).toEqual([["bench", 160, 50, 0]]);
      expect(await a((s) => updateItem(s, BY, ids.bench!, { rotation: 90, w: 320, h: 100, x: 100, y: 100 }))).toBe(true);
      items = (await a((s) => listPlan(s, "a-site"))).items;
      expect([items[0]!.rotation, items[0]!.w, items[0]!.h, items[0]!.x]).toEqual([90, 320, 100, 100]);
      expect((await refused(a((s) => addItem(s, BY, { siteId: "a-site", kind: "piano" })))).field).toBe("kind");
      expect((await refused(a((s) => updateItem(s, BY, ids.bench!, { rotation: 400 })))).field).toBe("rotation");
      expect((await refused(a((s) => updateItem(s, BY, ids.bench!, { x: 900 })))).field).toBe("x");
      expect((await b((s) => listPlan(s))).items).toEqual([]);
      expect(await b((s) => removeItem(s, BY, ids.bench!))).toBe(false);
      expect(await a((s) => removeItem(s, BY, ids.bench!))).toBe(true);
      expect(await a((s) => removeItem(s, BY, ids.bench!))).toBe(false);
      // A new piece always lands inside the room, however tall (stairs) or wide (a bar) it is and however many are already there.
      const added: string[] = [];
      for (const kind of ["stairs", "bar", "stairs", "bar", "stairs", "bar", "stairs", "bar", "stairs", "bar"]) {
        added.push(await a((s) => addItem(s, BY, { siteId: "a-site", kind })));
      }
      items = (await a((s) => listPlan(s, "a-site"))).items;
      expect(items).toHaveLength(10);
      for (const i of items) {
        expect(i.x + i.w).toBeLessThanOrEqual(1000);
        expect(i.y + i.h).toBeLessThanOrEqual(1000);
      }
      for (const id of added) await a((s) => removeItem(s, BY, id));
    });

    it("keeps the kitchen plan apart from the dining room, and places stations and storage places on it", async () => {
      // Furniture and walls belong to one room: the dining room's list does not show a fridge, and a bench is no kitchen furniture.
      ids.fridge = await a((s) => addItem(s, BY, { siteId: "a-site", room: "kitchen", kind: "fridge" }));
      await a((s) =>
        addWall(s, BY, {
          siteId: "a-site",
          room: "kitchen",
          points: [
            [0, 500],
            [900, 500],
          ],
        }),
      );
      expect((await refused(a((s) => addItem(s, BY, { siteId: "a-site", room: "kitchen", kind: "bench" })))).field).toBe("kind");
      expect((await refused(a((s) => addItem(s, BY, { siteId: "a-site", kind: "fridge" })))).field).toBe("kind");
      expect((await refused(a((s) => listPlan(s, "a-site", "attic")))).field).toBe("room");
      expect((await a((s) => listPlan(s, "a-site"))).items).toEqual([]);
      expect((await a((s) => listPlan(s, "a-site"))).walls).toEqual([]);
      const kitchen = await a((s) => listPlan(s, "a-site", "kitchen"));
      expect(kitchen.items.map((i) => i.kind)).toEqual(["fridge"]);
      expect(kitchen.walls).toHaveLength(1);
      expect(kitchen.tables).toEqual([]);

      await a((s) =>
        s.insertInto("stations", { id: "st-grill", site_id: "a-site", name: "Grill", sort_order: 1, archived_at: null }).execute(),
      );
      await a((s) =>
        s.insertInto("stations", { id: "st-cold", site_id: "a-site", name: "Cold", sort_order: 2, archived_at: null }).execute(),
      );
      await a((s) =>
        s
          .insertInto("stock_locations", {
            id: "loc-walk",
            site_id: "a-site",
            name: "Walk-in",
            name_key: "walk-in",
            position: 1,
            archived_at: null,
            created_at: 0,
          })
          .execute(),
      );
      expect((await a((s) => listPlan(s, "a-site", "kitchen"))).unplaced.map((u) => [u.kind, u.name])).toEqual([
        ["station", "Grill"],
        ["station", "Cold"],
        ["storage", "Walk-in"],
      ]);
      ids.mGrill = await a((s) => placeMark(s, BY, { siteId: "a-site", stationId: "st-grill" }));
      ids.mWalk = await a((s) => placeMark(s, BY, { siteId: "a-site", locationId: "loc-walk", x: 700, y: 100 }));
      let k = await a((s) => listPlan(s, "a-site", "kitchen"));
      expect(k.marks.map((m) => [m.kind, m.name, m.x, m.y, m.w, m.h])).toEqual([
        ["station", "Grill", 40, 40, 160, 90],
        ["storage", "Walk-in", 700, 100, 110, 80],
      ]);
      expect(k.unplaced.map((u) => u.name)).toEqual(["Cold"]);
      // One mark per station, one thing per mark, only what is at the site, and only inside the room.
      expect((await refused(a((s) => placeMark(s, BY, { siteId: "a-site", stationId: "st-grill" })))).field).toBe("stationId");
      expect((await refused(a((s) => placeMark(s, BY, { siteId: "a-site", stationId: "st-cold", locationId: "loc-walk" })))).field).toBe(
        "stationId",
      );
      expect((await refused(a((s) => placeMark(s, BY, { siteId: "a-site" })))).field).toBe("stationId");
      expect((await refused(a((s) => placeMark(s, BY, { siteId: "a-site", stationId: "nope" })))).field).toBe("stationId");
      expect((await refused(a((s) => placeMark(s, BY, { siteId: "a-site", stationId: "st-cold", x: 950 })))).field).toBe("x");
      expect(await a((s) => updateMark(s, BY, ids.mGrill!, { x: 300, rotation: 90 }))).toBe(true);
      expect((await refused(a((s) => updateMark(s, BY, ids.mGrill!, { rotation: 360 })))).field).toBe("rotation");
      k = await a((s) => listPlan(s, "a-site", "kitchen"));
      expect([k.marks[0]!.x, k.marks[0]!.rotation]).toEqual([300, 90]);
      // Another business sees none of it and cannot change it.
      expect((await b((s) => listPlan(s, undefined, "kitchen"))).marks).toEqual([]);
      expect(await b((s) => updateMark(s, BY, ids.mGrill!, { x: 10 }))).toBe(false);
      expect(await b((s) => removeMark(s, BY, ids.mGrill!))).toBe(false);
      // An archived station drops off the plan; taking a mark off puts the station back in the list to place.
      await a((s) => s.updateTable("stations").set({ archived_at: 1 }).where("id", "=", "st-grill").execute());
      expect((await a((s) => listPlan(s, "a-site", "kitchen"))).marks.map((m) => m.name)).toEqual(["Walk-in"]);
      expect(await a((s) => removeMark(s, BY, ids.mWalk!))).toBe(true);
      expect(await a((s) => removeMark(s, BY, ids.mWalk!))).toBe(false);
      expect((await a((s) => listPlan(s, "a-site", "kitchen"))).unplaced.map((u) => u.name)).toEqual(["Cold", "Walk-in"]);
    });

    it("takes a bar: a long table whose stools stand in a row below it, and counts them as seats", async () => {
      const stools = Array.from({ length: 6 }, (_, i): [number, number] => [(i + 0.5) / 6, 1.3]);
      const id = await a((s) =>
        addTable(s, BY, { siteId: "a-site", name: "Bar", seats: 6, shape: "rect", x: 350, y: 800, w: 300, h: 70, chairs: stools }),
      );
      const bar = (await a((s) => listPlan(s, "a-site"))).tables.find((x) => x.id === id)!;
      expect([bar.seats, bar.chairs?.length]).toEqual([6, 6]);
      expect((await refused(a((s) => updateTable(s, BY, id, { seats: 5, chairs: stools })))).field).toBe("chairs");
      expect(await a((s) => removeTable(s, BY, id))).toBe(true);
    });

    it("keeps how many metres a plan is across, per site, for showing sizes only", async () => {
      expect(await a((s) => getPlanWidth(s, "a-site"))).toBe(12);
      expect(await a((s) => setPlanWidth(s, { siteId: "a-site", widthM: "9.3" }))).toBe(9.5);
      expect(await a((s) => getPlanWidth(s, "a-site"))).toBe(9.5);
      for (const bad of [1, 101, "x", "", true, null])
        expect((await refused(a((s) => setPlanWidth(s, { siteId: "a-site", widthM: bad })))).field).toBe("widthM");
      expect((await refused(a((s) => setPlanWidth(s, { siteId: "nowhere", widthM: 10 })))).field).toBe("siteId");
      expect(await b((s) => getPlanWidth(s, "a-site"))).toBe(12);
    });

    it("keeps one business's floor from another", async () => {
      expect((await b((s) => listPlan(s))).tables).toEqual([]);
      expect(await b((s) => updateTable(s, BY, ids.t1!, { seats: 9 }))).toBe(false);
      expect((await refused(b((s) => addTable(s, BY, { siteId: "a-site", name: "Z", seats: 2 })))).field).toBe("siteId");
    });
  });
}
