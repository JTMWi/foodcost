import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { InputError } from "@foodcost/db";

/*
 * Own-device clock-in and the place it needs (ADR 0029, phase 4). Pure rules: what a site asks for, and whether the evidence a phone
 * brings meets it. Nothing here reads a database, and nothing keeps a phone's coordinates or address: the result of the check
 * (which method passed, or "outside") is all that is recorded on the clock event.
 */
export const OWN_MODES = ["anywhere", "place", "off"] as const;
export const METHODS = ["ip", "code", "tag", "circle"] as const;
export type OwnMode = (typeof OWN_MODES)[number];
export type Method = (typeof METHODS)[number];

export interface PlaceRules {
  /** "anywhere": no check (what a site without rules does); "place": one of `methods` must pass; "off": own devices may not clock in here. */
  own: OwnMode;
  methods: Method[];
  /** What happens to someone outside the place: "block" or "flag" (it goes through and a manager is shown it). */
  outside: "block" | "flag";
  /** Public addresses or ranges of the site (a.b.c.d, a.b.c.d/n, or an IPv6 address or prefix). */
  ips: string[];
  circle: { lat: number; lng: number; radius: number } | null;
}
export const NO_RULES: PlaceRules = { own: "anywhere", methods: [], outside: "block", ips: [], circle: null };
export const CIRCLE_MIN_M = 50;
export const CIRCLE_MAX_M = 2000;
export const IPS_MAX = 20;

export function readRules(json: string | null): PlaceRules {
  if (!json) return NO_RULES;
  try {
    return cleanRules(JSON.parse(json) as unknown, true);
  } catch {
    return NO_RULES;
  }
}

/** Checks what an owner or manager typed. `lenient` (reading what was stored) drops what is wrong instead of refusing. */
export function cleanRules(input: unknown, lenient = false): PlaceRules {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const bad = (m: string, field: string) => {
    throw new InputError(m, field);
  };
  const own = (OWN_MODES as readonly unknown[]).includes(o.own) ? (o.own as OwnMode) : "anywhere";
  const methods = Array.isArray(o.methods) ? METHODS.filter((m) => (o.methods as unknown[]).includes(m)) : [];
  const outside = o.outside === "flag" ? "flag" : "block";
  const ips: string[] = [];
  for (const raw of Array.isArray(o.ips) ? o.ips : []) {
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) continue;
    if (!parseRange(text)) {
      if (lenient) continue;
      bad(`"${text}" is not an internet address or range. Write it like 203.0.113.7 or 203.0.113.0/24.`, "ips");
    }
    if (!ips.includes(text)) ips.push(text);
  }
  if (ips.length > IPS_MAX) bad(`Keep the list to ${IPS_MAX} addresses or fewer.`, "ips");
  let circle: PlaceRules["circle"] = null;
  const c = o.circle;
  if (c && typeof c === "object") {
    const { lat, lng, radius } = c as Record<string, unknown>;
    if (
      typeof lat === "number" &&
      typeof lng === "number" &&
      typeof radius === "number" &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      if (radius < CIRCLE_MIN_M || radius > CIRCLE_MAX_M) {
        if (!lenient)
          bad(
            `The circle's radius must be between ${CIRCLE_MIN_M} and ${CIRCLE_MAX_M} metres. Indoors a phone is only accurate to 10 to 100 metres.`,
            "circle",
          );
      } else circle = { lat, lng, radius: Math.round(radius) };
    } else if (!lenient) bad("Give the circle a latitude, a longitude and a radius in metres.", "circle");
  }
  if (!lenient && own === "place") {
    if (!methods.length) bad("Choose at least one way to show a person is at the place.", "methods");
    if (methods.includes("ip") && !ips.length) bad("Add the site's internet address, or leave out the address check.", "ips");
    if (methods.includes("circle") && !circle) bad("Set the circle on the map, or leave out the location check.", "circle");
  }
  return { own, methods, outside, ips, circle };
}

/* ---- addresses ---- */

interface Range {
  v6: boolean;
  /** The first `bits` bits of `value` are the range. */
  value: bigint;
  bits: number;
}
const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
function v4Value(s: string): bigint | null {
  const m = V4.exec(s);
  if (!m) return null;
  let v = 0n;
  for (const part of m.slice(1)) {
    const n = Number(part);
    if (n > 255) return null;
    v = (v << 8n) | BigInt(n);
  }
  return v;
}
function v6Value(s: string): bigint | null {
  if (isIP(s) !== 6) return null;
  const zone = s.indexOf("%");
  const text = zone >= 0 ? s.slice(0, zone) : s;
  let head = text;
  let tail = "";
  const gap = text.indexOf("::");
  if (gap >= 0) {
    head = text.slice(0, gap);
    tail = text.slice(gap + 2);
  }
  const groups = (part: string) => (part ? part.split(":") : []);
  const expand = (g: string[]) => {
    const out: number[] = [];
    for (const x of g) {
      if (x.includes(".")) {
        const v = v4Value(x);
        if (v === null) return null;
        out.push(Number(v >> 16n), Number(v & 0xffffn));
      } else out.push(parseInt(x, 16));
    }
    return out;
  };
  const a = expand(groups(head));
  const b = expand(groups(tail));
  if (!a || !b) return null;
  const fill = gap >= 0 ? 8 - a.length - b.length : 0;
  if (fill < 0 || (gap < 0 && a.length !== 8)) return null;
  const all = [...a, ...Array<number>(fill).fill(0), ...b];
  return all.reduce((v, g) => (v << 16n) | BigInt(g), 0n);
}
/** An address as a number; an IPv4-mapped IPv6 address counts as the IPv4 one. */
function addressOf(ip: string): { v6: boolean; value: bigint } | null {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  const text = mapped ? mapped[1]! : ip;
  const a = v4Value(text);
  if (a !== null) return { v6: false, value: a };
  const b = v6Value(text);
  return b === null ? null : { v6: true, value: b };
}
function parseRange(text: string): Range | null {
  const [addr, prefix] = text.split("/");
  const a = addressOf(addr ?? "");
  if (!a) return null;
  const max = a.v6 ? 128 : 32;
  if (prefix === undefined) return { ...a, bits: a.v6 ? 64 : 32 }; // a phone on IPv6 is known by its /64
  if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > max) return null;
  return { ...a, bits: Number(prefix) };
}
/** True when `ip` is inside any of the ranges. An IPv6 phone is compared by its /64, as its lower half changes. */
export function ipInRanges(ip: string | null, list: readonly string[]): boolean {
  const a = ip ? addressOf(ip) : null;
  if (!a) return false;
  const width = a.v6 ? 128 : 32;
  for (const text of list) {
    const r = parseRange(text);
    if (!r || r.v6 !== a.v6) continue;
    const shift = BigInt(width - r.bits);
    if (a.value >> shift === r.value >> shift) return true;
  }
  return false;
}

/* ---- the circle ---- */

/** Metres between two points on the earth (haversine). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const inCircle = (c: NonNullable<PlaceRules["circle"]>, p: { lat: number; lng: number }) => distanceM(c, p) <= c.radius;

/* ---- the code on a screen, and the tag at the door ---- */

export const CODE_SECONDS = 30;
/** The six digits a screen shows for the 30 seconds that begin at `slot` (a number of 30-second steps), made from a key only the server and that screen's record hold. */
export function codeFor(key: string, slot: number): string {
  const h = createHmac("sha256", key).update(`code|${slot}`).digest();
  return String(h.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}
export const slotOf = (now: number) => Math.floor(now / (CODE_SECONDS * 1000));
/** True when `code` is the one of any of these keys for this 30 seconds or the one before it (a phone's camera takes a moment). */
export function codeMatches(keys: readonly string[], code: unknown, now: number): boolean {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false;
  const slot = slotOf(now);
  return keys.some((k) => [slot, slot - 1].some((s) => safeEqual(codeFor(k, s), code)));
}
/** What a tag at the door carries for a site: the same every time it is touched, until a new tag address is made. */
export const tagToken = (key: string, siteId: string): string =>
  createHmac("sha256", key).update(`tag|${siteId}`).digest("base64url").slice(0, 32);
export function tagMatches(key: string | null, siteId: string, token: unknown): boolean {
  return !!key && typeof token === "string" && safeEqual(tagToken(key, siteId), token);
}
function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/* ---- the decision ---- */

export interface Evidence {
  /** The connection's address as the server sees it. */
  ip: string | null;
  /** A position read once at the tap; used here and dropped. */
  position?: { lat: number; lng: number } | null;
  codeOk: boolean;
  tagOk: boolean;
}
/** What is written on the clock event: which way passed, or that the person was outside and let through. Never a place or an address. */
export type PlaceResult = { method: Method | "anywhere" } | { method: "outside"; flagged: true };
export type Verdict = { ok: true; place: PlaceResult } | { ok: false; why: "off" | "outside"; tried: Method[] };

export function evaluate(rules: PlaceRules, e: Evidence): Verdict {
  if (rules.own === "off") return { ok: false, why: "off", tried: [] };
  if (rules.own === "anywhere") return { ok: true, place: { method: "anywhere" } };
  const passes: Record<Method, boolean> = {
    ip: rules.methods.includes("ip") && ipInRanges(e.ip, rules.ips),
    code: rules.methods.includes("code") && e.codeOk,
    tag: rules.methods.includes("tag") && e.tagOk,
    circle: rules.methods.includes("circle") && !!rules.circle && !!e.position && inCircle(rules.circle, e.position),
  };
  for (const m of METHODS) if (passes[m]) return { ok: true, place: { method: m } };
  if (rules.outside === "flag") return { ok: true, place: { method: "outside", flagged: true } };
  return { ok: false, why: "outside", tried: rules.methods };
}

/** Plain words for a person who was turned away, naming only what this site accepts. */
export function outsideMessage(rules: PlaceRules): string {
  const asks: string[] = [];
  if (rules.methods.includes("ip")) asks.push("connect to the site's WiFi");
  if (rules.methods.includes("circle")) asks.push("allow your location while you are at the site");
  if (rules.methods.includes("code")) asks.push("scan the code on the screen at the site");
  if (rules.methods.includes("tag")) asks.push("touch the tag at the door");
  const list = asks.length <= 1 ? (asks[0] ?? "") : `${asks.slice(0, -1).join(", ")} or ${asks.at(-1)!}`;
  return `You don't seem to be at the site.${list ? ` Please ${list}, then try again.` : ""} Or ask a manager to add your time.`;
}
