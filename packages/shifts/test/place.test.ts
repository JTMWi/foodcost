import { describe, expect, it } from "vitest";
import {
  cleanRules,
  codeFor,
  codeMatches,
  distanceM,
  evaluate,
  inCircle,
  ipInRanges,
  NO_RULES,
  outsideMessage,
  readRules,
  slotOf,
  tagMatches,
  tagToken,
  type PlaceRules,
} from "../src/index.ts";

/* Where a phone may clock in: worked by hand, with no database. */
const rules = (r: Partial<PlaceRules>): PlaceRules => ({ ...NO_RULES, own: "place", ...r });
const none = { ip: null, codeOk: false, tagOk: false };

describe("addresses", () => {
  it("matches a single address, a range and a prefix", () => {
    expect(ipInRanges("203.0.113.7", ["203.0.113.7"])).toBe(true);
    expect(ipInRanges("203.0.113.8", ["203.0.113.7"])).toBe(false);
    expect(ipInRanges("203.0.113.200", ["203.0.113.0/24"])).toBe(true);
    expect(ipInRanges("203.0.114.1", ["203.0.113.0/24"])).toBe(false);
    // /25 holds .0 to .127: .127 is in, .128 is not.
    expect(ipInRanges("203.0.113.127", ["203.0.113.0/25"])).toBe(true);
    expect(ipInRanges("203.0.113.128", ["203.0.113.0/25"])).toBe(false);
    expect(ipInRanges("192.168.1.20", ["10.0.0.0/8", "192.168.0.0/16"])).toBe(true);
  });
  it("knows an IPv6 phone by its /64, and keeps the two kinds apart", () => {
    expect(ipInRanges("2001:db8:1:2:aaaa:bbbb:cccc:dddd", ["2001:db8:1:2::1"])).toBe(true);
    expect(ipInRanges("2001:db8:1:3::1", ["2001:db8:1:2::1"])).toBe(false);
    expect(ipInRanges("2001:db8:1:2::9", ["2001:db8:1::/48"])).toBe(true);
    expect(ipInRanges("2001:db8:2:2::9", ["2001:db8:1::/48"])).toBe(false);
    expect(ipInRanges("2001:db8::1", ["203.0.113.0/24"])).toBe(false);
    expect(ipInRanges("203.0.113.5", ["2001:db8::/32"])).toBe(false);
  });
  it("reads an IPv4 address written as IPv6-mapped, and refuses nonsense", () => {
    expect(ipInRanges("::ffff:203.0.113.7", ["203.0.113.7"])).toBe(true);
    expect(ipInRanges(null, ["203.0.113.7"])).toBe(false);
    expect(ipInRanges("not an address", ["203.0.113.7"])).toBe(false);
    expect(ipInRanges("203.0.113.7", ["999.1.1.1", "203.0.113.0/40", "junk"])).toBe(false);
  });
});

describe("the circle", () => {
  const brussels = { lat: 50.8467, lng: 4.3525 };
  it("measures distance on the earth", () => {
    // One degree of latitude is 111.19 km.
    expect(distanceM({ lat: 50, lng: 4 }, { lat: 51, lng: 4 })).toBeGreaterThan(111_100);
    expect(distanceM({ lat: 50, lng: 4 }, { lat: 51, lng: 4 })).toBeLessThan(111_300);
    expect(distanceM(brussels, brussels)).toBe(0);
    // 0.001 degree of latitude is about 111 m.
    expect(Math.round(distanceM(brussels, { lat: 50.8477, lng: 4.3525 }))).toBe(111);
  });
  it("is inside up to the radius", () => {
    const c = { ...brussels, radius: 150 };
    expect(inCircle(c, { lat: 50.8477, lng: 4.3525 })).toBe(true);
    expect(inCircle(c, { lat: 50.8487, lng: 4.3525 })).toBe(false);
  });
});

describe("the code on a screen and the tag at the door", () => {
  it("is six digits that change every 30 seconds, and is the same for the same key", () => {
    expect(codeFor("key-a", 100)).toMatch(/^\d{6}$/);
    expect(codeFor("key-a", 100)).toBe(codeFor("key-a", 100));
    expect(codeFor("key-a", 100)).not.toBe(codeFor("key-a", 101));
    expect(codeFor("key-a", 100)).not.toBe(codeFor("key-b", 100));
    expect(slotOf(29_999)).toBe(0);
    expect(slotOf(30_000)).toBe(1);
  });
  it("is accepted in its own 30 seconds and the next, refused after that, and refused for the wrong key or shape", () => {
    const t = 1_800_000_000_000;
    const code = codeFor("key-a", slotOf(t));
    expect(codeMatches(["key-a"], code, t)).toBe(true);
    expect(codeMatches(["key-b", "key-a"], code, t + 30_000)).toBe(true);
    expect(codeMatches(["key-a"], code, t + 60_000)).toBe(false);
    expect(codeMatches(["key-b"], code, t)).toBe(false);
    expect(codeMatches(["key-a"], code.slice(1), t)).toBe(false);
    expect(codeMatches(["key-a"], 123456, t)).toBe(false);
    expect(codeMatches([], code, t)).toBe(false);
  });
  it("gives a tag token that fits its site and its key only", () => {
    const token = tagToken("nfc-key", "site-1");
    expect(tagMatches("nfc-key", "site-1", token)).toBe(true);
    expect(tagMatches("nfc-key", "site-2", token)).toBe(false);
    expect(tagMatches("other", "site-1", token)).toBe(false);
    expect(tagMatches(null, "site-1", token)).toBe(false);
    expect(tagMatches("nfc-key", "site-1", undefined)).toBe(false);
  });
});

describe("the decision", () => {
  it("lets anyone in where there is no rule, and nobody where own devices are off", () => {
    expect(evaluate(NO_RULES, none)).toEqual({ ok: true, place: { method: "anywhere" } });
    expect(evaluate(rules({ own: "off" }), { ...none, ip: "203.0.113.7" })).toMatchObject({ ok: false, why: "off" });
  });
  it("passes on the first method that holds, in the order address, code, tag, circle", () => {
    const r = rules({ methods: ["ip", "code", "tag", "circle"], ips: ["203.0.113.0/24"], circle: { lat: 50, lng: 4, radius: 100 } });
    const all = { ip: "203.0.113.9", position: { lat: 50, lng: 4 }, codeOk: true, tagOk: true };
    expect(evaluate(r, all)).toEqual({ ok: true, place: { method: "ip" } });
    expect(evaluate(r, { ...all, ip: "198.51.100.1" })).toEqual({ ok: true, place: { method: "code" } });
    expect(evaluate(r, { ...all, ip: null, codeOk: false })).toEqual({ ok: true, place: { method: "tag" } });
    expect(evaluate(r, { ...all, ip: null, codeOk: false, tagOk: false })).toEqual({ ok: true, place: { method: "circle" } });
    expect(evaluate(r, { ...all, ip: null, codeOk: false, tagOk: false, position: { lat: 51, lng: 4 } })).toMatchObject({
      ok: false,
      why: "outside",
    });
  });
  it("ignores a way that is not switched on, even when its evidence is good", () => {
    const r = rules({ methods: ["code"] });
    expect(evaluate(r, { ip: "203.0.113.9", position: { lat: 50, lng: 4 }, codeOk: false, tagOk: true })).toMatchObject({ ok: false });
  });
  it("lets someone outside through and flags it when the site says so, recording no place", () => {
    const r = rules({ methods: ["ip"], ips: ["203.0.113.7"], outside: "flag" });
    const v = evaluate(r, { ...none, ip: "198.51.100.1" });
    expect(v).toEqual({ ok: true, place: { method: "outside", flagged: true } });
    expect(JSON.stringify(v)).not.toContain("198.51");
  });
  it("tells a blocked person only what this site accepts", () => {
    expect(outsideMessage(rules({ methods: ["ip"] }))).toBe(
      "You don't seem to be at the site. Please connect to the site's WiFi, then try again. Or ask a manager to add your time.",
    );
    expect(outsideMessage(rules({ methods: ["ip", "circle", "code"] }))).toContain(
      "connect to the site's WiFi, allow your location while you are at the site or scan the code on the screen at the site",
    );
  });
});

describe("what a manager types", () => {
  it("keeps what is valid and drops duplicates", () => {
    const r = cleanRules({ own: "place", methods: ["code", "ip", "nope"], ips: [" 203.0.113.7 ", "203.0.113.7", ""], outside: "flag" });
    expect(r).toEqual({ own: "place", methods: ["ip", "code"], outside: "flag", ips: ["203.0.113.7"], circle: null });
  });
  it("refuses a place rule with nothing to check, a bad address, a circle that is too small and a missing circle", () => {
    expect(() => cleanRules({ own: "place", methods: [] })).toThrow(/at least one way/);
    expect(() => cleanRules({ own: "place", methods: ["ip"], ips: [] })).toThrow(/internet address/);
    expect(() => cleanRules({ own: "place", methods: ["ip"], ips: ["wifi"] })).toThrow(/not an internet address/);
    expect(() => cleanRules({ own: "place", methods: ["circle"] })).toThrow(/circle on the map/);
    expect(() => cleanRules({ own: "place", methods: ["circle"], circle: { lat: 50, lng: 4, radius: 20 } })).toThrow(
      /between 50 and 2000 metres/,
    );
    expect(() => cleanRules({ own: "place", methods: ["circle"], circle: { lat: 95, lng: 4, radius: 100 } })).toThrow(/latitude/);
    expect(() => cleanRules({ own: "anywhere", ips: Array.from({ length: 21 }, (_, i) => `10.0.0.${i}`) })).toThrow(/20 addresses/);
  });
  it("reads stored rules, and treats damage as no rule", () => {
    expect(readRules(null)).toEqual(NO_RULES);
    expect(readRules("{broken")).toEqual(NO_RULES);
    expect(readRules(JSON.stringify({ own: "off" })).own).toBe("off");
  });
});
