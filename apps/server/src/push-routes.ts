import type { Context, Hono } from "hono";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, type CompanyScope } from "@foodcost/db";
import { getAllergenDisplay } from "@foodcost/kitchen";
import {
  addSubscription,
  deviceOfEndpoint,
  getReminder,
  kindsOf,
  listDevices,
  notifyChoices,
  pushFigures,
  pushOn,
  removeDevice,
  setNotifyChoices,
  setPushOn,
  setReminder,
  type NewSubscription,
  type NotifyKind,
} from "@foodcost/push";
import { setTaskLateMinutes, taskLateMinutes } from "@foodcost/tasks";
import { pushToPerson } from "./push-service.ts";
import { type Env, type Kit } from "./route-kit.ts";

const NOT_HERE =
  "This server can't send notifications: browsers only allow them when the app is opened at an https address. Whoever runs the server puts it behind a certificate and sets BASE_URL to the https address.";
/** A person may ask for a test once in this many seconds. */
const TEST_EVERY_S = 10;

/**
 * Web push (ADR 0033). An owner or admin (`settings write`) switches it on for the business; each person then
 * switches it on per phone and sees only their own phones, found from the login and never from an id in the request.
 * The address of a phone is never sent back. Shared by every app, and kept out of `/api/v1`.
 */
export function pushRoutes(app: Hono<Env>, k: Kit, startApp: StartApp) {
  const { allowed, refuse, run, body, log } = k;
  const lastTest = new Map<string, number>();

  /** What the notifications card needs: whether it can work here, the key to subscribe with, and the person's own phones. */
  app.get("/push", async (c) => {
    const { on, devices } = await run(c, async (s) => ({ on: await pushOn(s), devices: await listDevices(s, c.get("member").userId) }));
    return c.json({ available: k.pusher !== null, businessOn: on, publicKey: k.pusher?.publicKey ?? null, devices });
  });
  /**
   * What the person wants to hear about, per kind, on the phone and by mail (the mail card reads it here too). Theirs
   * alone: found from the login, and it only ever switches their own messages.
   */
  /**
   * The kinds worth a tick box for this person: what planners are asked only for someone who plans the roster, a
   * task given only while the business uses tasks. It only shortens the list; a kind left out is never sent anyway.
   */
  const offered = async (c: Context<Env>, s: CompanyScope) => {
    const apps = await getCompanyApps(s, startApp);
    const allergensOn = apps.kitchen && allowed(c, "allergen", "confirm") ? await getAllergenDisplay(s) : false;
    const fits = (kind: NotifyKind) =>
      kind === "asks"
        ? allowed(c, "roster", "write")
        : kind === "notclocked"
          ? allowed(c, "clock", "correct")
          : kind === "task" || kind === "tasklate"
            ? apps.tasks
            : kind === "backup"
              ? allowed(c, "settings", "write") && allowed(c, "hr", "write")
              : kind === "orderdue"
                ? apps.stock && allowed(c, "stock", "setup")
                : kind === "quote"
                  ? apps.quotes && allowed(c, "quote", "send")
                  : kind === "allergen"
                    ? allergensOn
                    : kind === "news"
                      ? apps.shifts
                      : kind === "rentdue"
                        ? apps.rental && allowed(c, "rental", "write")
                        : kind === "foodsafety"
                          ? apps.stock && apps.foodsafety && allowed(c, "foodsafety", "write")
                          : true;
    return { push: kindsOf("push").filter(fits), mail: kindsOf("mail").filter(fits) };
  };
  app.get("/push/choices", async (c) =>
    c.json(
      await run(c, async (s) => ({
        choices: await notifyChoices(s, c.get("member").userId),
        offered: await offered(c, s),
        reminder: await getReminder(s, c.get("member").userId),
      })),
    ),
  );
  /** `reminder`: how many minutes before a shift the person wants a reminder (0 = none); left out, it stays as it is. */
  app.put("/push/choices", async (c) => {
    const input = await body<{ push?: unknown; mail?: unknown; reminder?: unknown }>(c);
    const userId = c.get("member").userId;
    return c.json(
      await run(c, async (s) => ({
        choices: await setNotifyChoices(s, userId, input),
        offered: await offered(c, s),
        reminder: input.reminder === undefined ? await getReminder(s, userId) : await setReminder(s, userId, input.reminder),
      })),
    );
  });
  app.post("/push/devices", async (c) => {
    const input = await body<NewSubscription>(c);
    if (!k.pusher) throw new InputError(NOT_HERE);
    const device = await run(c, async (s) => {
      if (!(await pushOn(s)))
        throw new InputError("Notifications are switched off for this business. An owner or admin switches them on in the back office.");
      return addSubscription(s, c.get("member").userId, input);
    });
    await log(c, "push.device_added", { app: device.app, label: device.label });
    return c.json({ device }, 201);
  });
  app.delete("/push/devices/:id", async (c) => {
    const removed = await run(c, (s) => removeDevice(s, c.get("member").userId, c.req.param("id")));
    if (!removed) return c.json({ error: "That phone is not on your list (any more)." }, 404);
    await log(c, "push.device_removed");
    return c.json({ ok: true });
  });
  /** Which of the person's phones this browser is: it names its own address, and gets the row's id or null. */
  app.post("/push/here", async (c) => {
    const input = await body<{ endpoint?: unknown }>(c);
    return c.json({ id: await run(c, (s) => deviceOfEndpoint(s, c.get("member").userId, input.endpoint)) });
  });
  /** Signing out on a phone: the browser names its own address and the server forgets it. Nothing to forget is fine too. */
  app.post("/push/forget", async (c) => {
    const input = await body<{ endpoint?: unknown }>(c);
    const removed = await run(c, async (s) => {
      const id = await deviceOfEndpoint(s, c.get("member").userId, input.endpoint);
      return id ? removeDevice(s, c.get("member").userId, id) : false;
    });
    return c.json({ removed });
  });
  /** One test notification to the person's own phones, straight to the push services (not through the queue). */
  app.post("/push/test", async (c) => {
    if (!k.pusher) throw new InputError(NOT_HERE);
    const me = c.get("member");
    const now = Date.now();
    const key = `${me.companyId}|${me.userId}`;
    if (now - (lastTest.get(key) ?? 0) < TEST_EVERY_S * 1000)
      return c.json({ error: `Wait ${TEST_EVERY_S} seconds between two tests.` }, 429);
    if (lastTest.size > 5000) lastTest.clear();
    lastTest.set(key, now);
    if (!(await run(c, pushOn))) throw new InputError("Notifications are switched off for this business.");
    const result = await pushToPerson(k.db, k.pusher, me.companyId, me.userId, (appName) => ({
      title: k.productName,
      body: "This is a test. Notifications reach this phone.",
      url: appName === "shifts" ? "/shifts/" : appName === "rentout" ? "/rent/" : "/",
      tag: "test",
    }));
    await log(c, result.sent ? "push.test" : "push.test_failed", { phones: result.phones, sent: result.sent });
    if (result.phones === 0) throw new InputError("You have no phone or browser switched on yet. Switch notifications on first.");
    return c.json({ phones: result.phones, sent: result.sent, problems: result.reasons.slice(0, 3) });
  });

  /** The business's switch and a few figures, for the back office. */
  app.get("/push/settings", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const {
      enabled,
      figures,
      taskLateMinutes: late,
    } = await run(c, async (s) => ({
      enabled: await pushOn(s),
      figures: await pushFigures(s),
      // Only a business that uses tasks has a late task to be told about.
      taskLateMinutes: (await getCompanyApps(s, startApp)).tasks ? await taskLateMinutes(s) : null,
    }));
    return c.json({ available: k.pusher !== null, enabled, taskLateMinutes: late, ...figures });
  });
  app.put("/push/settings", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ enabled?: unknown; taskLateMinutes?: unknown }>(c);
    if (input.enabled === true && !k.pusher) throw new InputError(NOT_HERE, "enabled");
    // Either part may be sent alone: the switch, or how long after its time a task counts as late.
    const saved = await run(c, async (s) => ({
      enabled: input.enabled === undefined && input.taskLateMinutes !== undefined ? await pushOn(s) : await setPushOn(s, input.enabled),
      taskLateMinutes: input.taskLateMinutes === undefined ? await taskLateMinutes(s) : await setTaskLateMinutes(s, input.taskLateMinutes),
    }));
    await log(c, "push.settings", saved);
    return c.json(saved);
  });
}
