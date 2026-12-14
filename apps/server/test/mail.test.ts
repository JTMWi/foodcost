import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import type { Mail, Mailer } from "@foodcost/mail";
import { appOfPath } from "../src/app-routes.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { sendDueMail } from "../src/mail-service.ts";
import { install, PASSWORD, type Install } from "./shift-install.ts";

/* Mail about the roster over the routes (ADR 0025): switch, queue, send, retry, opt out. Texts are tested in packages/shifts. */
let alone: Install;
let bare: Install;
const sent: Mail[] = [];
let refuse = 0;
const mailer: Mailer = {
  async send(mail) {
    if (refuse > 0) {
      refuse--;
      throw new Error("451 try again later\r\nsecret-detail");
    }
    sent.push(mail);
  },
};
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const log = () => {};

beforeAll(async () => {
  alone = await install("shifts", undefined, undefined, mailer);
  bare = await install("shifts");
  const { call, owner, userIds } = alone;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const person = async (name: string, extra: object = {}) =>
    (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...extra }))).id;
  ids.ann = await person("Ann", { email: "ann@example.com", userId: userIds.cook });
  ids.bob = await person("Bob", { email: "bob@example.com" });
  ids.cy = await person("Cy");
}, 60_000);
afterAll(async () => {
  await alone.db.close();
  await bare.db.close();
});
const queued = (status?: "queued" | "sent" | "failed") =>
  withCompany(alone.db, alone.companyId, (s) => {
    let q = s
      .selectFrom("mail_outbox")
      .select(["to_email", "subject", "body", "status", "attempts", "kind", "last_error"])
      .orderBy("created_at")
      .orderBy("to_email");
    if (status) q = q.where("status", "=", status);
    return q.execute();
  });
const plan = async (who: string, day: string, start = "09:00", end = "17:00") => {
  const made = await alone.call("/shifts", alone.manager, "POST", { siteId: ids.site, day, staffId: who, start, end });
  expect(made.status).toBe(201);
  return (await json<{ shift: { id: string } }>(made)).shift.id;
};
const publish = () => alone.call("/roster/publish", alone.manager, "POST", { siteId: ids.site, from: "2027-01-04", to: "2027-01-10" });

describe("the mail routes", () => {
  it("belong to shift planning and stay out of the API", () => {
    for (const p of ["/mail/settings", "/mail/test", "/my/mail"]) expect(appOfPath(p), p).toBe("shifts");
    for (const p of ["/mail/settings", "/my/mail"]) expect(APP_ONLY.test(p), p).toBe(true);
  });
  it("are for owners and admins, and say when the server has no mail host", async () => {
    const { call, manager, owner } = alone;
    expect((await call("/mail/settings", manager)).status).toBe(403);
    expect((await call("/mail/settings", manager, "PUT", { enabled: true })).status).toBe(403);
    expect(await json(await call("/mail/settings", owner))).toMatchObject({ hostSet: true, enabled: false, queued: 0 });
    const none = await bare.call("/mail/settings", bare.owner, "PUT", { enabled: true });
    expect(none.status).toBe(400);
    expect(await json(none)).toMatchObject({ error: expect.stringContaining("no mail host"), field: "enabled" });
    expect((await bare.call("/mail/settings", bare.owner, "PUT", { enabled: "yes" })).status).toBe(400);
  });
  it("queue nothing until mail is switched on", async () => {
    ids.annMon = await plan(ids.ann!, "2027-01-04");
    expect((await publish()).status).toBe(200);
    expect(await queued()).toEqual([]);
  });
});

describe("mail about a publish", () => {
  it("goes to each person with an address, once, and never to someone who has none", async () => {
    const { call, owner } = alone;
    expect(await json(await call("/mail/settings", owner, "PUT", { enabled: true }))).toMatchObject({ enabled: true, published: true });
    await plan(ids.bob!, "2027-01-05", "10:00", "14:00");
    await plan(ids.cy!, "2027-01-05", "10:00", "14:00");
    expect((await call(`/shifts/${ids.annMon}`, alone.manager, "PUT", { start: "12:00", end: "20:00", scope: "one" })).status).toBe(200);
    expect((await publish()).status).toBe(200);
    const rows = await queued();
    expect(rows.map((r) => r.to_email)).toEqual(["ann@example.com", "bob@example.com"]);
    expect(rows.every((r) => r.status === "queued" && r.kind === "published")).toBe(true);
    // Ann had Monday 09:00-17:00 told before mail was on; now it is 12:00-20:00.
    expect(rows[0]!.body).toContain("Changed shifts:\n- Mon 4 Jan, 12:00–20:00 (was Mon 4 Jan, 09:00–17:00)");
    expect(rows[1]!.body).toContain("New shifts:\n- Tue 5 Jan, 10:00–14:00");
    expect(rows[1]!.subject).toBe("Shifty: your roster changed");
    // The same publish again tells nobody anything new.
    expect((await publish()).status).toBe(200);
    expect(await queued()).toHaveLength(2);
  });
  it("is sent from the queue, and a person who opted out gets nothing more", async () => {
    const { call, cook } = alone;
    expect(await json(await call("/my/mail", cook))).toMatchObject({
      me: { name: "Ann" },
      serverOn: true,
      hasEmail: true,
      optedOut: false,
    });
    expect(await sendDueMail(alone.db, mailer, log)).toEqual({ sent: 2, retry: 0, failed: 0 });
    expect(sent.map((m) => m.to).sort()).toEqual(["ann@example.com", "bob@example.com"]);
    expect(await sendDueMail(alone.db, mailer, log)).toEqual({ sent: 0, retry: 0, failed: 0 });
    expect(await json(await call("/my/mail", cook, "PUT", { optOut: true }))).toEqual({ optedOut: true });
    expect((await call("/my/mail", cook, "PUT", { optOut: "no" })).status).toBe(400);
    await plan(ids.ann!, "2027-01-06");
    await plan(ids.bob!, "2027-01-06");
    expect((await publish()).status).toBe(200);
    expect((await queued("queued")).map((r) => r.to_email)).toEqual(["bob@example.com"]);
    await call("/my/mail", cook, "PUT", { optOut: false });
  });
  it("is tried again after a failure, then given up on, with a short plain reason", async () => {
    const start = Date.now();
    refuse = 1;
    expect(await sendDueMail(alone.db, mailer, log, start)).toEqual({ sent: 0, retry: 1, failed: 0 });
    const [row] = await queued("queued");
    expect(row).toMatchObject({ attempts: 1, last_error: "451 try again later secret-detail" });
    // Not due yet inside the wait; due after it.
    expect(await sendDueMail(alone.db, mailer, log, start + 60_000)).toEqual({ sent: 0, retry: 0, failed: 0 });
    refuse = 2;
    expect(await sendDueMail(alone.db, mailer, log, start + 6 * 60_000)).toEqual({ sent: 0, retry: 1, failed: 0 });
    expect(await sendDueMail(alone.db, mailer, log, start + 40 * 60_000)).toEqual({ sent: 0, retry: 0, failed: 1 });
    expect(await queued("queued")).toEqual([]);
    const figures = await json(await alone.call("/mail/settings", alone.owner));
    expect(figures).toMatchObject({ queued: 0, failed: [{ to: "bob@example.com", error: expect.stringContaining("451") }] });
  });
});

describe("mail about days off", () => {
  it("tells the person the answer, once, and respects the switch", async () => {
    const { call, cook, manager, owner } = alone;
    const asked = await json(await call("/my/time-off", cook, "POST", { from: "2027-02-01", to: "2027-02-02", note: "Wedding" }));
    const id = (asked as { request: { id: string } }).request.id;
    expect(id).toBeTruthy();
    const before = (await queued()).length;
    expect((await call(`/time-off/${id}/answer`, manager, "POST", { approve: false, answer: "We are full that week" })).status).toBe(200);
    const added = (await queued()).slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ to_email: "ann@example.com", kind: "timeoff", subject: "Shifty: days off not approved" });
    expect(added[0]!.body).toContain("Your request for days off was not approved: Mon 1 Feb to Tue 2 Feb.");
    expect(added[0]!.body).toContain("Your manager wrote: We are full that week");
    // Mail about days off switched off: an answer queues nothing.
    await call("/mail/settings", owner, "PUT", { timeoff: false });
    const again = await json(await call("/my/time-off", cook, "POST", { from: "2027-03-01", to: "2027-03-01" }));
    const id2 = (again as { request: { id: string } }).request.id;
    await call(`/time-off/${id2}/answer`, manager, "POST", { approve: true });
    expect(await queued()).toHaveLength(before + 1);
  });
});

describe("the test mail", () => {
  it("asks for the password again, sends to the person asking, and says why when the host refuses", async () => {
    const { call, owner } = alone;
    expect((await call("/mail/test", owner, "POST", {})).status).toBe(403);
    expect((await call("/confirm-password", owner, "POST", { password: PASSWORD })).status).toBe(200);
    const before = sent.length;
    expect(await json(await call("/mail/test", owner, "POST", {}))).toEqual({ sentTo: "owner@example.com" });
    expect(sent.at(-1)).toMatchObject({ to: "owner@example.com", subject: "Shifty: test mail" });
    expect(sent).toHaveLength(before + 1);
    refuse = 1;
    const failed = await call("/mail/test", owner, "POST", {});
    expect(failed.status).toBe(400);
    expect((await json(failed)).error).toBe("The mail host did not take the test mail: 451 try again later secret-detail");
    expect((await alone.call("/mail/test", alone.manager, "POST", {})).status).toBe(403);
  });
});
