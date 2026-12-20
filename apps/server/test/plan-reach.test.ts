import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundleSwitches } from "@foodcost/auth";
import { install, type Install } from "./shift-install.ts";

/*
 * Whom a chef may plan for (ADR 0027, phase 3). The chef has `roster write`, but plans nobody until an owner lists
 * positions (and, if wanted, sites). Every route that changes a shift, or answers something about a person, asks.
 * 4 January 2027 is a Monday.
 */
let t: Install;
const ids: Record<string, string> = {};
/** What these answers carry that the tests read. */
interface Answer {
  id: string;
  shift: { id: string };
  request: { id: string };
  activeCompany: { plan: { all: boolean; positions: string[]; sites: string[] } };
}
const json = async <T = Answer>(r: Response) => (await r.json()) as T;
const day = "2027-01-04";
const shift = (extra: object) => ({ siteId: ids.site, day, start: "09:00", end: "13:00", ...extra });

beforeAll(async () => {
  t = await install("shifts");
  const { call, owner } = t;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.cookPos = (await json(await call("/positions", owner, "POST", { name: "Cook" }))).id;
  ids.dishPos = (await json(await call("/positions", owner, "POST", { name: "Dishwasher" }))).id;
  const person = async (name: string, positionIds: string[]) =>
    (await json(await call("/people", owner, "POST", { name, positionIds }))).id;
  ids.ann = await person("Ann", [ids.cookPos!]);
  ids.dan = await person("Dan", [ids.dishPos!]);
  ids.eve = await person("Eve", [ids.cookPos!, ids.dishPos!]);
  ids.zed = await person("Zed", []);
}, 60_000);
afterAll(async () => {
  await t.db.close();
});

const chefRole = async (plan: object, more: string[] = []) => {
  const res = await t.call("/roles/chef", t.owner, "PUT", { switches: [...bundleSwitches("chef"), ...more], taskLevel: "chef", plan });
  expect(res.status).toBe(200);
};

describe("a chef's reach", () => {
  it("is nobody at first: the Chef role plans no one until positions are listed", async () => {
    for (const target of [{ staffId: ids.dan }, { positionId: ids.dishPos }, {}])
      expect((await t.call("/shifts", t.chef, "POST", shift(target))).status, JSON.stringify(target)).toBe(403);
    // Reading the roster is allowed.
    expect((await t.call("/roster?from=2027-01-04&to=2027-01-10", t.chef)).status).toBe(200);
  });

  it("plans people whose positions are all listed, and open shifts of a listed position", async () => {
    await chefRole({ all: false, positions: [ids.dishPos], sites: [] });
    const made = await t.call("/shifts", t.chef, "POST", shift({ staffId: ids.dan, positionId: ids.dishPos }));
    expect(made.status).toBe(201);
    ids.danShift = (await json(made)).shift.id;
    expect((await t.call("/shifts", t.chef, "POST", shift({ positionId: ids.dishPos }))).status).toBe(201);
    // Not listed, only partly listed (Eve also cooks), no position at all, an open shift with none or an unlisted one.
    for (const target of [{ staffId: ids.ann }, { staffId: ids.eve }, { staffId: ids.zed }, {}, { positionId: ids.cookPos }])
      expect((await t.call("/shifts", t.chef, "POST", shift(target))).status, JSON.stringify(target)).toBe(403);
    // Several people at once: one outside stops the lot.
    expect((await t.call("/shifts", t.chef, "POST", shift({ staffIds: [ids.dan, ids.ann] }))).status).toBe(403);
  });

  it("moves and removes only shifts in reach, both ends", async () => {
    const owner = await t.call("/shifts", t.owner, "POST", shift({ staffId: ids.ann, positionId: ids.cookPos }));
    ids.annShift = (await json(owner)).shift.id;
    expect((await t.call(`/shifts/${ids.annShift}`, t.chef, "PUT", { note: "x" })).status).toBe(403);
    expect((await t.call(`/shifts/${ids.annShift}`, t.chef, "DELETE")).status).toBe(403);
    expect((await t.call(`/shifts/${ids.danShift}`, t.chef, "PUT", { staffId: ids.ann })).status).toBe(403);
    expect((await t.call(`/shifts/${ids.danShift}`, t.chef, "PUT", { note: "dishes" })).status).toBe(200);
  });

  it("publishes only the changes in reach, once the role may publish at all, and cannot copy weeks, use templates or let a check through", async () => {
    const publish = { siteId: ids.site, from: day, to: "2027-01-10" };
    // A chef does not publish unless the role says so.
    expect((await t.call("/roster/publish", t.chef, "POST", publish)).status).toBe(403);
    await chefRole({ all: false, positions: [ids.dishPos], sites: [] }, ["roster.publish"]);
    const out = await json<{ new: number }>(
      await t.call("/roster/publish", t.chef, "POST", { siteId: ids.site, from: day, to: "2027-01-10" }),
    );
    expect(out, JSON.stringify(out)).toMatchObject({ new: 2 }); // Dan's shift and the open dishwasher shift, not Ann's
    const pending = await json<{ changes: { shift: { id: string } }[] }>(
      await t.call(`/roster/pending?siteId=${ids.site}&from=${day}&to=2027-01-10`, t.owner),
    );
    expect(pending.changes.map((c) => c.shift.id)).toEqual([ids.annShift]);
    for (const [path, body] of [
      ["/roster/copy-week", { siteId: ids.site, from: day, to: "2027-01-11" }],
      ["/roster/templates", { siteId: ids.site, name: "x", from: day }],
      [`/shifts/${ids.danShift}/override`, { reason: "ok" }],
    ] as const)
      expect((await t.call(path, t.chef, "POST", body)).status, path).toBe(403);
  });

  it("answers time off and availability only for people in reach", async () => {
    expect((await t.call("/time-off", t.chef, "POST", { staffId: ids.ann, from: "2027-02-01", to: "2027-02-02" })).status).toBe(403);
    expect((await t.call("/time-off", t.chef, "POST", { staffId: ids.dan, from: "2027-02-01", to: "2027-02-02" })).status).toBe(201);
    const ann = await json(await t.call("/time-off", t.owner, "POST", { staffId: ids.ann, from: "2027-03-01", to: "2027-03-02" }));
    expect((await t.call(`/time-off/${ann.request.id}`, t.chef, "DELETE")).status).toBe(403);
  });

  it("limits a chef to the sites listed, and an owner role to nothing", async () => {
    const other = await json(await t.call("/sites", t.owner, "POST", { name: "Annex" }));
    await chefRole({ all: false, positions: [ids.dishPos], sites: [ids.site] });
    expect((await t.call("/shifts", t.chef, "POST", shift({ staffId: ids.dan, siteId: other.id }))).status).toBe(403);
    expect((await t.call("/shifts", t.chef, "POST", shift({ staffId: ids.dan, start: "15:00", end: "18:00" }))).status).toBe(201);
    // A manager plans everyone, whatever lists a chef role holds.
    expect(
      (await t.call("/shifts", t.manager, "POST", shift({ staffId: ids.ann, siteId: other.id, start: "14:00", end: "16:00" }))).status,
    ).toBe(201);
  });

  it("shortens the sentences of checks about papers and age for someone who may not see them", async () => {
    const res = await json<{ findings: { check: string; message: string }[] }>(
      await t.call("/roster/checks?from=2027-01-04&to=2027-01-10", t.chef),
    );
    for (const f of res.findings) if (f.check === "no_contract") expect(f.message).toMatch(/papers, contract or age/);
  });

  it("tells the screens whom the person plans for", async () => {
    const me = await json(await t.app.request("http://localhost:3000/api/me", { headers: { cookie: t.chef } }));
    expect(me.activeCompany.plan).toEqual({ all: false, positions: [ids.dishPos], sites: [ids.site], team: false });
    const owner = await json(await t.app.request("http://localhost:3000/api/me", { headers: { cookie: t.owner } }));
    expect(owner.activeCompany.plan.all).toBe(true);
  });
});
