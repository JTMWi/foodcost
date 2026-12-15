import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import { tagToken } from "@foodcost/roster";
import { appOfPath } from "../src/app-routes.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * Own-device clock-in and the place it needs (ADR 0029, phase 4), over the routes on a shift-planning-only install. The rules are
 * worked in packages/shifts/test/place.test.ts; here: who may set them, what the phone is told, and what is (not) recorded.
 */
let alone: Install;
let siteId = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const rules = (body: object) => alone.call(`/clock/rules/${siteId}`, alone.manager, "PUT", body);
const clock = (action: string, place?: object, who = alone.cook) =>
  alone.call("/my/clock", who, "POST", { action, ...(place ? { place } : {}) });
const placeOf = async () => {
  const rows = await alone.db.kysely.selectFrom("events").select(["payload", "type"]).orderBy("at", "desc").execute();
  return rows.map((r) => ({ type: r.type, place: (JSON.parse(r.payload) as { place: unknown }).place }));
};
const out = async () => {
  await alone.call("/my/clock", alone.cook, "POST", { action: "out" });
};

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, userIds } = alone;
  siteId = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  expect((await call("/people", owner, "POST", { name: "Ann", userId: userIds.cook! })).status).toBe(201);
}, 60_000);
afterAll(async () => alone.db.close());

describe("the rules of a site", () => {
  it("belong to shift planning and stay out of the API", () => {
    expect(appOfPath("/clock/rules")).toBe("shifts");
    expect(appOfPath("/clock/my-address")).toBe("shifts");
    expect(APP_ONLY.test("/clock/rules")).toBe(true);
    expect(APP_ONLY.test("/clock/my-address")).toBe(true);
  });

  it("can be read and saved by a manager, and by nobody who cannot correct the clock", async () => {
    const { call, manager, cook, viewer } = alone;
    expect((await json(await call("/clock/rules", manager))).sites).toMatchObject([
      { id: siteId, rules: { own: "anywhere" }, tagUrl: null },
    ]);
    for (const who of [cook, viewer]) {
      expect((await call("/clock/rules", who)).status).toBe(403);
      expect((await call(`/clock/rules/${siteId}`, who, "PUT", { own: "off" })).status).toBe(403);
      expect((await call("/clock/my-address", who)).status).toBe(403);
    }
    expect((await call("/clock/my-address", manager)).status).toBe(200);
  });

  it("are checked and refuse a rule with nothing to check", async () => {
    const r = await rules({ own: "place", methods: [] });
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ error: expect.stringContaining("at least one way") });
    expect((await rules({ own: "place", methods: ["circle"], circle: { lat: 50, lng: 4, radius: 10 } })).status).toBe(400);
  });

  it("refuse the address method behind a proxy nobody named, and accept it otherwise", async () => {
    const { app, manager } = alone;
    const put = (headers: Record<string, string>) =>
      app.request(`${BASE}/api/kitchen/clock/rules/${siteId}`, {
        method: "PUT",
        headers: { cookie: manager, origin: BASE, "content-type": "application/json", ...headers },
        body: JSON.stringify({ own: "place", methods: ["ip"], ips: ["203.0.113.7"] }),
      });
    const refused = await put({ "x-forwarded-for": "203.0.113.7" });
    expect(refused.status).toBe(400);
    expect(await json(refused)).toMatchObject({ field: "ips", error: expect.stringContaining("TRUSTED_PROXIES") });
    expect((await put({})).status).toBe(200);
    expect((await rules({ own: "anywhere" })).status).toBe(200);
  });

  it("are kept null while anywhere, and the sites list on /my/clock tells the phone only what to ask for", async () => {
    const { call, cook } = alone;
    const row = () => alone.db.kysely.selectFrom("sites").select("clock_rules").where("id", "=", siteId).executeTakeFirstOrThrow();
    expect((await row()).clock_rules).toBeNull();
    expect(
      (await rules({ own: "place", methods: ["circle", "tag"], circle: { lat: 50.85, lng: 4.35, radius: 200 }, outside: "block" })).status,
    ).toBe(200);
    const mine = await json(await call("/my/clock", cook));
    expect(mine.sites[0]).toMatchObject({ id: siteId, place: { own: "place", circle: true, tag: true, ip: false } });
    // No coordinates, no address list and no key in what a phone is sent.
    expect(JSON.stringify(mine)).not.toMatch(/50\.85|radius|ips|clock_rules/);
  });
});

describe("clocking in from a phone", () => {
  it("is refused outside the place with words that name only what the site accepts, and records nothing", async () => {
    await rules({ own: "place", methods: ["circle", "tag"], circle: { lat: 50.85, lng: 4.35, radius: 200 }, outside: "block" });
    const far = await clock("in", { lat: 51.5, lng: 4.35 });
    expect(far.status).toBe(400);
    const e = await json(far);
    expect(e.field).toBe("place");
    expect(e.error).toContain("allow your location");
    expect(e.error).toContain("touch the tag");
    expect(e.error).not.toContain("WiFi");
    expect((await clock("in")).status).toBe(400);
    expect(await placeOf()).toEqual([]);
  });

  it("passes inside the circle, records the way and keeps no coordinates", async () => {
    const ok = await clock("in", { lat: 50.8505, lng: 4.3505 });
    expect(ok.status).toBe(200);
    const rows = await placeOf();
    expect(rows).toEqual([{ type: expect.any(String), place: { method: "circle" } }]);
    const all = JSON.stringify(await alone.db.kysely.selectFrom("events").selectAll().execute());
    expect(all).not.toContain("50.85");
    await out();
  });
});

describe("the tag at the door", () => {
  it("is made with the rules, shown to a manager, and clocks in only with its own site and token", async () => {
    const { call, manager } = alone;
    const saved = await json(await rules({ own: "place", methods: ["tag"] }));
    expect(saved.tagUrl).toContain(`/shifts/#tag/${siteId}.`);
    const token = saved.tagUrl.split(`${siteId}.`)[1] as string;
    expect(await json(await call("/clock/rules", manager))).toMatchObject({ sites: [{ tagUrl: saved.tagUrl }] });
    // The key is a company setting, so it is never in a backup.
    const key = await withCompany(alone.db, alone.companyId, (s) =>
      s.selectFrom("company_settings").select("value").where("key", "=", `clock.nfcKey:${siteId}`).executeTakeFirstOrThrow(),
    );
    expect(tagToken(key.value, siteId)).toBe(token);
    expect((await clock("in", { tag: "not-the-token", tagSite: siteId })).status).toBe(400);
    expect((await clock("in", { tag: token, tagSite: "other-site" })).status).toBe(400);
    expect((await clock("in", { tag: token, tagSite: siteId })).status).toBe(200);
    expect((await placeOf())[0]!.place).toEqual({ method: "tag" });
    await out();
    // A new tag makes the old one useless.
    const fresh = await json(await call(`/clock/rules/${siteId}/new-tag`, manager, "POST", {}));
    expect(fresh.tagUrl).not.toBe(saved.tagUrl);
    expect((await clock("in", { tag: token, tagSite: siteId })).status).toBe(400);
  });
});

describe("outside the place", () => {
  it("lets the person through and marks it when the site says flag", async () => {
    await rules({ own: "place", methods: ["tag"], outside: "flag" });
    expect((await clock("in")).status).toBe(200);
    expect((await placeOf())[0]!.place).toEqual({ method: "outside", flagged: true });
    // A manager's board shows it, marked, and a person who came in the proper way is not.
    const board = await json(await alone.call("/clock/board", alone.manager));
    expect(board.rows[0].events.at(-1)).toMatchObject({ type: expect.stringContaining("in"), source: "phone", outside: true });
    expect(board.rows[0].events.filter((e: { outside: boolean }) => e.outside)).toHaveLength(1);
    await out();
  });
  it("says own phones are not used here when the site turned them off", async () => {
    await rules({ own: "off" });
    const r = await clock("in");
    expect(r.status).toBe(400);
    expect((await json(r)).error).toContain("doesn't take clock-ins from your own phone");
  });
  it("asks nothing where there is no rule, and records no place", async () => {
    await rules({ own: "anywhere" });
    expect((await clock("in")).status).toBe(200);
    expect((await placeOf())[0]!.place).toBeNull();
    await out();
  });
  it("lets a person clock out and take a break wherever they are, so nobody is stuck in", async () => {
    await rules({ own: "place", methods: ["tag"], outside: "block" });
    await rules({ own: "anywhere" });
    expect((await clock("in")).status).toBe(200);
    await rules({ own: "place", methods: ["tag"], outside: "block" });
    expect((await clock("break_start")).status).toBe(200);
    expect((await clock("break_end")).status).toBe(200);
    expect((await clock("out")).status).toBe(200);
  });
  it("marks a clock-in at a site without rules that the person picked themselves, while another site has rules", async () => {
    const { call, owner, cook } = alone;
    const made = await call("/sites", owner, "POST", { name: "Second" });
    expect(made.status).toBe(201);
    const second = (await json<{ id: string }>(made)).id;
    const at = (site: string) => call("/my/clock", cook, "POST", { action: "in", siteId: site });
    // The first site blocks a phone outside it. Picking the second, which has no rules, is not a way around that: it goes through, marked.
    await rules({ own: "place", methods: ["tag"], outside: "block" });
    expect((await at(siteId)).status).toBe(400);
    expect((await at(second)).status).toBe(200);
    expect((await placeOf())[0]!.place).toEqual({ method: "outside", flagged: true });
    await out();
    // With no rules anywhere there is nothing to get around, and nothing is marked.
    await rules({ own: "anywhere" });
    expect((await at(second)).status).toBe(200);
    expect((await placeOf())[0]!.place).toBeNull();
    await out();
  });
});
