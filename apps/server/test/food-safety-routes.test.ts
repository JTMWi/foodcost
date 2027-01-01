import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Food safety, temperature checks, over the routes (John, 1 Jan 2027): a switch of its own on stock, who may do what, the daily round, issues. */
let i: Install;
let siteId = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  i = await install();
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the food safety routes", () => {
  it("belong to the food safety switch, which stands on stock and starts on", async () => {
    expect(appsOfPath("/food-safety/points")).toEqual(["foodsafety"]);
    expect((await i.call("/food-safety/points", i.owner)).status).toBe(200);
    expect((await i.call("/apps", i.owner, "PUT", { foodsafety: false })).status).toBe(200);
    const off = await i.call("/food-safety/points", i.owner);
    expect(off.status).toBe(403);
    expect((await json(off)).appOff).toBe("foodsafety");
    expect((await i.call("/apps", i.owner, "PUT", { foodsafety: true, stock: false })).status).toBe(200);
    expect((await i.call("/food-safety/points", i.owner)).status).toBe(403);
    expect((await i.call("/apps", i.owner, "PUT", { stock: true })).status).toBe(200);
    expect((await i.call("/food-safety/points", i.owner)).status).toBe(200);
  });

  it("lets only whoever sets up make places, and cooks record but not set up", async () => {
    const asCook = await i.call("/food-safety/points", i.cook, "POST", { siteId, name: "Fridge", kind: "fridge" });
    expect(asCook.status).toBe(403);
    expect((await i.call("/food-safety/points", i.viewer)).status).toBe(200);
    const made = await i.call("/food-safety/points", i.owner, "POST", { siteId, name: "Fridge", kind: "fridge", checksPerDay: 2 });
    expect(made.status).toBe(201);
    const { id } = await json(made);
    const dup = await i.call("/food-safety/points", i.owner, "POST", { siteId, name: "fridge", kind: "fridge" });
    expect(dup.status).toBe(400);
    expect((await i.call(`/food-safety/points/${id}`, i.cook, "PUT", { name: "X" })).status).toBe(403);
    const list = await json<{ name: string; maxC: number }[]>(await i.call(`/food-safety/points?site=${siteId}`, i.cook));
    expect(list.map((p) => [p.name, p.maxC])).toEqual([["Fridge", 7]]);
  });

  it("records a reading, answers a resend once, and opens an issue that wants words to close", async () => {
    const first = (await json<{ id: string }[]>(await i.call("/food-safety/points", i.cook)))[0];
    const pointId = first!.id;
    const ok = await i.call("/food-safety/readings", i.cook, "POST", { id: "reading-1", pointId, celsius: 4 });
    expect(ok.status).toBe(201);
    expect(await json(ok)).toMatchObject({ outOfRange: false, issueId: null });
    const again = await i.call("/food-safety/readings", i.cook, "POST", { id: "reading-1", pointId, celsius: 4 });
    expect(again.status).toBe(200);
    const bad = await json(await i.call("/food-safety/readings", i.cook, "POST", { pointId, celsius: 11, note: "door open" }));
    expect(bad.outOfRange).toBe(true);
    const open = await json<{ id: string; pointName: string }[]>(await i.call("/food-safety/issues?open=1", i.cook));
    expect(open).toHaveLength(1);
    expect(open[0]!.pointName).toBe("Fridge");
    expect((await i.call(`/food-safety/issues/${open[0]!.id}/close`, i.cook, "POST", { action: " " })).status).toBe(400);
    expect((await i.call(`/food-safety/issues/${open[0]!.id}/close`, i.viewer, "POST", { action: "Moved goods" })).status).toBe(403);
    expect((await i.call(`/food-safety/issues/${open[0]!.id}/close`, i.cook, "POST", { action: "Moved the goods." })).status).toBe(200);
    expect(await json(await i.call("/food-safety/issues?open=1", i.cook))).toEqual([]);
  });

  it("corrects a reading and keeps the first figure, and gives a CSV file", async () => {
    const readings = await json<{ id: string; celsius: number }[]>(await i.call(`/food-safety/readings?site=${siteId}`, i.cook));
    const mine = readings.find((r) => r.celsius === 4)!;
    const fixed = await json(await i.call(`/food-safety/readings/${mine.id}`, i.cook, "PUT", { celsius: 5 }));
    expect(fixed).toMatchObject({ celsius: 5, previousCelsius: 4 });
    const csv = await i.call("/food-safety/readings?format=csv", i.owner);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(await csv.text()).toContain("Temperature (°C)");
    expect((await i.call(`/food-safety/readings/${mine.id}`, i.viewer, "PUT", { celsius: 1 })).status).toBe(403);
  });

  it("says what is due at a site, and keeps the business's choices", async () => {
    expect((await i.call("/food-safety/due", i.cook)).status).toBe(400);
    const due = await json<{ point: { name: string }; due: boolean; doneToday: number }[]>(
      await i.call(`/food-safety/due?site=${siteId}`, i.cook),
    );
    // Two checks a day are asked of the fridge and two were recorded above.
    expect(due.map((d) => [d.point.name, d.doneToday, d.due])).toEqual([["Fridge", 2, false]]);
    expect(await json(await i.call("/food-safety/settings", i.cook))).toMatchObject({ mode: "simple", keepMonthsNow: 6 });
    expect((await i.call("/food-safety/settings", i.cook, "PUT", { mode: "full" })).status).toBe(403);
    expect(await json(await i.call("/food-safety/settings", i.owner, "PUT", { mode: "full" }))).toMatchObject({
      mode: "full",
      keepMonthsNow: 24,
    });
    expect((await i.call("/food-safety/settings", i.owner, "PUT", { mode: "loud" })).status).toBe(400);
  });
});
