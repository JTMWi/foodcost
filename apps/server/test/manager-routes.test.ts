import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, type Install } from "./shift-install.ts";

/* Managers of people over the routes (ADR 0036): who sets them, who reads them, and what a person sees of their own. */
let alone: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  alone = await install("shifts");
}, 60_000);
afterAll(async () => alone.db.close());

describe("the manager routes", () => {
  it("are set by whoever changes people, read by whoever reads them, and refuse a loop", async () => {
    const { call, owner, cook, manager, userIds } = alone;
    const make = async (name: string, userId?: string) =>
      (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...(userId ? { userId } : {}) }))).id;
    const ann = await make("Ann", userIds.cook);
    const ben = await make("Ben");
    const cy = await make("Cy");

    // Only owners and admins change people, so only they set managers.
    expect((await call(`/people/${cy}/managers`, manager, "PUT", { main: ben })).status).toBe(403);
    expect((await call(`/people/${cy}/managers`, cook, "PUT", { main: ben })).status).toBe(403);
    const set = await call(`/people/${cy}/managers`, owner, "PUT", { main: ben, extra: [{ managerId: ann, authorities: ["timeoff"] }] });
    expect(set.status).toBe(200);
    expect((await json(set)).managers).toEqual([
      { managerId: ben, main: true, authorities: ["plan", "timeoff", "swaps", "timesheets"] },
      { managerId: ann, main: false, authorities: ["timeoff"] },
    ]);
    expect((await call(`/people/${ben}/managers`, owner, "PUT", { main: ann })).status).toBe(200);
    const loop = await call(`/people/${ann}/managers`, owner, "PUT", { main: cy });
    expect(loop.status).toBe(400);
    expect((await json(loop)).error).toContain("can't report to");
    expect((await call(`/people/${cy}/managers`, owner, "PUT", { main: 5 })).status).toBe(400);

    // Managers read the list; a cook, who is only staff, does not.
    expect(Object.keys((await json(await call("/people/managers", manager))).managers).sort()).toEqual([ben, cy].sort());
    expect((await call("/people/managers", cook)).status).toBe(403);

    // A person sees their own managers and team, by name.
    expect(await json(await call("/my/team", cook))).toEqual({
      managers: [],
      team: [
        { id: ben, name: "Ben" },
        { id: cy, name: "Cy" },
      ],
    });
    expect((await json(await call("/my/team", owner))).team).toEqual([]);
  });
  it("lets someone who arranges teams set managers for their own team only", async () => {
    const { call, owner, manager, cook, userIds } = alone;
    const make = async (name: string, userId?: string) =>
      (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...(userId ? { userId } : {}) }))).id;
    const boss = await make("Boss", userIds.manager);
    const kim = await make("Kim");
    const lee = await make("Lee");
    const stranger = await make("Stranger");
    // Nobody reports to Boss yet: the manager arranges nobody.
    expect((await call(`/people/${kim}/managers`, manager, "PUT", { main: boss })).status).toBe(403);
    await call(`/people/${kim}/managers`, owner, "PUT", { main: boss });
    // Kim is in Boss's team now: Boss may name Lee's manager as Kim, but not touch Stranger, nor themself.
    expect((await call(`/people/${lee}/managers`, manager, "PUT", { main: kim })).status).toBe(403);
    expect((await call(`/people/${kim}/managers`, manager, "PUT", { main: boss, extra: [] })).status).toBe(200);
    expect((await call(`/people/${stranger}/managers`, manager, "PUT", { main: kim })).status).toBe(403);
    expect((await call(`/people/${boss}/managers`, manager, "PUT", { main: kim })).status).toBe(403);
    expect((await call(`/people/${kim}/managers`, cook, "PUT", { main: boss })).status).toBe(403);
  });
});
