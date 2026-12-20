import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* The loyalty program's rules over the routes (ADR 0039, phase 1): a switch of its own that stands on nothing, and rights of their own. */
let i: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  i = await install();
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the loyalty routes", () => {
  it("belong to the loyalty switch, which stands on nothing", () => {
    for (const p of ["/loyalty/program", "/loyalty", "/loyalty/anything"]) expect(appsOfPath(p), p).toEqual(["loyalty"]);
  });

  it("are closed while the part is off, for everyone", async () => {
    for (const who of [i.owner, i.manager]) {
      const off = await i.call("/loyalty/program", who);
      expect(off.status).toBe(403);
      expect(((await json(off)) as { appOff?: string }).appOff).toBe("loyalty");
    }
  });

  it("show the starting rules, keep what an owner saves, and refuse what is not right", async () => {
    expect((await i.call("/apps", i.owner, "PUT", { loyalty: true })).status).toBe(200);
    const start = await json(await i.call("/loyalty/program", i.owner));
    expect(start).toMatchObject({ mode: "points", centsPerUnit: 100, rewards: [], accountIdleMonths: 24, pointsExpireMonths: 12 });
    const saved = await i.call("/loyalty/program", i.owner, "PUT", {
      mode: "points",
      centsPerUnit: 200,
      rewards: [{ name: "Free coffee", kind: "item", cost: 10, menuItemId: "m1" }],
    });
    expect(saved.status).toBe(200);
    const kept = await json(await i.call("/loyalty/program", i.manager));
    expect(kept.centsPerUnit).toBe(200);
    expect(kept.rewards[0]).toMatchObject({ name: "Free coffee", cost: 10 });
    expect(typeof kept.rewards[0].id).toBe("string");
    const bad = await i.call("/loyalty/program", i.owner, "PUT", { centsPerUnit: 0 });
    expect(bad.status).toBe(400);
    expect(((await json(bad)) as { field?: string }).field).toBe("centsPerUnit");
    expect((await i.call("/loyalty/program", i.owner, "PUT", { centsPerUnit: "many" })).status).toBe(400);
  });

  it("are refused to a cook, a chef and a viewer, with the part on", async () => {
    for (const who of [i.cook, i.chef, i.help, i.viewer]) {
      expect((await i.call("/loyalty/program", who)).status).toBe(403);
      expect((await i.call("/loyalty/program", who, "PUT", { centsPerUnit: 50 })).status).toBe(403);
    }
  });
});
