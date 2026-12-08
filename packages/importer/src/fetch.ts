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

export function isPrivateIp(ip: string): boolean {
  if (isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const s = ip.toLowerCase();
  if (s === "::1" || s === "::") return true;
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) return isPrivateIp(m[1]!);
  return /^(fc|fd|fe[89ab])/.test(s);
}

export interface Fetched { status: number; headers: IncomingHttpHeaders; raw: Buffer; text: string; json: unknown }
export interface FetchOptions { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number; allowHost?: string }

export function safeGet(url: string, opts: FetchOptions = {}, depth = 0): Promise<Fetched> {
  const { headers = {}, timeoutMs = 12_000, maxBytes = 4 * 1024 * 1024, allowHost = "" } = opts;
  return new Promise((resolve, reject) => {
    let u: URL;
    try { u = new URL(url); } catch { return reject(new Error("That isn't a valid web address.")); }
    if (u.protocol !== "http:" && u.protocol !== "https:") return reject(new Error("Only http and https addresses work."));
    const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const allowed = (h: string) => allowPrivate() || (!!allowHost && h === allowHost.toLowerCase());
    if (isIP(host) && !allowed(host) && isPrivateIp(host)) return reject(new Error("That address is on a private network, which isn't allowed."));
    const lookup = (hostname: string, options: object, cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) => {
      dnsLookup(hostname, { ...options, all: true }, (err, list) => {
        if (err) return cb(err, "");
        if (!allowed(hostname.toLowerCase()) && list.some((x) => isPrivateIp(x.address))) return cb(Object.assign(new Error("That address is on a private network, which isn't allowed."), { code: "EBLOCKED" }), "");
        if ((options as { all?: boolean }).all) return cb(null, list);
        cb(null, list[0]!.address, list[0]!.family);
      });
    };
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(u, { method: "GET", headers: { "User-Agent": UA, ...headers }, lookup, timeout: timeoutMs }, (res) => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (depth >= 3) return reject(new Error("The page redirected too many times."));
        let next: string;
        try { next = new URL(res.headers.location, u).toString(); } catch { return reject(new Error("The page sent a bad redirect.")); }
        // Credentials go only to the same host.
        const sameHost = new URL(next).host === u.host;
        const { Authorization: _a, authorization: _b, ...rest } = headers;
        return safeGet(next, { ...opts, headers: sameHost ? headers : rest }, depth + 1).then(resolve, reject);
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > maxBytes) { req.destroy(new Error("The answer was too large.")); return; } chunks.push(c); });
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString("utf8");
        let json: unknown = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: code, headers: res.headers, raw, text, json });
      });
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("The other server took too long to answer.")));
    req.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "EBLOCKED" ? e : new Error(e.code === "ENOTFOUND" ? "That address can't be found." : `Couldn't reach that address (${e.message}).`)));
    req.end();
  });
}

/** The page's text in its own character set. */
export function pageText(r: Fetched): string {
  const cs = (/charset=([\w-]+)/i.exec(String(r.headers["content-type"] || "")) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(r.raw.subarray(0, 4096).toString("latin1")) || [])[1];
  if (cs && !/^utf-?8$/i.test(cs)) { try { return new TextDecoder(cs).decode(r.raw); } catch { /* keep utf-8 */ } }
  return r.text;
}
