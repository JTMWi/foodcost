import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { isPrivateIp } from "@foodcost/db";

export { isPrivateIp };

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

/**
 * GET a big file as a stream (the Open Food Facts dump). The same guard as `safeGet`: every resolved address and every
 * redirect is checked, a private address is refused. `idleMs` is how long the connection may be silent.
 */
export function safeStream(url: string, opts: { headers?: Record<string, string>; idleMs?: number } = {}, depth = 0) {
  const { headers = {}, idleMs = 60_000 } = opts;
  return new Promise<{ status: number; headers: IncomingHttpHeaders; stream: IncomingMessage; stop: (why?: Error) => void }>(
    (resolve, reject) => {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return reject(new Error("That isn't a valid web address."));
      }
      if (u.protocol !== "http:" && u.protocol !== "https:") return reject(new Error("Only http and https addresses work."));
      const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
      if (isIP(host) && !allowPrivate() && isPrivateIp(host))
        return reject(new Error("That address is on a private network, which isn't allowed."));
      const lookup = (
        hostname: string,
        options: object,
        cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
      ) => {
        dnsLookup(hostname, { ...options, all: true }, (err, list) => {
          if (err) return cb(err, "");
          if (!allowPrivate() && list.some((x) => isPrivateIp(x.address)))
            return cb(Object.assign(new Error("That address is on a private network, which isn't allowed."), { code: "EBLOCKED" }), "");
          if ((options as { all?: boolean }).all) return cb(null, list);
          cb(null, list[0]!.address, list[0]!.family);
        });
      };
      const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(
        u,
        { method: "GET", headers: { "User-Agent": UA, ...headers }, lookup, timeout: idleMs },
        (res) => {
          const code = res.statusCode ?? 0;
          if (code >= 300 && code < 400 && res.headers.location) {
            res.resume();
            if (depth >= 3) return reject(new Error("The file redirected too many times."));
            let next: string;
            try {
              next = new URL(res.headers.location, u).toString();
            } catch {
              return reject(new Error("The file sent a bad redirect."));
            }
            return safeStream(next, opts, depth + 1).then(resolve, reject);
          }
          resolve({ status: code, headers: res.headers, stream: res, stop: (why) => req.destroy(why) });
        },
      );
      req.on("timeout", () => req.destroy(new Error("The other server stopped sending.")));
      req.on("error", (e: NodeJS.ErrnoException) =>
        reject(
          e.code === "EBLOCKED"
            ? e
            : new Error(e.code === "ENOTFOUND" ? "That address can't be found." : `Couldn't reach that address (${e.message}).`),
        ),
      );
      req.end();
    },
  );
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
