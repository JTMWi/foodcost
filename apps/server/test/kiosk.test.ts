import { createHash, createHmac, pbkdf2Sync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import { addShift, localOf, PIN_SETTINGS, publish, setPin } from "@foodcost/roster";
import { appOfPath } from "../src/app-routes.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * The PIN kiosk over the routes (ADR 0029, phase 3). Shift planning only (`START_APP=shifts`): the kiosk needs no food costing.
 * The rules of a PIN are tested in packages/shifts; here: who may set one, what a kiosk may ask, and the lock that follows a person.
 */
PIN_SETTINGS.iterations = 1000;
let alone: Install;
let siteId = "";
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const raw = (path: string, cookie: string, method = "GET", body?: unknown) =>
  alone.app.request(`${BASE}/api/screen${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const T = Date.now();

/** A clock screen, paired through the real code flow; returns its cookie and id. */
async function pairedKiosk(config: object = {}, name = "Kiosk") {
  const p = await json<{ code: string; secret: string }>(await raw("/pair", "", "POST"));
  const made = await alone.call("/screens", alone.owner, "POST", { code: p.code, siteId, name, mode: "clock", config });
  expect(made.status).toBe(201);
  const res = await raw("/pair/poll", "", "POST", { secret: p.secret });
  expect(await json(res.clone())).toMatchObject({ state: "paired" });
  return { cookie: cookies(res.headers), id: (await json<{ id: string }>(made)).id };
}
const punch = (cookie: string, body: object) => raw("/clock/punch", cookie, "POST", body);

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, userIds } = alone;
  siteId = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const person = async (name: string, login?: string) =>
    (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...(login ? { userId: login } : {}) }))).id;
  ids.ann = await person("Ann Martin", userIds.cook!);
  ids.bob = await person("Bob Peeters");
  ids.cy = await person("Cy");
  ids.dee = await person("Dee Kay");
  // Ann and Bob are told a shift today; Cy is not on the roster.
  await withCompany(alone.db, alone.companyId, async (s) => {
    const site = await s.selectFrom("sites").select("time_zone").where("id", "=", siteId).executeTakeFirstOrThrow();
    const day = localOf(T, site.time_zone).day;
    for (const who of [ids.ann!, ids.bob!, ids.dee!])
      await addShift(
        s,
        { userId: userIds.owner!, source: "app", batchId: `k-${who}`, now: T },
        { siteId, staffId: who, day, start: "01:00", end: "16:00", breakMinutes: 0 },
        T,
      );
    await publish(s, { siteId, from: day, to: day }, { userId: userIds.owner! }, T);
    await setPin(s, ids.dee!, "582604", { now: T });
  });
}, 60_000);
afterAll(async () => alone.db.close());

describe("a person's own PIN", () => {
  it("belongs to shift planning, and stays out of the API", () => {
    expect(appOfPath("/my/pin")).toBe("shifts");
    expect(appOfPath("/clock/pins/x")).toBe("shifts");
    expect(APP_ONLY.test("/my/pin")).toBe(true);
    expect(APP_ONLY.test("/clock/pins")).toBe(true);
  });

  it("is chosen by the person, refused when weak, and never sent back", async () => {
    const { call, cook, owner } = alone;
    expect(await json(await call("/my/pin", cook))).toMatchObject({ me: { name: "Ann Martin" }, pin: { set: false } });
    const weak = await call("/my/pin", cook, "PUT", { pin: "1234" });
    expect(weak.status).toBe(400);
    expect(await json(weak)).toMatchObject({ field: "pin", error: expect.stringContaining("in a row") });
    expect((await call("/my/pin", cook, "PUT", { pin: 90413 })).status).toBe(400);
    const set = await call("/my/pin", cook, "PUT", { pin: "90413" });
    expect(set.status).toBe(200);
    expect(JSON.stringify(await json(set))).not.toContain("90413");
    expect(await json(await call("/my/pin", cook))).toMatchObject({ pin: { set: true, digits: 5, mustChange: false } });
    // A login that is nobody in the staff list has no PIN to set.
    expect((await call("/my/pin", owner, "PUT", { pin: "90413" })).status).toBe(400);
  });

  it("is cleared or given once only by a manager, who never sees a PIN", async () => {
    const { call, cook, manager } = alone;
    expect((await call(`/clock/pins/${ids.bob}/one-time`, cook, "POST")).status).toBe(403);
    expect((await call(`/clock/pins/${ids.ann}/one-time`, manager, "POST")).status).toBe(400);
    const given = await call(`/clock/pins/${ids.bob}/one-time`, manager, "POST");
    expect(given.status).toBe(201);
    ids.bobPin = (await json<{ pin: string }>(given)).pin;
    expect(ids.bobPin).toMatch(/^\d{6}$/);
    const list = await json<{ pins: object[] }>(await call("/clock/pins", manager));
    expect(JSON.stringify(list)).not.toContain(ids.bobPin!);
    expect(list.pins.find((x: any) => x.staffId === ids.bob)).toMatchObject({ mustChange: true, digits: 6 }); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(list.pins.find((x: any) => x.staffId === ids.ann)).toMatchObject({ mustChange: false }); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await call("/clock/pins", cook)).status).toBe(403);
    expect((await call(`/clock/pins/${ids.cy}`, cook, "DELETE")).status).toBe(403);
    expect(await json(await call(`/clock/pins/${ids.cy}`, manager, "DELETE"))).toEqual({ cleared: false });
  });
});

describe("the kiosk", () => {
  let k: { cookie: string; id: string };
  beforeAll(async () => {
    k = await pairedKiosk();
  });

  it("lists today's people by first name and initial, and nobody who is not on the roster", async () => {
    const r = await json<{ people: { id: string; name: string; status: string }[]; offline: unknown }>(
      await raw("/clock/people", k.cookie),
    );
    expect(r.people).toEqual([
      { id: ids.ann, name: "Ann M.", status: "out" },
      { id: ids.bob, name: "Bob P.", status: "out" },
      { id: ids.dee, name: "Dee K.", status: "out" },
    ]);
    expect(r.offline).toBeNull();
    expect(JSON.stringify(r)).not.toMatch(/verifier|salt|pin/i);
  });

  it("only answers its own mode, and a screen of another mode cannot clock anyone in", async () => {
    expect((await raw("/today", k.cookie)).status).toBe(403);
    expect((await raw("/kitchen", k.cookie)).status).toBe(403);
    expect((await raw("/clock/people", "")).status).toBe(401);
    const p = await json<{ code: string; secret: string }>(await raw("/pair", "", "POST"));
    await alone.call("/screens", alone.owner, "POST", { code: p.code, siteId, name: "Other", mode: "other" });
    const other = cookies((await raw("/pair/poll", "", "POST", { secret: p.secret })).headers);
    expect((await punch(other, { staffId: ids.ann, pin: "90413", action: "in" })).status).toBe(403);
    // And a kiosk is no person's session: the kitchen API does not know it.
    expect((await alone.call("/my/clock", k.cookie)).status).toBe(401);
  });

  it("clocks a person in, on a break and out with the right PIN, once for a resend, as a kiosk punch", async () => {
    const inn = await json(await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "in", eventId: "kiosk-in-0001" }));
    expect(inn).toMatchObject({ ok: true, name: "Ann M.", status: { status: "in", siteId }, shortPin: false });
    expect(await json(await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "in", eventId: "kiosk-in-0001" }))).toMatchObject({
      ok: true,
    });
    const again = await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "in", eventId: "kiosk-in-0002" });
    expect(again.status).toBe(400);
    expect(await json(again)).toMatchObject({ error: expect.stringContaining("already clocked in") });
    expect((await json(await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "break_start" }))).status.status).toBe("break");
    const list = await json<{ people: { id: string; status: string }[] }>(await raw("/clock/people", k.cookie));
    expect(list.people.find((p) => p.id === ids.ann)!.status).toBe("break");
    expect((await json(await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "break_end" }))).status.status).toBe("in");
    expect((await json(await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "out" }))).status.status).toBe("out");
    const ev = await withCompany(alone.db, alone.companyId, (s) =>
      s.selectFrom("events").select(["device_id", "user_id", "payload"]).where("id", "=", "kiosk-in-0001").executeTakeFirstOrThrow(),
    );
    expect(ev.device_id).toBe(k.id);
    expect(ev.user_id).toBeNull();
    expect(JSON.parse(ev.payload)).toMatchObject({ source: "kiosk", staffId: ids.ann });
    // The manager's board shows it as a kiosk punch.
    const board = await json(await alone.call("/clock/board", alone.manager));
    expect(JSON.stringify(board)).toContain("kiosk");
  });

  it("makes a one-time PIN be changed before it clocks anyone in", async () => {
    const first = await json(await punch(k.cookie, { staffId: ids.bob, pin: ids.bobPin, action: "in" }));
    expect(first).toEqual({ ok: true, mustChange: true });
    expect((await json(await raw("/clock/people", k.cookie))).people.find((p: { id: string }) => p.id === ids.bob).status).toBe("out");
    const same = await raw("/clock/change-pin", k.cookie, "POST", { staffId: ids.bob, pin: ids.bobPin, newPin: ids.bobPin });
    expect(same.status).toBe(400);
    const weak = await raw("/clock/change-pin", k.cookie, "POST", { staffId: ids.bob, pin: ids.bobPin, newPin: "1111" });
    expect(await json(weak)).toMatchObject({ field: "pin" });
    expect(
      await json(await raw("/clock/change-pin", k.cookie, "POST", { staffId: ids.bob, pin: "000000", newPin: "718305" })),
    ).toMatchObject({
      ok: false,
      reason: "wrong",
    });
    expect(await json(await raw("/clock/change-pin", k.cookie, "POST", { staffId: ids.bob, pin: ids.bobPin, newPin: "718305" }))).toEqual({
      ok: true,
    });
    expect(await json(await punch(k.cookie, { staffId: ids.bob, pin: ids.bobPin, action: "in" }))).toMatchObject({
      ok: false,
      reason: "wrong",
    });
    expect(await json(await punch(k.cookie, { staffId: ids.bob, pin: "718305", action: "in" }))).toMatchObject({
      ok: true,
      status: { status: "in" },
    });
  });

  it("locks a person at every kiosk after five wrong tries, writes it down without the PIN, and lets them in after ten minutes", async () => {
    const second = await pairedKiosk({}, "Back door");
    for (let i = 1; i <= 4; i++)
      expect(await json(await punch(k.cookie, { staffId: ids.ann, pin: "00000", action: "in" }))).toMatchObject({
        ok: false,
        reason: "wrong",
        triesLeft: 5 - i,
      });
    expect(await json(await punch(second.cookie, { staffId: ids.ann, pin: "00000", action: "in" }))).toMatchObject({
      ok: false,
      reason: "locked",
    });
    // Locked on the first kiosk too, even with the right PIN.
    expect(await json(await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "in" }))).toMatchObject({
      ok: false,
      reason: "locked",
    });
    // Ids and times are left out before looking for the PIN: a random id or a time in milliseconds holds its five
    // digits now and then, and the test then failed for nothing.
    const log = JSON.stringify(await json(await alone.call("/security-log", alone.owner)))
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "id")
      .replace(/"at":\d+/g, '"at":0');
    expect(log).toContain("kiosk.pin_locked");
    expect(log).toContain("kiosk.pin_wrong");
    expect(log).not.toContain("90413");
    expect(log).not.toContain("00000");
    // Ten minutes later (the clock is moved in the row), the right PIN works and the count starts again.
    await withCompany(alone.db, alone.companyId, (s) =>
      s
        .updateTable("staff_pins")
        .set({ locked_until: Date.now() - 1 })
        .where("staff_id", "=", ids.ann!)
        .execute(),
    );
    expect(await json(await punch(second.cookie, { staffId: ids.ann, pin: "90413", action: "in" }))).toMatchObject({ ok: true });
    await punch(second.cookie, { staffId: ids.ann, pin: "90413", action: "out" });
  });

  it("limits each kiosk to a number of asks a minute, and says so", async () => {
    const third = await pairedKiosk({}, "Busy");
    let last = 0;
    for (let i = 0; i < 25; i++) last = (await punch(third.cookie, { staffId: ids.cy, pin: "00000", action: "in" })).status;
    expect(last).toBe(429);
    const log = JSON.stringify(await json(await alone.call("/security-log", alone.owner)));
    // Several asks were refused, and the log has one line for them.
    expect(log.split("kiosk.rate_limited").length - 1).toBe(1);
    // Another kiosk is not held up by it.
    expect((await punch(k.cookie, { staffId: ids.cy, pin: "00000", action: "in" })).status).toBe(200);
  });

  it("stops answering when the screen is removed in the back office", async () => {
    const gone = await pairedKiosk({}, "Gone");
    expect((await raw("/clock/people", gone.cookie)).status).toBe(200);
    expect((await alone.call(`/screens/${gone.id}`, alone.owner, "DELETE")).status).toBe(200);
    expect((await raw("/clock/people", gone.cookie)).status).toBe(401);
  });

  it("tells the back office how many punches a kiosk holds unsent, and since when", async () => {
    const since = T - 3 * 3_600_000;
    await raw(`/clock/people?pending=3&oldest=${since}`, k.cookie);
    const screens = await json<{ screens: { id: string; unsent: { count: number; oldest: number } | null }[] }>(
      await alone.call("/screens", alone.owner),
    );
    expect(screens.screens.find((s) => s.id === k.id)!.unsent).toEqual({ count: 3, oldest: since });
  });
});

describe("a kiosk with no connection", () => {
  let k: { cookie: string; id: string };
  let entry: { id: string; salt: string; check: string; iterations: number };
  const sign = (verifier: Buffer, p: { eventId: string; staffId: string; action: string; at: number }) =>
    createHmac("sha256", verifier).update(`${p.eventId}|${p.staffId}|${p.action}|${p.at}`).digest("base64");
  const verifierOf = (pin: string, e: { salt: string; iterations: number }) =>
    pbkdf2Sync(pin, Buffer.from(e.salt, "base64"), e.iterations, 32, "sha256");

  beforeAll(async () => {
    k = await pairedKiosk({ offline: true }, "Offline kiosk");
  });

  it("gets check values only for people whose PIN is long enough, and never the key that signs", async () => {
    const plain = await json(await raw("/clock/people", k.cookie));
    expect(plain.offline).toBeNull();
    const r = await json<{ offline: { people: { id: string }[]; entries: (typeof entry)[]; validUntil: number }; offlineOn: boolean }>(
      await raw("/clock/people?offline=1", k.cookie),
    );
    expect(r.offlineOn).toBe(true);
    // Bob and Dee have six digits; Ann's five are too short for a tablet to keep, and Cy has no PIN.
    expect(r.offline.entries.map((e) => e.id).sort()).toEqual([ids.bob, ids.dee].sort());
    expect(r.offline.validUntil).toBeGreaterThan(Date.now() + 47 * 3_600_000);
    entry = r.offline.entries.find((e) => e.id === ids.dee)!;
    const verifier = verifierOf("582604", entry);
    expect(entry.check).toBe(createHash("sha256").update(verifier).digest("base64"));
    expect(JSON.stringify(r)).not.toContain(verifier.toString("base64"));
    expect(verifierOf("582605", entry).equals(verifier)).toBe(false);
  });

  it("is told to change a short PIN, because offline use needs 6 digits", async () => {
    await alone.call("/my/pin", alone.cook, "PUT", { pin: "2847" });
    expect(await json(await punch(k.cookie, { staffId: ids.ann, pin: "2847", action: "in", eventId: "short-pin-0001" }))).toMatchObject({
      ok: true,
      shortPin: true,
    });
    await punch(k.cookie, { staffId: ids.ann, pin: "2847", action: "out" });
    for (const short of ["9041", "90413"]) {
      const refused = await raw("/clock/change-pin", k.cookie, "POST", { staffId: ids.ann, pin: "2847", newPin: short });
      expect(await json(refused)).toMatchObject({ field: "pin", error: expect.stringContaining("needs 6 digits") });
    }
    expect(await json(await raw("/clock/change-pin", k.cookie, "POST", { staffId: ids.ann, pin: "2847", newPin: "904137" }))).toEqual({
      ok: true,
    });
    // Five digits still work at a screen that needs a connection, and are asked to be changed here.
    await alone.call("/my/pin", alone.cook, "PUT", { pin: "90413" });
    expect(await json(await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "in", eventId: "short-pin-0002" }))).toMatchObject({
      ok: true,
      shortPin: true,
    });
    await punch(k.cookie, { staffId: ids.ann, pin: "90413", action: "out" });
    await alone.call("/my/pin", alone.cook, "PUT", { pin: "904137" });
  });

  it("saves queued punches with the moment they were made, and refuses any that were edited, invented or are too old", async () => {
    const r = await json<{ offline: { entries: (typeof entry)[] } }>(await raw("/clock/people?offline=1", k.cookie));
    entry = r.offline.entries.find((e) => e.id === ids.dee)!;
    const key = verifierOf("582604", entry);
    const t1 = Date.now() - 5 * 3_600_000;
    const p1 = { eventId: "queued-in-0001", staffId: ids.dee!, action: "in", at: t1 };
    const p2 = { eventId: "queued-out-0002", staffId: ids.dee!, action: "out", at: t1 + 4 * 3_600_000 };
    const edited = { eventId: "queued-in-0003", staffId: ids.dee!, action: "in", at: t1 - 1000 };
    const invented = { eventId: "queued-in-0004", staffId: ids.bob!, action: "in", at: t1 };
    const old = { eventId: "queued-in-0005", staffId: ids.dee!, action: "in", at: Date.now() - 80 * 3_600_000 };
    const future = { eventId: "queued-in-0006", staffId: ids.dee!, action: "in", at: Date.now() + 3_600_000 };
    const res = await raw("/clock/sync", k.cookie, "POST", {
      punches: [
        // Sent in the wrong order on purpose: the server puts them in order of time.
        { ...p2, sig: sign(key, p2) },
        { ...p1, sig: sign(key, p1) },
        { ...edited, sig: sign(key, { ...edited, at: edited.at + 1 }) },
        { ...invented, sig: sign(key, invented) },
        { ...old, sig: sign(key, old) },
        { ...future, sig: sign(key, future) },
      ],
    });
    expect(res.status).toBe(200);
    const { results } = await json<{ results: { eventId: string; state: string; message?: string }[] }>(res);
    const by = Object.fromEntries(results.map((x) => [x.eventId, x]));
    expect(by["queued-in-0001"]!.state).toBe("done");
    expect(by["queued-out-0002"]!.state).toBe("done");
    expect(by["queued-in-0003"]).toMatchObject({ state: "refused", message: expect.stringContaining("PIN") });
    expect(by["queued-in-0004"]!.state).toBe("refused");
    expect(by["queued-in-0005"]!.message).toMatch(/too long ago/);
    expect(by["queued-in-0006"]!.message).toMatch(/future/);
    const ev = await withCompany(alone.db, alone.companyId, (s) =>
      s
        .selectFrom("events")
        .select(["at", "recorded_at", "payload"])
        .where("id", "in", ["queued-in-0001", "queued-out-0002"])
        .orderBy("at")
        .execute(),
    );
    expect(ev.map((e) => Number(e.at))).toEqual([p1.at, p2.at]);
    expect(Number(ev[0]!.recorded_at)).toBeGreaterThan(p1.at + 4 * 3_600_000);
    expect(JSON.parse(ev[0]!.payload)).toMatchObject({ queued: true, source: "kiosk" });
    // Sending the same queue again records nothing twice.
    const again = await json<{ results: { state: string }[] }>(
      await raw("/clock/sync", k.cookie, "POST", { punches: [{ ...p1, sig: sign(key, p1) }] }),
    );
    expect(again.results).toEqual([{ eventId: "queued-in-0001", state: "done" }]);
    expect(
      await withCompany(alone.db, alone.companyId, (s) => s.selectFrom("events").select("id").where("id", "=", "queued-in-0001").execute()),
    ).toHaveLength(1);
  });

  it("refuses a punch signed with a PIN that was changed since, so the tablet's old copy cannot go on", async () => {
    const r = await json<{ offline: { entries: (typeof entry)[] } }>(await raw("/clock/people?offline=1", k.cookie));
    const oldKey = verifierOf(
      "904137",
      r.offline.entries.find((e) => e.id === ids.ann)!,
    );
    await alone.call("/my/pin", alone.cook, "PUT", { pin: "629148" });
    const p = { eventId: "queued-in-0007", staffId: ids.ann!, action: "in", at: Date.now() - 3_600_000 };
    const out = await json<{ results: { state: string; message: string }[] }>(
      await raw("/clock/sync", k.cookie, "POST", { punches: [{ ...p, sig: sign(oldKey, p) }] }),
    );
    expect(out.results[0]).toMatchObject({ state: "refused", message: expect.stringContaining("PIN was changed") });
    expect(JSON.stringify(await json(await alone.call("/security-log", alone.owner)))).toContain("kiosk.punch_refused");
  });

  it("is refused by a screen that has offline use switched off", async () => {
    const off = await pairedKiosk({ offline: false }, "Online only");
    expect((await raw("/clock/sync", off.cookie, "POST", { punches: [] })).status).toBe(403);
    expect((await json(await raw("/clock/people?offline=1", off.cookie))).offline).toBeNull();
  });
});
