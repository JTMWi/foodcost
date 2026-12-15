import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import { addDays } from "@foodcost/roster";
import { appOfPath } from "../src/app-routes.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { BASE, install, type Install } from "./shift-install.ts";

/* Shift swaps and the calendar address over the routes (ADR 0026): who may, and that each route does what its name says. */
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const day = addDays(new Date().toISOString().slice(0, 10), 5);
const feed = (path: string, ip = "10.1.1.1") => alone.app.request(`${BASE}${path}`, { headers: { "x-forwarded-for": ip } });

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, userIds } = alone;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.cook = (await json<{ id: string }>(await call("/positions", owner, "POST", { name: "Cook" }))).id;
  const person = async (name: string, login: string | undefined) =>
    (
      await json<{ id: string }>(
        await call("/people", owner, "POST", { name, positionIds: [ids.cook], ...(login ? { userId: login } : {}) }),
      )
    ).id;
  ids.ann = await person("Ann", userIds.cook);
  ids.bob = await person("Bob", userIds.chef);
  for (const who of [ids.ann, ids.bob])
    await call(`/people/${who}/contracts`, owner, "POST", { kind: "fixed", startsOn: "2026-01-01", weeklyHours: 20 });
  const shift = async (staffId: string, start: string, end: string) =>
    (
      await json<{ shift: { id: string } }>(
        await call("/shifts", owner, "POST", { siteId: ids.site, positionId: ids.cook, staffId, day, start, end }),
      )
    ).shift.id;
  ids.annShift = await shift(ids.ann!, "10:00", "14:00");
  expect((await call("/roster/publish", owner, "POST", { siteId: ids.site, from: day, to: day })).status).toBe(200);
}, 60_000);
afterAll(async () => alone.db.close());

describe("the swap routes", () => {
  it("belong to shift planning and stay out of the API", () => {
    for (const p of ["/my/swaps", "/swaps", "/my/calendar"]) expect(appOfPath(p), p).toBe("shifts");
    for (const p of ["/my/swaps", "/swaps", "/my/calendar"]) expect(APP_ONLY.test(p), p).toBe(true);
  });

  it("let a person offer a shift, a colleague say yes, and a planner answer; only a planner answers", async () => {
    const { call, cook, chef, manager, viewer } = alone;
    expect(await json(await call("/my/swaps", manager))).toEqual({ me: null });
    const offered = await call("/my/swaps", cook, "POST", { shiftId: ids.annShift, note: "Dentist" });
    expect(offered.status).toBe(201);
    const id = (await json<{ id: string }>(offered)).id;
    expect((await call("/my/swaps", manager, "POST", { shiftId: ids.annShift })).status).toBe(400);
    expect(await json(await call("/my/swaps", chef))).toMatchObject({
      me: { name: "Bob" },
      forMe: [{ id, fromName: "Ann", note: "Dentist" }],
    });
    expect((await call(`/my/swaps/${id}/take`, cook, "POST", {})).status).toBe(400);
    expect((await call(`/my/swaps/${id}/take`, chef, "POST", {})).status).toBe(200);
    expect(await json(await call("/swaps", manager))).toMatchObject({ taken: [{ id, takerName: "Bob" }], open: [] });
    expect((await call("/swaps", cook)).status).toBe(403);
    expect((await call("/swaps", viewer)).status).toBe(403);
    expect((await call(`/swaps/${id}/answer`, cook, "POST", { approve: true })).status).toBe(403);
    expect((await call(`/swaps/${id}/answer`, manager, "POST", { approve: "yes" })).status).toBe(400);
    expect(await json(await call(`/swaps/${id}/answer`, manager, "POST", { approve: true, answer: "Ok" }))).toEqual({ approved: true });
    const roster = await json<{ shifts: { id: string; staffId: string }[] }>(await call(`/roster?from=${day}&to=${day}`, manager));
    expect(roster.shifts.find((s) => s.id === ids.annShift)?.staffId).toBe(ids.bob);
    expect(await json(await call("/my/swaps", cook))).toMatchObject({ mine: [{ status: "approved", answer: "Ok" }] });
  });

  it("let the offerer take an offer back", async () => {
    const { call, chef, cook } = alone;
    const made = await json<{ id: string }>(await call("/my/swaps", chef, "POST", { shiftId: ids.annShift }));
    expect((await call(`/my/swaps/${made.id}`, cook, "DELETE")).status).toBe(400);
    expect((await call(`/my/swaps/${made.id}`, chef, "DELETE")).status).toBe(200);
    expect((await json<{ mine: { status: string }[] }>(await call("/my/swaps", chef))).mine[0]!.status).toBe("withdrawn");
  });
});

describe("the calendar address", () => {
  it("is made once, shown once, and serves the person's calendar without a sign-in", async () => {
    const { call, cook, manager } = alone;
    expect(await json(await call("/my/calendar", cook))).toMatchObject({ me: { name: "Ann" }, exists: false });
    expect((await call("/my/calendar", manager, "POST", {})).status).toBe(400);
    const made = await json<{ url: string }>(await call("/my/calendar", cook, "POST", {}));
    expect(made.url).toMatch(new RegExp(`^${BASE}/api/calendar/[\\w-]+\\.[\\w-]{43}\\.ics$`));
    expect(await json(await call("/my/calendar", cook))).toMatchObject({ exists: true });
    const path = made.url.slice(BASE.length);
    const got = await feed(path);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(got.headers.get("referrer-policy")).toBe("no-referrer");
    const text = await got.text();
    expect(text).toContain("BEGIN:VCALENDAR");
    // The shift went to Bob, so Ann's calendar has none of it.
    expect(text).not.toContain("BEGIN:VEVENT");
    const second = await json<{ url: string }>(await call("/my/calendar", cook, "POST", {}));
    expect((await feed(path)).status).toBe(404);
    expect((await feed(second.url.slice(BASE.length))).status).toBe(200);
  });

  it("is closed while shift planning is off, and can be removed", async () => {
    const { call, cook, owner } = alone;
    const made = await json<{ url: string }>(await call("/my/calendar", cook, "POST", {}));
    const path = made.url.slice(BASE.length);
    expect((await call("/apps", owner, "PUT", { shifts: false, kitchen: true })).status).toBe(200);
    expect((await feed(path)).status).toBe(404);
    expect((await call("/apps", owner, "PUT", { shifts: true })).status).toBe(200);
    expect((await feed(path)).status).toBe(200);
    expect((await call("/my/calendar", cook, "DELETE")).status).toBe(200);
    expect((await feed(path)).status).toBe(404);
    expect(await withCompany(alone.db, alone.companyId, (s) => s.selectFrom("calendar_feeds").select("id").execute())).toEqual([]);
  });

  it("stops answering when the person's login is taken off them", async () => {
    const { call, cook, owner } = alone;
    const made = await json<{ url: string }>(await call("/my/calendar", cook, "POST", {}));
    const path = made.url.slice(BASE.length);
    expect((await feed(path)).status).toBe(200);
    expect((await call(`/people/${ids.ann}`, owner, "PUT", { userId: null })).status).toBe(200);
    expect((await feed(path)).status).toBe(404);
  });

  // Last: it uses up this address's asks for the minute (the test server sees every request from one address).
  it("answers the same for anything that is not a live address, and slows down a guesser", async () => {
    const bad = [
      "/api/calendar/nothing",
      `/api/calendar/${alone.companyId}.${"A".repeat(43)}.ics`,
      `/api/calendar/nobody.${"A".repeat(43)}.ics`,
    ];
    const bodies = new Set<string>();
    for (const p of bad) {
      const r = await feed(p, "10.2.2.2");
      expect(r.status, p).toBe(404);
      bodies.add(await r.text());
    }
    expect(bodies.size).toBe(1);
    let last = 0;
    for (let i = 0; i < 40; i++) last = (await feed(bad[0]!, "10.3.3.3")).status;
    expect(last).toBe(429);
  });
});
