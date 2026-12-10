import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, isIPv4 } from "node:net";

/**
 * GET from another host, for recipe pages and Mealie. Private, loopback and
 * link-local addresses are refused (checked on every resolved address and
 * every redirect), so a typed address can't probe the internal network,
 * except `allowHost`: the one server an admin configured on purpose, such as
 * a self-hosted Mealie. FOODCOST_IMPORT_ALLOW_PRIVATE=true lifts the check
 * (tests).
 */
const UA = "foodcost/2 (self-hosted recipe costing app)";
const allowPrivate = () => process.env.FOODCOST_IMPORT_ALLOW_PRIVATE === "true";

function privateV4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number) as [number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/** The eight 16-bit groups of an IPv6 address (with "::" and a trailing dotted IPv4 part expanded), or null. */
function groups6(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0]!;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    if (!isIPv4(dotted[1]!)) return null;
    const [a, b, c, d] = dotted[1]!.split(".").map(Number) as [number, number, number, number];
    s = s.slice(0, -dotted[1]!.length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (h: string) => (h ? h.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)) : []);
  const head = part(halves[0]!);
  const tail = halves.length === 2 ? part(halves[1]!) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 1) return null;
  const all = [...head, ...Array<number>(halves.length === 2 ? fill : 0).fill(0), ...tail];
  return all.some((g) => Number.isNaN(g)) ? null : all;
}
const v4of = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * Loopback, private, link-local, carrier-grade NAT, multicast, documentation
 * and other addresses that are not on the public internet. IPv6 forms that
 * carry an IPv4 address (mapped ::ffff:a.b.c.d, which URLs write as
 * ::ffff:7f00:1; NAT64 64:ff9b::; 6to4 2002::) are judged by that address.
 * Anything that can't be read is treated as private.
 */
export function isPrivateIp(ip: string): boolean {
  if (isIPv4(ip)) return privateV4(ip);
  const g = groups6(ip.replace(/^\[|\]$/g, ""));
  if (!g) return true;
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (zero(0, 6)) return true; // ::, ::1 and the old IPv4-compatible ::a.b.c.d
  if (zero(0, 5) && g[5] === 0xffff) return privateV4(v4of(g[6]!, g[7]!)); // ::ffff:a.b.c.d
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return privateV4(v4of(g[6]!, g[7]!)); // ::ffff:0:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return zero(2, 6) ? privateV4(v4of(g[6]!, g[7]!)) : true; // NAT64
  if (g[0] === 0x2002) return privateV4(v4of(g[1]!, g[2]!)); // 6to4
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true; // Teredo, documentation
  if (g[0] === 0x100 && zero(1, 4)) return true; // discard prefix
  const top = g[0]! >> 8;
  return top === 0xff || (g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xffc0) === 0xfec0;
}

export interface Fetched {
  status: number;
  headers: IncomingHttpHeaders;
  raw: Buffer;
  text: string;
  json: unknown;
}
export interface FetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  allowHost?: string;
}

export function safeGet(url: string, opts: FetchOptions = {}, depth = 0): Promise<Fetched> {
  const { headers = {}, timeoutMs = 12_000, maxBytes = 4 * 1024 * 1024, allowHost = "" } = opts;
  return new Promise((resolve, reject) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return reject(new Error("That isn't a valid web address."));
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return reject(new Error("Only http and https addresses work."));
    const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const allowed = (h: string) => allowPrivate() || (!!allowHost && h === allowHost.toLowerCase());
    if (isIP(host) && !allowed(host) && isPrivateIp(host))
      return reject(new Error("That address is on a private network, which isn't allowed."));
    const lookup = (
      hostname: string,
      options: object,
      cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      dnsLookup(hostname, { ...options, all: true }, (err, list) => {
        if (err) return cb(err, "");
        if (!allowed(hostname.toLowerCase()) && list.some((x) => isPrivateIp(x.address)))
          return cb(Object.assign(new Error("That address is on a private network, which isn't allowed."), { code: "EBLOCKED" }), "");
        if ((options as { all?: boolean }).all) return cb(null, list);
        cb(null, list[0]!.address, list[0]!.family);
      });
    };
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(
      u,
      { method: "GET", headers: { "User-Agent": UA, ...headers }, lookup, timeout: timeoutMs },
      (res) => {
        const code = res.statusCode ?? 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          if (depth >= 3) return reject(new Error("The page redirected too many times."));
          let next: string;
          try {
            next = new URL(res.headers.location, u).toString();
          } catch {
            return reject(new Error("The page sent a bad redirect."));
          }
          // Credentials go only to the same host.
          const sameHost = new URL(next).host === u.host;
          const { Authorization: _a, authorization: _b, ...rest } = headers;
          return safeGet(next, { ...opts, headers: sameHost ? headers : rest }, depth + 1).then(resolve, reject);
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy(new Error("The answer was too large."));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString("utf8");
          let json: unknown = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* not JSON */
          }
          resolve({ status: code, headers: res.headers, raw, text, json });
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("The other server took too long to answer.")));
    req.on("error", (e: NodeJS.ErrnoException) =>
      reject(
        e.code === "EBLOCKED"
          ? e
          : new Error(e.code === "ENOTFOUND" ? "That address can't be found." : `Couldn't reach that address (${e.message}).`),
      ),
    );
    req.end();
  });
}

/** The page's text in its own character set. */
export function pageText(r: Fetched): string {
  const cs = (/charset=([\w-]+)/i.exec(String(r.headers["content-type"] || "")) ||
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(r.raw.subarray(0, 4096).toString("latin1")) ||
    [])[1];
  if (cs && !/^utf-?8$/i.test(cs)) {
    try {
      return new TextDecoder(cs).decode(r.raw);
    } catch {
      /* keep utf-8 */
    }
  }
  return r.text;
}
