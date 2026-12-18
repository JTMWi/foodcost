import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { fitDraft, keepDraft, listPlan, readingFrom } from "../src/index.ts";
import { BY, world } from "./setup.ts";

/* A kitchen of 6 m by 4 m with a door in the north wall and a window in the east wall, worked by hand. */
const READING = {
  outline: [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6, y: 4 },
    { x: 0, y: 4 },
  ],
  openings: [
    { kind: "door", wall: 0, along: 3, width: 0.9 },
    { kind: "window", wall: 1, along: 2, width: 1.2 },
  ],
  confidence: "medium",
  notes: "The far corner is hidden behind a rack.",
};

/* Same 6 m by 4 m room (133.33 plan units a metre, corner 0,0 at 100,233.33) with a fridge and a round table, worked by hand. */
const THINGS = {
  ...READING,
  pieces: [
    { kind: "fridge", x: 1, y: 1, width: 0.8, depth: 0.8, rotation: 0 },
    { kind: "oven", x: 2, y: 1, width: 0.9, depth: 0.8, rotation: 450 },
    { kind: "door", x: 3, y: 3, width: 1, depth: 0.1, rotation: 0 },
    { kind: "sofa", x: 3, y: 3, width: 1.6, depth: 0.8, rotation: 0 },
  ],
  tables: [
    { shape: "round", x: 4, y: 2, width: 1.2, depth: 1.2, seats: 4 },
    { shape: "rect", x: 2, y: 3, width: 1.6, depth: 0.8, seats: 0 },
  ],
};

describe("furniture, equipment and tables in a reading", () => {
  it("keeps only what belongs in the room, never a door or window as a piece, and no tables in a kitchen", () => {
    const kitchen = readingFrom(THINGS, "kitchen");
    expect(kitchen.pieces.map((p) => p.kind)).toEqual(["fridge", "oven"]);
    expect(kitchen.pieces[1]!.rotation).toBe(90);
    expect(kitchen.tables).toEqual([]);
    const dining = readingFrom(THINGS, "dining");
    expect(dining.pieces.map((p) => p.kind)).toEqual(["sofa"]);
    expect(dining.tables.map((t) => t.seats)).toEqual([4, 1]);
    expect(readingFrom(READING).pieces).toEqual([]);
    expect(() => readingFrom(THINGS, "garden")).toThrow(InputError);
  });

  it("maps them like corners: the middle and the size by the same scale", () => {
    const d = fitDraft(readingFrom(THINGS));
    expect(d.pieces[0]).toEqual({ kind: "fridge", x: 180, y: 313, w: 107, h: 107, rotation: 0 });
    expect(d.tables[0]).toEqual({ shape: "round", seats: 4, x: 553, y: 420, w: 160, h: 160 });
  });
});

describe("a reading of photos", () => {
  it("is fitted to the plan in proportion and centred, openings on their walls", () => {
    // 800 plan units for the longer side: 133.33 per metre; the 4 m side leaves 133.33 above and below the 100 margin.
    const d = fitDraft(readingFrom(READING));
    expect(d.walls).toEqual([
      {
        points: [
          [100, 233],
          [900, 233],
          [900, 767],
          [100, 767],
          [100, 233],
        ],
        thickness: 12,
      },
    ]);
    expect(d.items).toEqual([
      { kind: "door", x: 440, y: 223, w: 120, h: 20, rotation: 0 },
      { kind: "window", x: 820, y: 490, w: 160, h: 20, rotation: 90 },
    ]);
    expect(d.lengths).toEqual([6, 4, 6, 4]);
    expect(d.scaled).toBe(false);
  });

  it("takes one measured wall as the scale for all of it", () => {
    const d = fitDraft(readingFrom(READING), { wall: 0, metres: 4.5 });
    expect(d.lengths).toEqual([4.5, 3, 4.5, 3]);
    expect(d.metresAcross).toBe(5.6);
    expect(d.scaled).toBe(true);
    // The drawing is the same shape at any scale: the longer side still fills the plan.
    expect(d.walls[0]!.points[1]).toEqual([900, 233]);
  });

  it("refuses a measure that is not a wall or not a length", () => {
    const r = readingFrom(READING);
    expect(() => fitDraft(r, { wall: 9, metres: 3 })).toThrow(InputError);
    expect(() => fitDraft(r, { wall: 0, metres: 0 })).toThrow(InputError);
    expect(() => fitDraft(r, { wall: 0, metres: "4" })).toThrow(InputError);
  });

  it("leaves out an opening that is not on a wall, and keeps the room", () => {
    const r = readingFrom({
      ...READING,
      openings: [
        { kind: "door", wall: 7, along: 1, width: 1 },
        { kind: "gate", wall: 0, along: 1, width: 1 },
        { kind: "door", wall: 0, along: 1, width: 0.1 },
        { kind: "window", wall: 2, along: 100, width: 9 },
      ],
    });
    // The last one is kept but squeezed onto its wall: 4 m wide at most, and inside the wall.
    expect(r.openings).toEqual([{ kind: "window", wall: 2, along: 4, width: 4 }]);
  });

  it("reads JSON with words round it, drops a repeated corner and a closing corner", () => {
    const text = `Here is the room: ${JSON.stringify({
      outline: [...READING.outline.slice(0, 2), READING.outline[1], ...READING.outline.slice(2), READING.outline[0]],
      openings: [],
    })} Hope that helps.`;
    const r = readingFrom(text);
    expect(r.outline).toHaveLength(4);
    expect(r.confidence).toBe("low");
  });

  it("draws an L-shaped room with an angled wall, and a door on the angled wall", () => {
    // 6 x 5 m with a 3 x 2 m corner cut away, and the cut made with a slanted wall from (6,3) to (3,5).
    const r = readingFrom({
      outline: [
        { x: 0, y: 0 },
        { x: 6, y: 0 },
        { x: 6, y: 3 },
        { x: 3, y: 5 },
        { x: 0, y: 5 },
      ],
      openings: [{ kind: "door", wall: 2, along: 1.8, width: 0.9 }],
    });
    expect(r.notes).toBe("");
    const d = fitDraft(r);
    expect(d.lengths).toEqual([6, 3, 3.6, 3, 5]);
    // The slanted wall runs down and to the left: atan2(2, -3) is 146.3 degrees, and a door turns the same either way round, so 146.
    expect(d.items[0]!.rotation).toBe(146);
    expect(d.walls[0]!.points).toHaveLength(6);
  });

  it("says so when walls cross each other, and still draws it", () => {
    const r = readingFrom({
      outline: [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
        { x: 0, y: 4 },
        { x: 4, y: 4 },
      ],
    });
    expect(r.notes).toContain("cross");
    expect(fitDraft(r).walls[0]!.points).toHaveLength(5);
  });

  it("refuses what cannot be a room", () => {
    for (const bad of [
      "not json",
      {},
      { outline: [] },
      {
        outline: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ])
      expect(() => readingFrom(bad)).toThrow(InputError);
    // Three corners on one line enclose nothing.
    expect(() =>
      readingFrom({
        outline: [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 4, y: 0 },
        ],
      }),
    ).toThrow(InputError);
    // A corner a kilometre away is a misreading.
    expect(() =>
      readingFrom({
        outline: [
          { x: 0, y: 0 },
          { x: 1000, y: 0 },
          { x: 0, y: 3 },
        ],
      }),
    ).toThrow(InputError);
  });
});

for (const target of TARGETS) {
  describe(`keeping a draft on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());

    it("writes the walls, the door and the window to the kitchen only", async () => {
      const done = await a((s) => keepDraft(s, BY, { siteId: "a-site", room: "kitchen", reading: READING }));
      expect(done).toEqual({ walls: 1, doors: 1, windows: 1, pieces: 0, tables: 0 });
      const kitchen = await a((s) => listPlan(s, "a-site", "kitchen"));
      expect(kitchen.walls.map((w) => w.points.length)).toEqual([5]);
      expect(kitchen.items.map((i) => i.kind)).toEqual(["door", "window"]);
      const dining = await a((s) => listPlan(s, "a-site", "dining"));
      expect(dining.walls).toHaveLength(0);
      expect(dining.items).toHaveLength(0);
      expect((await b((s) => listPlan(s, null, "kitchen"))).walls).toHaveLength(0);
    });

    it("adds the furniture and tables only when asked, names tables after the ones that are there, and takes nothing away", async () => {
      const { addTable } = await import("../src/index.ts");
      await a((s) => addTable(s, BY, { siteId: "a-site", name: "T1", seats: 2 }));
      const before = await a((s) => listPlan(s, "a-site", "dining"));
      const none = await a((s) => keepDraft(s, BY, { siteId: "a-site", room: "dining", reading: THINGS }));
      expect(none).toMatchObject({ pieces: 0, tables: 0 });
      const done = await a((s) => keepDraft(s, BY, { siteId: "a-site", room: "dining", reading: THINGS, replace: true, things: true }));
      expect(done).toMatchObject({ pieces: 1, tables: 2 });
      const plan = await a((s) => listPlan(s, "a-site", "dining"));
      expect(plan.tables.map((t) => t.name).sort()).toEqual(["T1", "T2", "T3"]);
      expect(plan.items.filter((i) => i.kind === "sofa")).toHaveLength(1);
      expect(before.tables.map((t) => t.name)).toEqual(["T1"]);
      await expect(
        a((s) => keepDraft(s, BY, { siteId: "a-site", room: "dining", reading: THINGS, replace: true, things: "yes" })),
      ).rejects.toBeInstanceOf(InputError);
    });

    it("does not pile a second draft on the first unless asked to replace", async () => {
      await expect(a((s) => keepDraft(s, BY, { siteId: "a-site", room: "kitchen", reading: READING }))).rejects.toBeInstanceOf(InputError);
      expect((await a((s) => listPlan(s, "a-site", "kitchen"))).walls).toHaveLength(1);
      await a((s) =>
        keepDraft(s, BY, { siteId: "a-site", room: "kitchen", reading: READING, anchor: { wall: 0, metres: 4.5 }, replace: true }),
      );
      const kitchen = await a((s) => listPlan(s, "a-site", "kitchen"));
      expect(kitchen.walls).toHaveLength(1);
      expect(kitchen.items.map((i) => i.kind)).toEqual(["door", "window"]);
    });

    it("refuses an unknown site, an unknown room and a replace that is not yes or no", async () => {
      for (const input of [
        { siteId: "nowhere", room: "kitchen" },
        { siteId: "a-site", room: "garden" },
        { siteId: "a-site", room: "kitchen", replace: "yes" },
        { room: "kitchen" },
      ])
        await expect(a((s) => keepDraft(s, BY, { reading: READING, ...input }))).rejects.toBeInstanceOf(InputError);
    });
  });
}
