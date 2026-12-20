import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import { addDays, clockAction, momentOf, mondayOf } from "@foodcost/roster";
import { install, type Install } from "./shift-install.ts";

/* The `timesheets` authority of a manager link (ADR 0036) narrows who may approve a week: only people under the approver. */
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const lastWeek = mondayOf(addDays(new Date().toISOString().slice(0, 10), -7));

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, userIds } = alone;
  const person = async (name: string, login?: string) =>
    (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...(login ? { userId: login } : {}) }))).id;
  ids.mia = await person("Mia", userIds.manager!);
  ids.ann = await person("Ann");
  ids.bob = await person("Bob");
  ids.cy = await person("Cy");
  ids.dee = await person("Dee");
  const sites = await json<{ id: string; timeZone: string }[]>(await call("/sites", owner));
  await withCompany(alone.db, alone.companyId, async (s) => {
    for (const who of [ids.ann!, ids.bob!, ids.cy!, ids.dee!]) {
      const at = (hh: number) => momentOf(lastWeek, hh * 60, sites[0]!.timeZone);
      await clockAction(s, { staffId: who, source: "phone", userId: null, action: "in", siteId: sites[0]!.id }, at(9));
      await clockAction(s, { staffId: who, source: "phone", userId: null, action: "out" }, at(13));
    }
  });
}, 60_000);
afterAll(async () => alone.db.close());

describe("approving timesheets by team", () => {
  it("narrows a manager with a team to the people the links give them, and nobody else", async () => {
    const { call, owner, manager } = alone;
    const approve = (who: string) => call(`/timesheets/${ids[who]}/approve`, manager, "POST", { week: lastWeek });
    // Nobody reports to Mia yet: nothing narrows her.
    expect((await approve("dee")).status).toBe(200);
    // Ann reports to Mia with every authority; Bob with only time off; Cy to nobody.
    expect((await call(`/people/${ids.ann}/managers`, owner, "PUT", { main: ids.mia })).status).toBe(200);
    expect(
      (await call(`/people/${ids.bob}/managers`, owner, "PUT", { main: ids.cy, extra: [{ managerId: ids.mia, authorities: ["timeoff"] }] }))
        .status,
    ).toBe(200);
    expect((await approve("ann")).status).toBe(200);
    const bob = await approve("bob");
    expect(bob.status).toBe(403);
    expect((await json(bob)).error).toBe("You can only approve the hours of the people in your team.");
    // Cy is Bob's main manager, not Mia's report any more than before: outside her team.
    expect((await approve("cy")).status).toBe(403);
    // An extra link that carries the authority widens it.
    await call(`/people/${ids.bob}/managers`, owner, "PUT", { main: ids.cy, extra: [{ managerId: ids.mia, authorities: ["timesheets"] }] });
    expect((await approve("bob")).status).toBe(200);
    // An owner is not narrowed.
    expect((await call(`/timesheets/${ids.cy}/approve`, owner, "POST", { week: lastWeek })).status).toBe(200);
  });
});
