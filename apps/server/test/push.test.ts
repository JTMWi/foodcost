import { createECDH, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordLastRun } from "@foodcost/backup";
import { withCompany } from "@foodcost/db";
import { momentOf } from "@foodcost/roster";
import { createPusher, makePushKeys, queuePush, type PushRequest } from "@foodcost/push";
import { APP_ONLY } from "../src/api-v1.ts";
import { appOfPath } from "../src/app-routes.ts";
import { behindTheDoor } from "../src/backoffice-routes.ts";
import { pushSetup } from "../src/push-keys.ts";
import { queueAllergenPushes, queueOrderDuePushes, queueQuoteAnswerPushes } from "../src/kitchen-pushes.ts";
import { queueTimedPushes, sendDuePushes } from "../src/push-service.ts";
import { parseSettings } from "../src/settings-file.ts";
import { install, PASSWORD, type Install } from "./shift-install.ts";

/* Web push over the routes (ADR 0033): the business switch, a person's own phones, the test, the queue. Encryption is tested in packages/push. */
let alone: Install;
let bare: Install;
let kitchen: Install;
const posted: PushRequest[] = [];
/** What the pretend push service answers per address; 201 when nothing is said. */
const answers = new Map<string, number>();
const keys = makePushKeys();
const pusher = createPusher({ ...keys, subject: "https://food.example.com" }, async (req) => {
  posted.push(req);
  return { status: answers.get(req.endpoint) ?? 201, text: "" };
});
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const log = () => {};
function phone(name: string, app = "shifts", label = "Chrome on Android") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
    app,
    label,
  };
}
const outbox = () =>
  withCompany(alone.db, alone.companyId, (s) =>
    s.selectFrom("push_outbox").select(["user_id", "status", "attempts", "last_error"]).orderBy("created_at").orderBy("key").execute(),
  );

beforeAll(async () => {
  alone = await install("shifts", undefined, undefined, undefined, pusher);
  bare = await install("shifts");
  kitchen = await install(undefined, undefined, undefined, undefined, pusher);
}, 60_000);
afterAll(async () => {
  await alone.db.close();
  await bare.db.close();
  await kitchen.db.close();
});

describe("the push routes", () => {
  it("are shared by every app, stay out of the API, and the business switch is behind the back office door", () => {
    for (const p of [
      "/push",
      "/push/choices",
      "/push/devices",
      "/push/devices/x",
      "/push/forget",
      "/push/here",
      "/push/test",
      "/push/settings",
    ]) {
      expect(appOfPath(p), p).toBeNull();
      expect(APP_ONLY.test(p), p).toBe(true);
    }
    expect(behindTheDoor("PUT", "/api/kitchen/push/settings")).toBe(true);
    expect(behindTheDoor("POST", "/api/kitchen/push/devices")).toBe(false);
  });

  it("say when the server can't send, and switch nothing on there", async () => {
    const { call, owner, cook } = bare;
    expect(await json(await call("/push", cook))).toEqual({ available: false, businessOn: false, publicKey: null, devices: [] });
    const on = await call("/push/settings", owner, "PUT", { enabled: true });
    expect(on.status).toBe(400);
    expect((await json(on)).error).toMatch(/only allow them when the app is opened at an https address/);
    expect((await call("/push/devices", cook, "POST", phone("x"))).status).toBe(400);
    expect((await call("/push/test", cook, "POST")).status).toBe(400);
    // Switching off always works.
    expect((await call("/push/settings", owner, "PUT", { enabled: false })).status).toBe(200);
  });

  it("let an owner or admin switch push on for the business, nobody else", async () => {
    const { call, owner, manager, cook } = alone;
    for (const who of [manager, cook]) {
      expect((await call("/push/settings", who)).status).toBe(403);
      expect((await call("/push/settings", who, "PUT", { enabled: true })).status).toBe(403);
    }
    expect(await json(await call("/push/settings", owner))).toEqual({
      available: true,
      enabled: false,
      taskLateMinutes: null,
      people: 0,
      devices: 0,
      queued: 0,
      sentLately: 0,
      failedLately: 0,
      kinds: [],
      failures: [],
    });
    // Off for the business: nobody can switch a phone on.
    const early = await call("/push/devices", cook, "POST", phone("cook-1"));
    expect(early.status).toBe(400);
    expect((await json(early)).error).toMatch(/switched off for this business/);
    expect((await call("/push/settings", owner, "PUT", { enabled: "yes" })).status).toBe(400);
    expect(await json(await call("/push/settings", owner, "PUT", { enabled: true }))).toEqual({ enabled: true, taskLateMinutes: 15 });
    expect(await json(await call("/push", cook))).toEqual({ available: true, businessOn: true, publicKey: keys.publicKey, devices: [] });
  });

  it("keep each person's phones to themselves and never send an address back", async () => {
    const { call, cook, manager } = alone;
    const added = await call("/push/devices", cook, "POST", phone("cook-1"));
    expect(added.status).toBe(201);
    const { device } = await json<{ device: { id: string } }>(added);
    expect(device).toEqual({ id: device.id, app: "shifts", label: "Chrome on Android", createdAt: expect.any(Number), lastOkAt: null });
    await call("/push/devices", manager, "POST", phone("manager-1", "web", "Safari on iPhone"));
    const mine = await call("/push", cook);
    const text = await mine.clone().text();
    expect(text).not.toContain("fcm.googleapis.com");
    expect(text).not.toContain("p256dh");
    expect((await json(mine)).devices).toEqual([device]);
    // A browser asks which row it is by naming its own address; somebody else's address is nobody's.
    const mineIs = (who: string, name: string) =>
      call("/push/here", who, "POST", { endpoint: `https://fcm.googleapis.com/fcm/send/${name}` });
    expect(await json(await mineIs(cook, "cook-1"))).toEqual({ id: device.id });
    expect(await json(await mineIs(manager, "cook-1"))).toEqual({ id: null });
    expect(await json(await mineIs(cook, "never"))).toEqual({ id: null });
    // Someone else's phone is not there to take off.
    expect((await call(`/push/devices/${device.id}`, manager, "DELETE")).status).toBe(404);
    // What is not a subscription is refused with words, a wrong shape with a 400.
    const elsewhere = await call("/push/devices", cook, "POST", { ...phone("x"), endpoint: "https://192.168.1.5/push" });
    expect(elsewhere.status).toBe(400);
    expect((await json(elsewhere)).error).toMatch(/not one this server knows/);
    expect((await call("/push/devices", cook, "POST", { ...phone("x"), keys: "abc" })).status).toBe(400);
  });

  it("keep what each person wants to hear about, per kind, for the phone and for mail, to that person", async () => {
    const { call, cook, manager } = alone;
    const mail = { published: true, timeoff: true, swap: true };
    const all = {
      ...mail,
      asks: true,
      task: true,
      tasklate: true,
      notclocked: true,
      backup: true,
      orderdue: true,
      allergen: true,
      quote: true,
      news: true,
      rentdue: true,
      foodsafety: true,
    };
    // A cook is asked nothing as a planner, so that box is not offered; a manager plans the roster and gets it.
    // A task given is offered only once the business uses tasks.
    const before = await json(await call("/push/choices", cook));
    expect(before.offered).toEqual({ push: ["published", "timeoff", "swap", "news"], mail: ["published", "timeoff", "swap"] });
    expect((await call("/apps", alone.owner, "PUT", { tasks: true })).status).toBe(200);
    const forCook = { push: ["published", "timeoff", "swap", "task", "tasklate", "news"], mail: ["published", "timeoff", "swap"] };
    // A manager plans the roster and corrects the clock.
    const forManager = {
      push: ["published", "timeoff", "swap", "asks", "task", "tasklate", "notclocked", "news"],
      mail: ["published", "timeoff", "swap"],
    };
    expect(await json(await call("/push/choices", cook))).toEqual({ choices: { push: all, mail }, offered: forCook, reminder: 0 });
    expect(await json(await call("/push/choices", cook, "PUT", { push: { swap: false }, mail: { published: false } }))).toEqual({
      choices: { push: { ...all, swap: false }, mail: { ...mail, published: false } },
      offered: forCook,
      reminder: 0,
    });
    // A later save of one box leaves the others as they were, and nobody else's change.
    expect((await json(await call("/push/choices", cook, "PUT", { push: { swap: true, task: false } }))).choices).toEqual({
      push: { ...all, task: false },
      mail: { ...mail, published: false },
    });
    await call("/push/choices", cook, "PUT", { push: { task: true } });
    expect(await json(await call("/push/choices", manager))).toEqual({ choices: { push: all, mail }, offered: forManager, reminder: 0 });
    // The reminder before a shift: off until picked, the person's own, and only 30, 60 or 120 minutes.
    expect((await json(await call("/push/choices", cook, "PUT", { reminder: 60 }))).reminder).toBe(60);
    expect((await json(await call("/push/choices", cook, "PUT", { push: { swap: true } }))).reminder).toBe(60);
    expect((await json(await call("/push/choices", manager))).reminder).toBe(0);
    const odd = await call("/push/choices", cook, "PUT", { reminder: 45 });
    expect(odd.status).toBe(400);
    expect((await json(odd)).error).toBe("Choose no reminder, or 30 minutes, 1 hour or 2 hours before.");
    expect((await json(await call("/push/choices", cook, "PUT", { reminder: 0 }))).reminder).toBe(0);
    const wrong = await call("/push/choices", cook, "PUT", { push: { swap: "no" } });
    expect(wrong.status).toBe(400);
    expect((await json(wrong)).error).toBe("Choose on or off.");
    expect((await call("/push/choices", cook, "PUT", { push: "all" })).status).toBe(400);
    // A kind nobody knows is not kept.
    await call("/push/choices", cook, "PUT", { push: { prices: false }, mail: { published: true } });
    const kept = await withCompany(alone.db, alone.companyId, (s) =>
      s.selectFrom("person_settings").select("value").where("key", "=", "notify.off").execute(),
    );
    expect(kept).toEqual([]);
  });

  it("tell the planners with a phone when someone asks for days off: found from the memberships, never the asker", async () => {
    const { call, cook, owner, userIds } = alone;
    // The cook's login is Ann Peeters on the staff list. The manager has a phone (above), the owner has none.
    expect((await call("/people", owner, "POST", { name: "Ann Peeters", userId: userIds.cook })).status).toBeLessThan(300);
    const asked = await call("/my/time-off", cook, "POST", { from: "2027-02-01", to: "2027-02-02", note: "Wedding" });
    expect(asked.status).toBe(201);
    const rows = await withCompany(alone.db, alone.companyId, (s) =>
      s.selectFrom("push_outbox").select(["user_id", "kind", "title", "body", "url"]).where("kind", "=", "asks").execute(),
    );
    expect(rows).toEqual([
      {
        user_id: userIds.manager,
        kind: "asks",
        title: "Days off asked",
        body: "Ann asks for days off. Mon 1 Feb to Tue 2 Feb.",
        url: "/shifts/#roster/asks",
      },
    ]);
    // Out of the queue again, so the tests below count what they queue themselves.
    await withCompany(alone.db, alone.companyId, (s) => s.deleteFrom("push_outbox").where("kind", "=", "asks").execute());
  });

  it("queue what follows the clock once a minute: the reminder a person picked, for a business with notifications on", async () => {
    const { call, cook, owner, manager, userIds } = alone;
    const site = (await json<{ id: string; timeZone?: string }[]>(await call("/sites", owner)))[0]!;
    const people = await json<{ people: { id: string; name: string }[] }>(await call("/people", owner));
    const ann = people.people.find((p) => p.name === "Ann Peeters")!;
    // Ann Peeters (the cook's login) works on Monday 4 January 2027 from 09:00, and was told.
    const made = await call("/shifts", manager, "POST", {
      siteId: site.id,
      day: "2027-01-04",
      staffId: ann.id,
      start: "09:00",
      end: "17:00",
    });
    expect(made.status).toBeLessThan(300);
    expect((await call("/roster/publish", manager, "POST", { siteId: site.id, from: "2027-01-04", to: "2027-01-04" })).status).toBe(200);
    const zone = (
      await withCompany(alone.db, alone.companyId, (s) =>
        s.selectFrom("sites").select("time_zone").where("id", "=", site.id).executeTakeFirstOrThrow(),
      )
    ).time_zone;
    const start = momentOf("2027-01-04", 9 * 60, zone);
    const reminders = () =>
      withCompany(alone.db, alone.companyId, (s) =>
        s.selectFrom("push_outbox").select(["user_id", "body"]).where("kind", "=", "reminder").execute(),
      );
    // Nobody picked a reminder: nothing, also half an hour before the shift.
    expect(await queueTimedPushes(alone.db, "shifts", start - 30 * 60_000)).toBe(0);
    await call("/push/choices", cook, "PUT", { reminder: 30 });
    expect(await queueTimedPushes(alone.db, "shifts", start - 31 * 60_000)).toBe(0);
    expect(await queueTimedPushes(alone.db, "shifts", start - 30 * 60_000)).toBe(1);
    expect(await reminders()).toEqual([{ user_id: userIds.cook, body: "Your shift starts in 30 minutes." }]);
    expect(await queueTimedPushes(alone.db, "shifts", start - 29 * 60_000)).toBe(0);
    // The business without notifications on is never asked.
    expect(await queueTimedPushes(bare.db, "shifts", start - 30 * 60_000)).toBe(0);
    // How long after its time a task counts as late is the business's choice, kept with the switch.
    expect(await json(await call("/push/settings", owner, "PUT", { taskLateMinutes: 45 }))).toEqual({ enabled: true, taskLateMinutes: 45 });
    expect((await json(await call("/push/settings", owner))).taskLateMinutes).toBe(45);
    expect((await call("/push/settings", owner, "PUT", { taskLateMinutes: 1000 })).status).toBe(400);
    expect((await call("/push/settings", manager, "PUT", { taskLateMinutes: 10 })).status).toBe(403);
    await call("/push/choices", cook, "PUT", { reminder: 0 });
    await withCompany(alone.db, alone.companyId, (s) =>
      s.deleteFrom("push_outbox").where("kind", "in", ["reminder", "published"]).execute(),
    );
  });

  it("tell the owners a nightly backup failed once its tries are over, and who is offered the kinds of the food costing side", async () => {
    const { call, owner, cook, manager, userIds } = alone;
    expect((await call("/push/devices", owner, "POST", phone("owner-1", "web", "Chrome on Windows"))).status).toBe(201);
    const offered = async (who: string) => (await json<{ offered: { push: string[] } }>(await call("/push/choices", who))).offered.push;
    expect(await offered(owner)).toEqual(expect.arrayContaining(["backup"]));
    for (const who of [cook, manager]) expect(await offered(who)).not.toContain("backup");
    const night = Date.parse("2027-03-01T02:00:00Z");
    const failed = { at: night, ok: false, file: "", error: "disk full", copies: [] };
    await withCompany(alone.db, alone.companyId, (s) => recordLastRun(s, failed));
    // The note is rewritten at every try, and the next one follows after 15 minutes: nothing before 20 minutes after it.
    expect(await queueTimedPushes(alone.db, "shifts", night + 19 * 60_000)).toBe(0);
    expect(await queueTimedPushes(alone.db, "shifts", night + 21 * 60_000)).toBe(1);
    // Told once, however often the minute comes round.
    expect(await queueTimedPushes(alone.db, "shifts", night + 22 * 60_000)).toBe(0);
    const rows = () =>
      withCompany(alone.db, alone.companyId, (s) =>
        s.selectFrom("push_outbox").select(["user_id", "title", "body", "url"]).where("kind", "=", "backup").execute(),
      );
    expect(await rows()).toEqual([
      {
        user_id: userIds.owner,
        title: "Backup failed",
        body: "The nightly backup could not be made. Open the back office, Backups, to see why.",
        url: "/admin/#backups",
      },
    ]);
    // A backup that was made but not copied everywhere is told at once; the words never name the place or the reason.
    const copied = { at: night + 86_400_000, ok: true, file: "x", error: "", copies: [{ id: "c1", name: "Our NAS", ok: false }] };
    await withCompany(alone.db, alone.companyId, (s) => recordLastRun(s, copied));
    expect(await queueTimedPushes(alone.db, "shifts", copied.at + 60_000)).toBe(1);
    expect(JSON.stringify(await rows())).not.toMatch(/NAS|disk full/);
    await withCompany(alone.db, alone.companyId, (s) => s.deleteFrom("push_outbox").where("kind", "=", "backup").execute());
  });

  it("tell the people who set orders up that an order has to go out today, with the delivery day and never the supplier", async () => {
    const { call, owner, userIds, db, companyId } = kitchen;
    expect((await call("/push/settings", owner, "PUT", { enabled: true })).status).toBe(200);
    expect((await call("/push/devices", owner, "POST", phone("kitchen-owner", "web"))).status).toBe(201);
    const vendor = await call("/vendors", owner, "POST", { name: "Groothandel Secret" });
    expect(vendor.status).toBeLessThan(300);
    const vendorId = (await json<{ id: string }>(vendor)).id;
    const rice = (await json<{ id: string }>(await call("/ingredients", owner, "POST", { name: "Rice", vendorId }))).id;
    await call("/stock/orders", owner, "POST", { vendorId, lines: [{ ingredientId: rice, packs: 1, packQty: 5, packUnit: "kg" }] });
    // Order on the delivery day itself, any time: the deadline is the end of today, and it is told from sixteen hours before.
    await call(`/vendors/${vendorId}`, owner, "PATCH", { orderDaysBefore: 0 });
    const list = (await json<{ kitchen: { orderBy: { at: number }[] } }>(await call("/home?hours=24", owner))).kitchen.orderBy;
    const at = list[0]!.at;
    const run = (now: number) => withCompany(db, companyId, (s) => queueOrderDuePushes(s, [userIds.owner!], now));
    expect(await run(at - 17 * 3_600_000)).toBe(0);
    expect(await run(at - 16 * 3_600_000 + 60_000)).toBe(1);
    expect(await run(at - 16 * 3_600_000 + 120_000)).toBe(0);
    expect(await run(at - 3_600_000)).toBe(0);
    const rows = await withCompany(db, companyId, (s) =>
      s.selectFrom("push_outbox").select(["title", "body", "url"]).where("kind", "=", "orderdue").execute(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "An order is due", url: "/inventory/#orders" });
    expect(rows[0]!.body).toMatch(/^An order for the delivery of \w{3} \d+ \w{3} has to go out today\.$/);
    expect(JSON.stringify(rows)).not.toMatch(/Groothandel|Secret|Rice/);
    await withCompany(db, companyId, (s) => s.deleteFrom("push_outbox").where("kind", "=", "orderdue").execute());
  });

  it("tell the people who send quotes that a customer answered: yes or no, once, and nothing about the customer or the money", async () => {
    const { userIds, db, companyId } = kitchen;
    const at = Date.parse("2027-03-03T09:00:00Z");
    const run = (answer: "accepted" | "declined") =>
      withCompany(db, companyId, (s) => queueQuoteAnswerPushes(s, [userIds.owner!], "quote-1", answer, at));
    expect(await run("accepted")).toBe(1);
    expect(await run("accepted")).toBe(0);
    const rows = await withCompany(db, companyId, (s) =>
      s.selectFrom("push_outbox").select(["title", "body", "url"]).where("kind", "=", "quote").execute(),
    );
    expect(rows).toEqual([{ title: "Quote answered", body: "A customer accepted a quote.", url: "/admin/#quotes" }]);
    await withCompany(db, companyId, (s) => s.deleteFrom("push_outbox").where("kind", "=", "quote").execute());
  });

  it("tell the people who confirm allergens how many ingredients need a second look: a count and nothing else", async () => {
    const { owner, userIds } = alone;
    expect(owner).toBeTruthy();
    const at = Date.parse("2027-03-02T03:00:00Z");
    const done = await withCompany(alone.db, alone.companyId, async (s) => [
      await queueAllergenPushes(s, [userIds.owner!], 1, at),
      await queueAllergenPushes(s, [userIds.owner!], 0, at),
      await queueAllergenPushes(s, [userIds.owner!], 3, at + 1),
    ]);
    expect(done).toEqual([1, 0, 1]);
    const rows = await withCompany(alone.db, alone.companyId, (s) =>
      s.selectFrom("push_outbox").select(["body", "url"]).where("kind", "=", "allergen").orderBy("created_at").execute(),
    );
    expect(rows).toEqual([
      { body: "1 ingredient needs a second look at its allergens.", url: "/#recipes/allergens" },
      { body: "3 ingredients need a second look at their allergens.", url: "/#recipes/allergens" },
    ]);
    await withCompany(alone.db, alone.companyId, (s) => s.deleteFrom("push_outbox").where("kind", "=", "allergen").execute());
  });

  it("send a test to the asker's own phones only, open the app it was switched on in, and wait between two tests", async () => {
    const { call, cook, manager, viewer } = alone;
    posted.length = 0;
    expect(await json(await call("/push/test", manager, "POST"))).toEqual({ phones: 1, sent: 1, problems: [] });
    expect(posted.map((p) => p.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/manager-1"]);
    const again = await call("/push/test", manager, "POST");
    expect(again.status).toBe(429);
    expect((await json(again)).error).toBe("Wait 10 seconds between two tests.");
    // Someone with no phone switched on is told so.
    const none = await call("/push/test", viewer, "POST");
    expect(none.status).toBe(400);
    expect((await json(none)).error).toMatch(/no phone or browser switched on yet/);
    expect(await json(await call("/push/test", cook, "POST"))).toMatchObject({ phones: 1, sent: 1 });
    expect((await json(await call("/push", cook))).devices[0].lastOkAt).toEqual(expect.any(Number));
  });

  it("forget a phone that is gone, and the one a person signs out on", async () => {
    const { call, cook } = alone;
    const second = phone("cook-2");
    await call("/push/devices", cook, "POST", second);
    answers.set(second.endpoint, 410);
    // Another person, so the wait between two tests of one person is not in the way.
    await withCompany(alone.db, alone.companyId, (s) =>
      queuePush(s, { userId: alone.userIds.cook!, kind: "test", key: "gone-1", title: "Shifty", body: "Hello", url: "/shifts/" }),
    );
    expect(await sendDuePushes(alone.db, pusher, log)).toEqual({ sent: 1, retry: 0, failed: 0 });
    expect((await json(await call("/push", cook))).devices.map((d: { label: string }) => d.label)).toHaveLength(1);
    // Signing out: the browser names its own address. Somebody else's address, or none, changes nothing.
    expect(
      await json(await call("/push/forget", alone.manager, "POST", { endpoint: "https://fcm.googleapis.com/fcm/send/cook-1" })),
    ).toEqual({
      removed: false,
    });
    expect(await json(await call("/push/forget", cook, "POST", { endpoint: 42 }))).toEqual({ removed: false });
    expect(await json(await call("/push/forget", cook, "POST", { endpoint: "https://fcm.googleapis.com/fcm/send/cook-1" }))).toEqual({
      removed: true,
    });
    expect((await json(await call("/push", cook))).devices).toEqual([]);
  });
});

describe("the queue", () => {
  it("tries a push no phone took again, gives up after three tries, and never logs an address", async () => {
    const { call, cook } = alone;
    const p = phone("cook-3");
    await call("/push/devices", cook, "POST", p);
    answers.set(p.endpoint, 500);
    const NOW = Date.now();
    const MIN = 60_000;
    await withCompany(alone.db, alone.companyId, (s) =>
      queuePush(
        s,
        {
          userId: alone.userIds.cook!,
          kind: "roster.published",
          key: "fail-1",
          title: "Shifty",
          body: "Your roster changed",
          url: "/shifts/#mine",
        },
        NOW,
      ),
    );
    const lines: string[] = [];
    const keep = (_: string, detail?: unknown) => lines.push(String(detail));
    expect(await sendDuePushes(alone.db, pusher, keep, NOW)).toEqual({ sent: 0, retry: 1, failed: 0 });
    expect(await sendDuePushes(alone.db, pusher, keep, NOW + MIN)).toEqual({ sent: 0, retry: 0, failed: 0 });
    expect(await sendDuePushes(alone.db, pusher, keep, Date.now() + 3 * MIN)).toEqual({ sent: 0, retry: 1, failed: 0 });
    expect(await sendDuePushes(alone.db, pusher, keep, Date.now() + 20 * MIN)).toEqual({ sent: 0, retry: 0, failed: 1 });
    expect((await outbox()).at(-1)).toEqual({
      user_id: alone.userIds.cook,
      status: "failed",
      attempts: 3,
      last_error: "The push service answered 500",
    });
    expect(lines.join("\n")).not.toContain("fcm.googleapis.com");
    answers.delete(p.endpoint);
  });

  it("sends nothing to someone taken off the team, and forgets their phones", async () => {
    const { call, owner, help } = alone;
    await call("/push/devices", help, "POST", phone("help-0"));
    await withCompany(alone.db, alone.companyId, (s) =>
      queuePush(s, { userId: alone.userIds.kitchen_help!, kind: "test", key: "left-1", title: "Shifty", body: "Hello", url: "/shifts/" }),
    );
    // Not yet taken off the team, but no longer a member when the push is due: nothing goes out and the phone is forgotten.
    const gone = "nobody-here";
    await call("/push/devices", help, "POST", phone("help-1"));
    await withCompany(alone.db, alone.companyId, async (s) => {
      await s.updateTable("push_subscriptions").set({ user_id: gone }).where("user_id", "=", alone.userIds.kitchen_help!).execute();
      await s.updateTable("push_outbox").set({ user_id: gone }).where("key", "=", "left-1").execute();
    });
    posted.length = 0;
    await sendDuePushes(alone.db, pusher, log);
    expect(posted).toEqual([]);
    expect(
      await withCompany(alone.db, alone.companyId, (s) =>
        s.selectFrom("push_subscriptions").select("id").where("user_id", "=", gone).execute(),
      ),
    ).toEqual([]);
    expect((await outbox()).find((r) => r.user_id === gone)).toMatchObject({ status: "nobody" });
    // Taken off the team (the password again first): their phones go at once.
    await call("/push/devices", help, "POST", phone("help-2"));
    expect((await call("/confirm-password", owner, "POST", { password: PASSWORD })).status).toBe(200);
    const team = await json<{ members: { id: string; userId: string }[] }>(await call("/team", owner));
    const row = team.members.find((m) => m.userId === alone.userIds.kitchen_help)!;
    expect((await call(`/team/members/${row.id}`, owner, "DELETE")).status).toBe(200);
    expect(
      await withCompany(alone.db, alone.companyId, (s) =>
        s.selectFrom("push_subscriptions").select("id").where("user_id", "=", alone.userIds.kitchen_help!).execute(),
      ),
    ).toEqual([]);
  });
});

describe("the key pair at the first start", () => {
  const file = join(mkdtempSync(join(tmpdir(), "fc-push-")), "foodcost.env");
  it("is made once on an https address, kept in the settings file for the server's user only, and used from then on", () => {
    writeFileSync(file, "BETTER_AUTH_SECRET=abc\n");
    const env: Record<string, string | undefined> = { BASE_URL: "https://food.example.com" };
    const first = pushSetup(env, file, log)!;
    expect(first.subject).toBe("https://food.example.com");
    const kept = parseSettings(readFileSync(file, "utf8"));
    expect(kept).toEqual({ BETTER_AUTH_SECRET: "abc", VAPID_PUBLIC_KEY: first.publicKey, VAPID_PRIVATE_KEY: first.privateKey });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // The next start reads the same pair (main.ts merges the file into the settings).
    expect(pushSetup({ BASE_URL: "https://food.example.com", ...kept }, file, log)).toEqual(first);
    expect(parseSettings(readFileSync(file, "utf8"))).toEqual(kept);
  });
  it("makes nothing on plain http, and says what to do with a broken pair", () => {
    const other = join(mkdtempSync(join(tmpdir(), "fc-push-")), "foodcost.env");
    expect(pushSetup({ BASE_URL: "http://192.168.1.10:8081" }, other, log)).toBeNull();
    expect(() => readFileSync(other)).toThrow();
    expect(() => pushSetup({ BASE_URL: "https://food.example.com", VAPID_PUBLIC_KEY: "x", VAPID_PRIVATE_KEY: "y" }, other, log)).toThrow(
      /Take both lines out/,
    );
  });
});
