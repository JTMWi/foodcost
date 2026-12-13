import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  calendarOf,
  feedOf,
  fold,
  icsOf,
  makeFeed,
  momentOf,
  publish,
  removeFeed,
  splitToken,
  updateShift,
} from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/* The calendar feed (ADR 0026). Ann works Tue 5 Jan 2027 10:00-14:00 at "main" (Brussels, UTC+1) as cook: 09:00-13:00 UTC. */
describe("an iCalendar file", () => {
  it("writes events in UTC with CRLF lines, escapes text and leaves the end out of a shift with none shown", () => {
    const ics = icsOf({
      name: "My shifts",
      now: Date.UTC(2027, 0, 2, 12),
      events: [
        {
          uid: "a@shifty",
          startsAt: Date.UTC(2027, 0, 5, 9),
          endsAt: Date.UTC(2027, 0, 5, 13),
          summary: "Shift: Cook, main",
          description: "Bring knives; line 2\nok",
        },
        { uid: "b@shifty", startsAt: Date.UTC(2027, 0, 6, 9), endsAt: null, summary: "Shift", description: null },
      ],
    });
    expect(ics.split("\r\n")).toEqual([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Shifty//Roster//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:My shifts",
      "BEGIN:VEVENT",
      "UID:a@shifty",
      "DTSTAMP:20270102T120000Z",
      "DTSTART:20270105T090000Z",
      "DTEND:20270105T130000Z",
      "SUMMARY:Shift: Cook\\, main",
      "DESCRIPTION:Bring knives\\; line 2\\nok",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:b@shifty",
      "DTSTAMP:20270102T120000Z",
      "DTSTART:20270106T090000Z",
      "SUMMARY:Shift",
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ]);
  });
  it("folds long lines at 75 bytes without splitting a character", () => {
    const lines = fold(`DESCRIPTION:${"é".repeat(60)}`).split("\r\n");
    expect(lines.length).toBeGreaterThan(1);
    for (const [i, l] of lines.entries()) expect(Buffer.byteLength(i === 0 ? l : l.slice(1))).toBeLessThanOrEqual(i === 0 ? 75 : 74);
    expect(lines.map((l, i) => (i === 0 ? l : l.slice(1))).join("")).toBe(`DESCRIPTION:${"é".repeat(60)}`);
  });
  it("splits a token into the business and the secret, and nothing else", () => {
    const secret = "A".repeat(43);
    expect(splitToken(`biz_1.${secret}`)).toEqual({ companyId: "biz_1", secret });
    for (const bad of ["", "x", `.${secret}`, `biz.${secret}x`, `biz.${"A".repeat(42)}`, `bi z.${secret}`, `biz.${secret}.ics`])
      expect(splitToken(bad), bad).toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`the calendar feed on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const ids = {} as Record<"ann" | "bobs", string>;
    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      await a(async (s) => {
        ids.ann = (
          await addShift(
            s,
            ctx(),
            {
              siteId: "main-a",
              staffId: "ann-a",
              positionId: "cook-a",
              day: "2027-01-05",
              start: "10:00",
              end: "14:00",
              note: "Side door",
            },
            NOW,
          )
        ).shift.id;
        ids.bobs = (
          await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", day: "2027-01-05", start: "10:00", end: "14:00" }, NOW)
        ).shift.id;
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-01-06", start: "09:00", end: "12:00" }, NOW); // a draft, never told
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-06-01", start: "09:00", end: "12:00" }, NOW);
        await publish(s, { siteId: "main-a", from: "2027-01-05", to: "2027-01-05" }, { userId: "u1" }, NOW);
        await publish(s, { siteId: "main-a", from: "2027-06-01", to: "2027-06-01" }, { userId: "u1" }, NOW);
      });
      void admin;
    }, 60_000);
    afterAll(async () => close());

    it("has nothing until someone makes an address, and never gives the secret back", async () => {
      expect(await a((s) => feedOf(s, "ann-a"))).toEqual({ exists: false, createdAt: null });
      const { token } = await a((s) => makeFeed(s, "a", "ann-a", NOW));
      expect(token.startsWith("a.")).toBe(true);
      expect(await a((s) => feedOf(s, "ann-a"))).toEqual({ exists: true, createdAt: NOW });
      const stored = await a((s) => s.selectFrom("calendar_feeds").selectAll().execute());
      expect(JSON.stringify(stored)).not.toContain(token.split(".")[1]!);
    });

    it("shows the person's told shifts only, in the next 60 days and the last 7", async () => {
      const { token } = await a((s) => makeFeed(s, "a", "ann-a", NOW));
      const cal = await a((s) => calendarOf(s, token.split(".")[1]!, NOW));
      expect(cal).not.toBeNull();
      const lines = cal!.ics.split("\r\n");
      expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
      expect(lines).toContain(`UID:${ids.ann}@shifty`);
      expect(lines).toContain("DTSTART:20270105T090000Z");
      expect(lines).toContain("DTEND:20270105T130000Z");
      expect(lines).toContain("SUMMARY:Shift: cook at main");
      expect(lines).toContain("DESCRIPTION:Side door");
      expect(cal!.ics).not.toContain(ids.bobs);
    });

    it("shows a shift as it was told until the next publish, and never the planners' changes", async () => {
      const { token } = await a((s) => makeFeed(s, "a", "ann-a", NOW));
      await a((s) => updateShift(s, ctx(), ids.ann, { start: "12:00", end: "16:00" }));
      expect((await a((s) => calendarOf(s, token.split(".")[1]!, NOW)))!.ics).toContain("DTSTART:20270105T090000Z");
      await a((s) => publish(s, { siteId: "main-a", from: "2027-01-05", to: "2027-01-05" }, { userId: "u1" }, NOW + 1));
      expect((await a((s) => calendarOf(s, token.split(".")[1]!, NOW)))!.ics).toContain("DTSTART:20270105T110000Z");
    });

    it("answers the same for an unknown secret, a replaced one, a removed one and someone no longer listed", async () => {
      const first = (await a((s) => makeFeed(s, "a", "ann-a", NOW))).token.split(".")[1]!;
      expect(await a((s) => calendarOf(s, "Z".repeat(43), NOW))).toBeNull();
      const second = (await a((s) => makeFeed(s, "a", "ann-a", NOW))).token.split(".")[1]!;
      expect(await a((s) => calendarOf(s, first, NOW))).toBeNull();
      expect(await a((s) => calendarOf(s, second, NOW))).not.toBeNull();
      await a((s) => removeFeed(s, "ann-a"));
      expect(await a((s) => calendarOf(s, second, NOW))).toBeNull();
      const gone = (await a((s) => makeFeed(s, "a", "gone-a", NOW))).token.split(".")[1]!;
      expect(await a((s) => calendarOf(s, gone, NOW))).toBeNull();
      expect(momentOf("2027-01-05", 600, "Europe/Brussels")).toBe(Date.UTC(2027, 0, 5, 9));
    });
  });
}
