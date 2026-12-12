import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appOfPath } from "../src/app-routes.ts";
import { install, type Install } from "./shift-install.ts";

/*
 * What staff do for themselves and what planners answer (ADR 0019): the `/my` routes for any signed-in
 * person, and availability, time off, requests for open shifts and "seen" for planners. The rules are tested
 * in packages/shifts; here: who may, and that each route does what its name says. Days are around today,
 * because a person can't ask for a shift in the past.
 */
let alone: Install;
let both: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, unknown>>(r: Response) => (await r.json()) as T;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const today = day(0);
const span = `from=${day(0)}&to=${day(20)}&today=${today}`;
interface Mine {
  me: { id: string; name: string } | null;
  shifts: { id: string; startMin: number }[];
  colleagues: { id: string }[];
  open: { id: string }[];
  requests: { id: string; shiftId: string; status: string }[];
  notices: { eventId: string; seenAt: number | null; changes: { kind: string }[] }[];
  names: { staff: Record<string, string> };
}

beforeAll(async () => {
  alone = await install("shifts");
  both = await install();
  const { call, owner, userIds } = alone;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.cook = (await json<{ id: string }>(await call("/positions", owner, "POST", { name: "Cook" }))).id;
  ids.bar = (await json<{ id: string }>(await call("/positions", owner, "POST", { name: "Bar" }))).id;
  // Ann is the person behind the cook's login; Bob has no login.
  ids.ann = (
    await json<{ id: string }>(await call("/people", owner, "POST", { name: "Ann", userId: userIds.cook, positionIds: [ids.cook] }))
  ).id;
  ids.bob = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Bob" }))).id;
}, 60_000);
afterAll(async () => {
  await alone.db.close();
  await both.db.close();
});

describe("the routes for staff themselves and the planners' answers", () => {
  it("belong to shift planning and are closed where it is off", async () => {
    for (const p of [
      "/my/roster",
      "/my/availability",
      "/my/time-off",
      "/my/shift-requests",
      "/availability",
      "/time-off/1/answer",
      "/shift-requests",
      "/roster/seen",
    ])
      expect(appOfPath(p), p).toBe("shifts");
    expect((await both.call(`/my/roster?${span}`, both.cook)).status).toBe(403);
    expect((await both.call("/time-off", both.owner)).status).toBe(403);
  });

  it("give ordinary staff none of the planners' lists", async () => {
    const { call, cook } = alone;
    for (const path of ["/availability", "/time-off", "/shift-requests", `/roster/seen?siteId=${ids.site}`])
      expect((await call(path, cook)).status, path).toBe(403);
    expect((await call("/availability", cook, "POST", { staffId: ids.bob, kind: "unavailable", day: day(3) })).status).toBe(403);
    expect((await call("/availability/x", cook, "DELETE")).status).toBe(403);
    expect((await call("/time-off", cook, "POST", { staffId: ids.bob, from: day(3) })).status).toBe(403);
    expect((await call("/time-off/x/answer", cook, "POST", { approve: true })).status).toBe(403);
    expect((await call("/time-off/x", cook, "DELETE")).status).toBe(403);
    expect((await call("/shift-requests/x/answer", cook, "POST", { accept: true })).status).toBe(403);
  });

  it("tell a login that is nobody in the staff list so", async () => {
    const { call, manager } = alone;
    expect(await json(await call(`/my/roster?${span}`, manager))).toEqual({ me: null });
    expect(await json(await call("/my/availability", manager))).toEqual({ me: null, availability: [], timeOff: [] });
    const r = await call("/my/time-off", manager, "POST", { from: day(3) });
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ field: "me", error: expect.stringContaining("isn't linked to a person") });
    expect((await call("/my/shift-requests", manager, "POST", { shiftId: "x" })).status).toBe(400);
    expect((await call("/my/roster", manager)).status).toBe(400);
  });

  it("show a person their published shifts, colleagues and open shifts, never a draft", async () => {
    const { call, manager, cook } = alone;
    const add = async (key: string, input: Record<string, unknown>) => {
      const r = await call("/shifts", manager, "POST", { siteId: ids.site, start: "09:00", end: "13:00", ...input });
      expect(r.status, key).toBe(201);
      ids[key] = (await json<{ shift: { id: string } }>(r)).shift.id;
    };
    await add("annShift", { staffId: ids.ann, day: day(2) });
    await add("bobShift", { staffId: ids.bob, day: day(2), start: "14:00", end: "18:00" });
    await add("openCook", { positionId: ids.cook, day: day(3) });
    await add("openBar", { positionId: ids.bar, day: day(4) });
    expect(await json<Mine>(await call(`/my/roster?${span}`, cook))).toMatchObject({
      me: { id: ids.ann, name: "Ann" },
      shifts: [],
      open: [],
      notices: [],
    });
    const published = await json<{ eventId: string }>(
      await call("/roster/publish", manager, "POST", { siteId: ids.site, from: day(0), to: day(20) }),
    );
    ids.publish = published.eventId;
    await call(`/shifts/${ids.annShift}`, manager, "PUT", { start: "10:00" });
    const mine = await json<Mine>(await call(`/my/roster?${span}`, cook));
    expect(mine.shifts).toMatchObject([{ id: ids.annShift, startMin: 540 }]);
    expect(mine.colleagues.map((x) => x.id)).toEqual([ids.bobShift]);
    expect(mine.open.map((x) => x.id).sort()).toEqual([ids.openBar, ids.openCook].sort());
    expect(mine.names.staff).toEqual({ [ids.bob!]: "Bob" });
    expect(mine.notices).toMatchObject([{ eventId: ids.publish, seenAt: null, changes: [{ kind: "new" }] }]);
    // The owner's switch on the site: staff see only their own shifts.
    expect((await call(`/sites/${ids.site}`, alone.owner, "PATCH", { staffSeeColleagues: false })).status).toBe(200);
    expect((await json<Mine>(await call(`/my/roster?${span}`, cook))).colleagues).toEqual([]);
  });

  it("let a person confirm a notice, and planners see who did", async () => {
    const { call, manager, cook } = alone;
    const seen = await json<{ seenAt: number }>(await call(`/my/notices/${ids.publish}/seen`, cook, "POST"));
    expect(seen.seenAt).toBeGreaterThan(0);
    expect((await json<Mine>(await call(`/my/roster?${span}`, cook))).notices[0]!.seenAt).toBe(seen.seenAt);
    const list = await json<{ publishes: { eventId: string; people: { staffId: string; seenAt: number | null }[] }[] }>(
      await call(`/roster/seen?siteId=${ids.site}`, manager),
    );
    expect(list.publishes).toMatchObject([
      {
        eventId: ids.publish,
        people: [
          { staffId: ids.ann, seenAt: seen.seenAt },
          { staffId: ids.bob, seenAt: null },
        ].sort((a, b) => a.staffId!.localeCompare(b.staffId!)),
      },
    ]);
  });

  it("let a person ask for an open shift and a planner answer", async () => {
    const { call, manager, cook } = alone;
    const wrong = await call("/my/shift-requests", cook, "POST", { shiftId: ids.openBar });
    expect(wrong.status).toBe(400);
    expect(await json(wrong)).toMatchObject({ error: expect.stringContaining("for the position Bar") });
    expect((await call("/my/shift-requests", cook, "POST", { shiftId: 7 })).status).toBe(400);
    const asked = await call("/my/shift-requests", cook, "POST", { shiftId: ids.openCook });
    expect(asked.status).toBe(201);
    const { request } = await json<{ request: { id: string } }>(asked);
    // Taken back and asked again.
    expect((await call(`/my/shift-requests/${request.id}`, cook, "DELETE")).status).toBe(200);
    const again = (await json<{ request: { id: string } }>(await call("/my/shift-requests", cook, "POST", { shiftId: ids.openCook })))
      .request;
    const waiting = await json<{ requests: { id: string; staffId: string }[]; shifts: { id: string }[] }>(
      await call("/shift-requests", manager),
    );
    expect(waiting.requests).toMatchObject([{ id: again.id, staffId: ids.ann, shiftId: ids.openCook }]);
    expect(waiting.shifts.map((x) => x.id)).toEqual([ids.openCook]);
    const roster = await json<{ requests: { id: string }[]; waiting: number }>(await call(`/roster?from=${day(0)}&to=${day(20)}`, manager));
    expect(roster.requests.map((r) => r.id)).toEqual([again.id]);
    // Counted whatever days are asked for.
    expect(roster.waiting).toBe(1);
    expect(await json(await call(`/roster?from=${day(30)}&to=${day(31)}`, manager))).toMatchObject({ requests: [], waiting: 1 });
    expect((await call(`/shift-requests/${again.id}/answer`, manager, "POST", { accept: "yes" })).status).toBe(400);
    expect(await json(await call(`/shift-requests/${again.id}/answer`, manager, "POST", { accept: true }))).toMatchObject({
      accepted: true,
      shiftId: ids.openCook,
    });
    expect(await json(await call(`/shifts/${ids.openCook}`, manager))).toMatchObject({ staffId: ids.ann, state: "changed" });
    expect((await json<{ requests: unknown[] }>(await call("/shift-requests", manager))).requests).toEqual([]);
    expect((await json<Mine>(await call(`/my/roster?${span}`, cook))).requests).toMatchObject([
      { shiftId: ids.openCook, status: "accepted" },
    ]);
  });

  it("keep what people say about when they can work, with notes for planners only", async () => {
    const { call, manager, cook, viewer } = alone;
    const made = await call("/my/availability", cook, "POST", {
      kind: "unavailable",
      weekday: 2,
      start: "09:00",
      end: "12:00",
      note: "class",
    });
    expect(made.status).toBe(201);
    const { entry } = await json<{ entry: { id: string; staffId: string } }>(made);
    expect(entry.staffId).toBe(ids.ann);
    // A staffId in the body is not looked at: it stays the person's own.
    const other = await json<{ entry: { staffId: string } }>(
      await call("/my/availability", cook, "POST", { staffId: ids.bob, kind: "available", day: day(5) }),
    );
    expect(other.entry.staffId).toBe(ids.ann);
    expect((await call("/my/availability", cook, "POST", { kind: "sometimes", day: day(5) })).status).toBe(400);
    const forBob = await json<{ entry: { id: string } }>(
      await call("/availability", manager, "POST", { staffId: ids.bob, kind: "unavailable", day: day(6), note: "exam" }),
    );
    // Bob's entry isn't Ann's to delete.
    expect((await call(`/my/availability/${forBob.entry.id}`, cook, "DELETE")).status).toBe(400);
    const mine = await json<{ availability: { id: string }[] }>(await call("/my/availability", cook));
    expect(mine.availability.length).toBe(2);
    const all = await json<{ availability: { staffId: string; note: string | null }[] }>(await call("/availability", manager));
    expect(all.availability.map((a) => a.note).sort()).toEqual(["class", "exam", null].sort());
    expect((await json<{ availability: unknown[] }>(await call(`/availability?staffId=${ids.bob}`, manager))).availability.length).toBe(1);
    const roster = await json<{ marks: { staffId: string; day: string; note: string | null }[] }>(
      await call(`/roster?from=${day(6)}&to=${day(6)}`, manager),
    );
    expect(roster.marks.filter((m) => m.staffId === ids.bob)).toMatchObject([{ day: day(6), note: "exam" }]);
    // Someone who may only read the roster gets the days without the notes.
    const read = await json<{ availability: { note: string | null }[] }>(await call("/availability", viewer));
    expect(read.availability.map((a) => a.note)).toEqual([null, null, null]);
    const marks = await json<{ marks: { note: string | null }[] }>(await call(`/roster?from=${day(6)}&to=${day(6)}`, viewer));
    expect(marks.marks.every((m) => m.note === null)).toBe(true);
    expect((await call(`/availability/${forBob.entry.id}`, viewer, "DELETE")).status).toBe(403);
    expect((await call(`/availability/${forBob.entry.id}`, manager, "DELETE")).status).toBe(200);
    expect((await call(`/my/availability/${entry.id}`, cook, "DELETE")).status).toBe(200);
    expect((await json<{ availability: unknown[] }>(await call("/my/availability", cook))).availability.length).toBe(1);
  });

  it("take a request for days off to a planner, whose yes stops planning on those days", async () => {
    const { call, manager, cook } = alone;
    const asked = await call("/my/time-off", cook, "POST", { from: day(10), to: day(12), note: "trip" });
    expect(asked.status).toBe(201);
    const { request } = await json<{ request: { id: string; status: string } }>(asked);
    expect(request.status).toBe("asked");
    expect((await call("/my/time-off", cook, "POST", { from: "soon" })).status).toBe(400);
    expect((await json<{ timeOff: { id: string }[] }>(await call("/my/availability", cook))).timeOff.map((r) => r.id)).toEqual([
      request.id,
    ]);
    const list = await json<{ timeOff: { id: string; note: string }[] }>(await call(`/time-off?from=${day(11)}&to=${day(11)}`, manager));
    expect(list.timeOff).toMatchObject([{ id: request.id, note: "trip", staffId: ids.ann }]);
    expect(await json(await call("/time-off", alone.viewer))).toMatchObject({ timeOff: [{ id: request.id, note: null, answer: null }] });
    expect((await call(`/time-off/${request.id}/answer`, alone.viewer, "POST", { approve: true })).status).toBe(403);
    expect((await call(`/time-off/${request.id}/answer`, manager, "POST", {})).status).toBe(400);
    const yes = await json<{ request: { status: string }; planned: number }>(
      await call(`/time-off/${request.id}/answer`, manager, "POST", { approve: true, answer: "Have fun" }),
    );
    expect(yes).toMatchObject({ planned: 0, request: { status: "approved", answer: "Have fun" } });
    const refused = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffId: ids.ann,
      day: day(11),
      start: "09:00",
      end: "12:00",
    });
    expect(refused.status).toBe(400);
    expect(await json(refused)).toMatchObject({ field: "staffId", error: expect.stringContaining("approved time off") });
    const roster = await json<{ timeOff: { id: string }[] }>(await call(`/roster?from=${day(11)}&to=${day(11)}`, manager));
    expect(roster.timeOff.map((r) => r.id)).toEqual([request.id]);
    // Days a planner writes down are approved at once; taking them back frees the days.
    const direct = await json<{ request: { id: string; status: string } }>(
      await call("/time-off", manager, "POST", { staffId: ids.bob, from: day(15) }),
    );
    expect(direct.request.status).toBe("approved");
    expect((await call(`/my/time-off/${direct.request.id}`, cook, "DELETE")).status).toBe(400);
    expect((await call(`/time-off/${direct.request.id}`, manager, "DELETE")).status).toBe(200);
    expect((await call(`/my/time-off/${request.id}`, cook, "DELETE")).status).toBe(200);
    expect(
      (await call("/shifts", manager, "POST", { siteId: ids.site, staffId: ids.ann, day: day(11), start: "09:00", end: "12:00" })).status,
    ).toBe(201);
  });
});
