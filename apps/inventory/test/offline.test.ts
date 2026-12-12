import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as OfflineModule from "../src/offline.ts";
import { fakeServer, type Call } from "./server.ts";

/*
 * The counts kept on the phone. offline.ts reads the phone's storage when it is
 * loaded, so each test loads it afresh, the way opening the app does.
 */
type Offline = typeof OfflineModule;
const open = async (company: string | null = "co1"): Promise<Offline> => {
  vi.resetModules();
  const m = await import("../src/offline.ts");
  if (company) m.setCompany(company);
  return m;
};
const stored = (name: string) => JSON.parse(localStorage.getItem(`foodcost.inventory.${name}`) ?? "null");
const count = (itemId = "milk", extra: object = {}) => ({
  itemId,
  locationId: "cooler",
  packs: 2,
  qty: 0.5,
  stocktakeId: "take1",
  label: "Oat milk in Cooler",
  ...extra,
});
const settled = () => new Promise((r) => setTimeout(r, 0));
/** Every count is saved, as the server answers when all is well. */
const accepts = (call: Call) => ({
  body: { results: (call.body as { counts: { eventId: string }[] }).counts.map((c) => ({ eventId: c.eventId, ok: true })) },
});

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-10T08:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("counts the server refuses, and phones shared by two people", () => {
  it("moves counts to the problems list when the server refuses the whole request, instead of trying forever", async () => {
    const server = fakeServer({ "POST /kitchen/stock/counts": { status: 413, body: { error: "That is too much to send at once." } } });
    const offline = await open();
    const made = offline.addCount(count());
    await settled();
    expect(stored("queue")).toEqual([]);
    expect(stored("problems")).toEqual([{ count: made, error: "That is too much to send at once." }]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.sent("/kitchen/stock/counts")).toHaveLength(1);
  });

  it("keeps counts when the server is down or the session ended, to send after signing in again", async () => {
    fakeServer({ "POST /kitchen/stock/counts": { status: 401, body: { error: "Sign in" } } });
    const offline = await open();
    offline.addCount(count());
    await settled();
    expect(stored("queue")).toHaveLength(1);
    expect(stored("problems") ?? []).toEqual([]);
  });

  it("sends a count only under the sign-in of the person who made it", async () => {
    fakeServer({ "POST /kitchen/stock/counts": "no signal" });
    let offline = await open(null);
    offline.setCompany("co1", "ana");
    const anas = offline.addCount(count("milk"));
    await settled();
    const server = fakeServer({ "POST /kitchen/stock/counts": accepts });
    offline = await open(null);
    offline.setCompany("co1", "ben");
    offline.addCount(count("eggs"));
    await settled();
    const sent = server
      .sent("/kitchen/stock/counts")
      .flatMap((c) => (c.body as { counts: { itemId: string }[] }).counts.map((x) => x.itemId));
    expect(sent).toEqual(["eggs"]);
    expect(stored("queue").map((c: { eventId: string }) => c.eventId)).toEqual([anas.eventId]);
  });
});

describe("counts kept on the phone", () => {
  it("sends a count straight away, with its own id and the time it was made", async () => {
    const server = fakeServer({ "POST /kitchen/stock/counts": accepts });
    const offline = await open();
    const made = offline.addCount(count());
    expect(made).toMatchObject({ companyId: "co1", at: Date.parse("2026-12-10T08:00:00Z"), itemId: "milk" });
    expect(made.eventId).toMatch(/^[0-9a-f-]{36}$/);
    // On the phone before the server has answered.
    expect(stored("queue")).toHaveLength(1);
    await settled();
    expect(server.sent("/kitchen/stock/counts")[0]!.body).toEqual({
      counts: [{ eventId: made.eventId, itemId: "milk", locationId: "cooler", packs: 2, qty: 0.5, at: made.at, stocktakeId: "take1" }],
    });
    expect(stored("queue")).toEqual([]);
  });

  it("keeps counts made without signal, through closing the app, and sends them later with the same id", async () => {
    const down = fakeServer({ "POST /kitchen/stock/counts": "no signal" });
    let offline = await open();
    const first = offline.addCount(count("milk"));
    await settled();
    vi.setSystemTime(new Date("2026-12-10T08:05:00Z"));
    const second = offline.addCount(count("butter", { label: "Butter in Cooler" }));
    await settled();
    expect(down.sent("/kitchen/stock/counts")).toHaveLength(2);
    expect(stored("queue").map((c: { itemId: string }) => c.itemId)).toEqual(["milk", "butter"]);

    // The app is closed and opened again, still in the cellar.
    offline = await open();
    await offline.send();
    expect(stored("queue")).toHaveLength(2);

    // Signal is back.
    const up = fakeServer({ "POST /kitchen/stock/counts": accepts });
    await offline.send();
    const body = up.sent("/kitchen/stock/counts")[0]!.body as { counts: { eventId: string; at: number }[] };
    // The ids and times of when they were counted, so the server can tell a resend and apply them at the right moment.
    expect(body.counts.map((c) => [c.eventId, c.at])).toEqual([
      [first.eventId, Date.parse("2026-12-10T08:00:00Z")],
      [second.eventId, Date.parse("2026-12-10T08:05:00Z")],
    ]);
    expect(stored("queue")).toEqual([]);
  });

  it("tries again by itself every 20 seconds while counts wait, and when the phone says the signal is back", async () => {
    fakeServer({ "POST /kitchen/stock/counts": "no signal" });
    const offline = await open();
    const made = offline.addCount(count());
    await settled();
    // Earlier tests loaded the app too, and those copies still listen: look only at sends of this count.
    const mine = (server: ReturnType<typeof fakeServer>) =>
      server
        .sent("/kitchen/stock/counts")
        .filter((c) => (c.body as { counts: { eventId: string }[] }).counts.some((x) => x.eventId === made.eventId));
    const stillDown = fakeServer({ "POST /kitchen/stock/counts": "no signal" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mine(stillDown)).toHaveLength(1);
    const back = fakeServer({ "POST /kitchen/stock/counts": accepts });
    window.dispatchEvent(new Event("online"));
    await settled();
    expect(mine(back)).toHaveLength(1);
    expect(stored("queue")).toEqual([]);
    // Nothing waits: nothing more is sent.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mine(back)).toHaveLength(1);
  });

  it("shows a count the server refused as a problem, and stops sending it", async () => {
    const server = fakeServer({
      "POST /kitchen/stock/counts": (call) => ({
        body: {
          results: (call.body as { counts: { eventId: string; itemId: string }[] }).counts.map((c) =>
            c.itemId === "gone"
              ? { eventId: c.eventId, ok: false, error: "That item is no longer counted." }
              : { eventId: c.eventId, ok: true },
          ),
        },
      }),
    });
    const offline = await open();
    offline.addCount(count("milk"));
    await settled();
    const bad = offline.addCount(count("gone", { label: "Old syrup in Cooler" }));
    await settled();
    expect(stored("queue")).toEqual([]);
    expect(stored("problems")).toEqual([{ count: bad, error: "That item is no longer counted." }]);
    await offline.send();
    expect(server.sent("/kitchen/stock/counts")).toHaveLength(2);
    offline.dismissProblem(bad.eventId);
    expect(stored("problems")).toEqual([]);
  });

  it("keeps the counts when the server answers with an error", async () => {
    const server = fakeServer({ "POST /kitchen/stock/counts": { status: 500, body: { error: "Something went wrong. Try again." } } });
    const offline = await open();
    offline.addCount(count());
    await settled();
    expect(server.sent("/kitchen/stock/counts")).toHaveLength(1);
    expect(stored("queue")).toHaveLength(1);
  });

  it("sends only the counts of the business that is open", async () => {
    fakeServer({ "POST /kitchen/stock/counts": "no signal" });
    let offline = await open("co1");
    offline.addCount(count("milk"));
    await settled();
    const server = fakeServer({ "POST /kitchen/stock/counts": accepts });
    offline = await open("co2");
    offline.addCount(count("flour"));
    await settled();
    const sent = server
      .sent("/kitchen/stock/counts")
      .flatMap((c) => (c.body as { counts: { itemId: string }[] }).counts.map((x) => x.itemId));
    expect(sent).toEqual(["flour"]);
    // The other business's count waits for when it is opened again.
    expect(stored("queue").map((c: { companyId: string }) => c.companyId)).toEqual(["co1"]);
  });

  it("sends a long list 200 at a time", async () => {
    fakeServer({ "POST /kitchen/stock/counts": "no signal" });
    const offline = await open();
    for (let i = 0; i < 450; i++) offline.addCount(count(`item${i}`));
    await settled();
    const server = fakeServer({ "POST /kitchen/stock/counts": accepts });
    await offline.send();
    expect(server.sent("/kitchen/stock/counts").map((c) => (c.body as { counts: unknown[] }).counts.length)).toEqual([200, 200, 50]);
    expect(stored("queue")).toEqual([]);
  });

  it("refuses a count before a business is chosen, and reads storage that isn't JSON as empty", async () => {
    localStorage.setItem("foodcost.inventory.queue", "{not json");
    const offline = await open(null);
    expect(() => offline.addCount(count())).toThrow("No company chosen.");
    expect(offline.cached("co1", "stock")).toBeNull();
    offline.keep("co1", "stock", { items: [] });
    expect(offline.cached("co1", "stock")).toEqual({ items: [] });
  });
});
