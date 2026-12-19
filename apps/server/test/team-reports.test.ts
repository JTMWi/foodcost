import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, type Install } from "./shift-install.ts";

/* Reports by team (ADR 0036, phase 3): the labour week and the attendance list can be read for the people under the reader. */
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, userIds } = alone;
  const sites = await json<{ id: string }[]>(await call("/sites", owner));
  ids.site = sites[0]!.id;
  const person = async (name: string, login?: string) =>
    (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...(login ? { userId: login } : {}) }))).id;
  ids.owen = await person("Owen", userIds.owner!);
  ids.ann = await person("Ann");
  ids.bob = await person("Bob");
  ids.cy = await person("Cy");
  expect((await call(`/people/${ids.ann}/managers`, owner, "PUT", { main: ids.owen })).status).toBe(200);
  expect((await call(`/people/${ids.bob}/managers`, owner, "PUT", { main: ids.ann })).status).toBe(200);
  for (const [who, day, end] of [
    ["ann", "2027-01-05", "12:00"],
    ["bob", "2027-01-06", "11:00"],
    ["cy", "2027-01-07", "14:00"],
  ] as const)
    expect((await call("/shifts", owner, "POST", { siteId: ids.site, staffId: ids[who], day, start: "10:00", end })).status).toBe(201);
}, 60_000);
afterAll(async () => alone.db.close());

describe("reports by team", () => {
  it("count the planned week of the people under the reader, through every level, and no open shift or limit", async () => {
    const { call, owner } = alone;
    const all = await json(await call(`/roster/labour?day=2027-01-05&siteId=${ids.site}`, owner));
    expect(all.minutes).toBe((2 + 1 + 4) * 60);
    const team = await json(await call(`/roster/labour?day=2027-01-05&siteId=${ids.site}&team=1`, owner));
    // Ann (2 h) is Owen's; Bob (1 h) is Ann's, so he is in Owen's team too; Cy is nobody's.
    expect(team.minutes).toBe(3 * 60);
    expect(team.budget).toBeNull();
    expect(team.sales.cents).toBeNull();
  });

  it("leave the attendance list and the hours file to the team too", async () => {
    const { call, owner } = alone;
    const range = "from=2027-01-04&to=2027-01-10";
    expect((await call(`/attendance?${range}&team=1`, owner)).status).toBe(200);
    expect((await json(await call(`/attendance?${range}&team=1`, owner))).people).toEqual([]);
    const csv = await call(`/hours-export?${range}&team=1`, owner);
    expect(csv.status).toBe(200);
    expect((await csv.text()).trim().split("\n").length).toBe(1);
  });
});
