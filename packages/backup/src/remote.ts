import { createHash, createHmac } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { isPrivateIp } from "@foodcost/importer";
import { BACKUP_UPLOAD_MAX } from "./bundle.ts";

/**
 * Other places to keep backups: S3-compatible storage (AWS S3, MinIO,
 * Backblaze B2, Wasabi, Cloudflare R2...), WebDAV (Nextcloud, a NAS...) and
 * Azure Blob Storage (container address + SAS). No dependencies: requests are
 * signed by hand, as in legacy/backup-remote.js (SigV4 checked against AWS's
 * published example and against the old code). Private addresses are refused
 * unless the location allows them (a NAS on the restaurant's own network).
 */
export type LocationType = "s3" | "webdav" | "azure";
export const LOCATION_TYPES: Record<LocationType, string> = {
  s3: "S3-compatible storage",
  webdav: "WebDAV (Nextcloud, NAS…)",
  azure: "Azure Blob Storage",
};

export interface LocationConfig {
  endpoint?: string;
  region?: string;
  bucket?: string;
  prefix?: string;
  accessKey?: string;
  url?: string;
  username?: string;
  pathStyle?: boolean;
}
export interface RemoteTarget {
  type: LocationType;
  cfg: LocationConfig;
  allowPrivate: boolean;
}
export interface RemoteFile {
  name: string;
  size: number;
  at: number;
}
export interface Provider {
  list(): Promise<RemoteFile[]>;
  put(name: string, body: Buffer): Promise<void>;
  get(name: string): Promise<Buffer>;
  del(name: string): Promise<void>;
}

/** A failure the person can act on; shown as it is. */
export class RemoteError extends Error {}

const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const hmac = (k: string | Buffer, d: string) => createHmac("sha256", k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (p: string) => p.split("/").map(enc).join("/");
const EMPTY = sha("");
const tag = (xml: string, t: string) => new RegExp(`<(?:\\w+:)?${t}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${t}>`).exec(xml)?.[1] ?? "";
const blocks = (xml: string, t: string) => xml.match(new RegExp(`<(?:\\w+:)?${t}[ >][\\s\\S]*?</(?:\\w+:)?${t}>`, "g")) ?? [];
const unxml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const cleanPrefix = (p: unknown) =>
  String(p ?? "")
    .trim()
    .replace(/^\/+|\/+$/g, "");

/** AWS Signature Version 4; `headers` keys in lower case. Returns the Authorization header. */
export function sigV4(o: {
  method: string;
  path: string;
  query?: Record<string, string>;
  headers: Record<string, string>;
  payloadHash: string;
  accessKey: string;
  secretKey: string;
  region: string;
  amzDate: string;
  service?: string;
}): string {
  const service = o.service ?? "s3";
  const date = o.amzDate.slice(0, 8);
  const query = o.query ?? {};
  const cq = Object.keys(query)
    .sort()
    .map((k) => enc(k) + "=" + enc(query[k]!))
    .join("&");
  const names = Object.keys(o.headers).sort();
  const ch = names.map((k) => k + ":" + String(o.headers[k]).trim().replace(/\s+/g, " ") + "\n").join("");
  const sh = names.join(";");
  const creq = [o.method, o.path, cq, ch, sh, o.payloadHash].join("\n");
  const scope = `${date}/${o.region}/${service}/aws4_request`;
  const sts = ["AWS4-HMAC-SHA256", o.amzDate, scope, sha(creq)].join("\n");
  const key = hmac(hmac(hmac(hmac("AWS4" + o.secretKey, date), o.region), service), "aws4_request");
  const sig = createHmac("sha256", key).update(sts).digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${o.accessKey}/${scope}, SignedHeaders=${sh}, Signature=${sig}`;
}

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}
const PRIVATE = "That address is on a private network. Tick “This server is on my own network” to allow it.";

function send(
  t: RemoteTarget,
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: Buffer,
  maxBytes = BACKUP_UPLOAD_MAX,
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return reject(new RemoteError("That address isn't valid."));
    }
    if (u.protocol !== "https:" && u.protocol !== "http:")
      return reject(new RemoteError("The address must start with https:// (or http://)."));
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (!t.allowPrivate && isIP(host) && isPrivateIp(host)) return reject(new RemoteError(PRIVATE));
    const lookup = (
      hostname: string,
      options: object,
      cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      dnsLookup(hostname, { ...options, all: true }, (err, list) => {
        if (err) return cb(err, "");
        if (!t.allowPrivate && list.some((x) => isPrivateIp(x.address)))
          return cb(Object.assign(new Error(PRIVATE), { code: "EBLOCKED" }), "");
        if ((options as { all?: boolean }).all) return cb(null, list);
        cb(null, list[0]!.address, list[0]!.family);
      });
    };
    const h = { ...headers, ...(body ? { "Content-Length": String(body.length) } : {}) };
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(u, { method, headers: h, lookup, timeout: 60_000 }, (res) => {
      const chunks: Buffer[] = [];
      let n = 0;
      res.on("data", (c: Buffer) => {
        n += c.length;
        if (n > maxBytes) req.destroy(new RemoteError("The file there is larger than a backup can be here (256 MB)."));
        else chunks.push(c);
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new RemoteError("The server didn't answer in time.")));
    req.on("error", (e: NodeJS.ErrnoException) =>
      reject(
        e instanceof RemoteError
          ? e
          : new RemoteError(
              e.code === "EBLOCKED"
                ? PRIVATE
                : e.code === "ENOTFOUND"
                  ? "That address can't be found."
                  : e.code === "ECONNREFUSED"
                    ? "The connection was refused."
                    : e.message,
            ),
      ),
    );
    if (body) req.write(body);
    req.end();
  });
}

function failText(r: Answer): string {
  const text = r.body.toString("utf8");
  const detail = unxml(tag(text, "Message") || tag(text, "Code") || "").slice(0, 160);
  const hint =
    r.status === 401 || r.status === 403
      ? "Access was refused: check the keys or password."
      : r.status === 404
        ? "Not found: check the address, bucket or folder."
        : `The server answered ${r.status}.`;
  return detail ? `${hint} (${detail})` : hint;
}
const fail = (r: Answer) => new RemoteError(failText(r));

function s3(t: RemoteTarget, secret: string, clock: () => Date): Provider {
  const cfg = t.cfg;
  const region = (cfg.region || "us-east-1").trim();
  const bucket = (cfg.bucket || "").trim();
  const prefix = cleanPrefix(cfg.prefix);
  if (!bucket) throw new RemoteError("The bucket name is missing.");
  if (!cfg.accessKey || !secret) throw new RemoteError("The access key and secret key are both needed.");
  const pathStyle = cfg.endpoint ? cfg.pathStyle !== false : !!cfg.pathStyle;
  let base = (cfg.endpoint || "").trim().replace(/\/+$/, "");
  if (!base) base = pathStyle ? `https://s3.${region}.amazonaws.com` : `https://${bucket}.s3.${region}.amazonaws.com`;
  let bu: URL;
  try {
    bu = new URL(base);
  } catch {
    throw new RemoteError("That endpoint address isn't valid.");
  }
  const host = pathStyle || !cfg.endpoint ? bu.host : `${bucket}.${bu.host}`;
  const pre = pathStyle ? "/" + enc(bucket) : "";
  const keyOf = (name: string) => (prefix ? prefix + "/" : "") + name;
  async function call(method: string, key: string, query: Record<string, string> = {}, body?: Buffer) {
    const payloadHash = body ? sha(body) : EMPTY;
    const amzDate = clock().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const p = pre + "/" + (key ? encPath(key) : "");
    const headers = { host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
    const auth = sigV4({ method, path: p, query, headers, payloadHash, accessKey: cfg.accessKey!, secretKey: secret, region, amzDate });
    const qs = Object.keys(query)
      .sort()
      .map((k) => enc(k) + "=" + enc(query[k]!))
      .join("&");
    const { host: _h, ...rest } = headers;
    return send(t, method, `${bu.protocol}//${host}${p}${qs ? "?" + qs : ""}`, { ...rest, Authorization: auth }, body);
  }
  return {
    async list() {
      const out: RemoteFile[] = [];
      let token = "";
      for (let i = 0; i < 50; i++) {
        const q: Record<string, string> = { "list-type": "2", prefix: prefix ? prefix + "/" : "" };
        if (token) q["continuation-token"] = token;
        const r = await call("GET", "", q);
        if (r.status !== 200) throw fail(r);
        const x = r.body.toString("utf8");
        for (const c of blocks(x, "Contents")) {
          const k = unxml(tag(c, "Key"));
          out.push({
            name: k.slice(prefix ? prefix.length + 1 : 0),
            size: Number(tag(c, "Size")),
            at: Date.parse(tag(c, "LastModified")) || 0,
          });
        }
        if (tag(x, "IsTruncated") !== "true") break;
        token = unxml(tag(x, "NextContinuationToken"));
        if (!token) break;
      }
      return out.filter((f) => !f.name.includes("/"));
    },
    async put(name, body) {
      const r = await call("PUT", keyOf(name), {}, body);
      if (r.status < 200 || r.status > 299) throw fail(r);
    },
    async get(name) {
      const r = await call("GET", keyOf(name));
      if (r.status !== 200) throw fail(r);
      return r.body;
    },
    async del(name) {
      const r = await call("DELETE", keyOf(name));
      if (r.status !== 204 && r.status !== 200 && r.status !== 404) throw fail(r);
    },
  };
}

function webdav(t: RemoteTarget, secret: string): Provider {
  const base = (t.cfg.url || "").trim().replace(/\/+$/, "");
  if (!base) throw new RemoteError("The WebDAV address is missing.");
  const auth: Record<string, string> =
    t.cfg.username || secret ? { Authorization: "Basic " + Buffer.from(`${t.cfg.username || ""}:${secret || ""}`).toString("base64") } : {};
  const U = (name: string) => base + (name ? "/" + enc(name) : "/");
  // Creates the folder (and the folders above it) when it is missing.
  async function ensure() {
    const u = new URL(base);
    const parts = u.pathname.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const p = `${u.protocol}//${u.host}/${parts.slice(0, i).join("/")}/`;
      const r = await send(t, "PROPFIND", p, { ...auth, Depth: "0" });
      if (r.status === 404) {
        const m = await send(t, "MKCOL", p, auth);
        if (m.status !== 201 && m.status !== 405) throw fail(m);
      }
    }
  }
  return {
    async list() {
      const q = Buffer.from(
        '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:getlastmodified/><d:resourcetype/></d:prop></d:propfind>',
      );
      const r = await send(t, "PROPFIND", U(""), { ...auth, Depth: "1", "Content-Type": "application/xml" }, q);
      if (r.status === 404) return [];
      if (r.status !== 207 && r.status !== 200) throw fail(r);
      const out: RemoteFile[] = [];
      for (const b of blocks(r.body.toString("utf8"), "response")) {
        if (/<(?:\w+:)?collection\s*\/?>/.test(b)) continue;
        let name = unxml(tag(b, "href")).replace(/\/+$/, "").split("/").pop() ?? "";
        try {
          name = decodeURIComponent(name);
        } catch {
          /* keep */
        }
        out.push({ name, size: Number(tag(b, "getcontentlength")) || 0, at: Date.parse(tag(b, "getlastmodified")) || 0 });
      }
      return out;
    },
    async put(name, body) {
      let r = await send(t, "PUT", U(name), auth, body);
      if (r.status === 404 || r.status === 409) {
        await ensure();
        r = await send(t, "PUT", U(name), auth, body);
      }
      if (r.status < 200 || r.status > 299) throw fail(r);
    },
    async get(name) {
      const r = await send(t, "GET", U(name), auth);
      if (r.status !== 200) throw fail(r);
      return r.body;
    },
    async del(name) {
      const r = await send(t, "DELETE", U(name), auth);
      if (r.status > 299 && r.status !== 404) throw fail(r);
    },
  };
}

function azure(t: RemoteTarget, secret: string): Provider {
  const base = (t.cfg.url || "").trim().replace(/\/+$/, "");
  const prefix = cleanPrefix(t.cfg.prefix);
  if (!base) throw new RemoteError("The container address is missing.");
  if (!secret) throw new RemoteError("The access token (SAS) is missing.");
  const sas = secret.replace(/^\?/, "");
  const H = { "x-ms-version": "2021-08-06" };
  const keyOf = (name: string) => (prefix ? prefix + "/" : "") + name;
  const U = (name: string) => `${base}/${encPath(keyOf(name))}?${sas}`;
  return {
    async list() {
      const out: RemoteFile[] = [];
      let marker = "";
      for (let i = 0; i < 50; i++) {
        const r = await send(
          t,
          "GET",
          `${base}?restype=container&comp=list&prefix=${enc(prefix ? prefix + "/" : "")}${marker ? "&marker=" + enc(marker) : ""}&${sas}`,
          H,
        );
        if (r.status !== 200) throw fail(r);
        const x = r.body.toString("utf8");
        for (const b of blocks(x, "Blob")) {
          const k = unxml(tag(b, "Name"));
          out.push({
            name: k.slice(prefix ? prefix.length + 1 : 0),
            size: Number(tag(b, "Content-Length")),
            at: Date.parse(tag(b, "Last-Modified")) || 0,
          });
        }
        marker = unxml(tag(x, "NextMarker"));
        if (!marker) break;
      }
      return out.filter((f) => !f.name.includes("/"));
    },
    async put(name, body) {
      const r = await send(t, "PUT", U(name), { ...H, "x-ms-blob-type": "BlockBlob", "Content-Type": "application/octet-stream" }, body);
      if (r.status !== 201 && r.status !== 200) throw fail(r);
    },
    async get(name) {
      const r = await send(t, "GET", U(name), H);
      if (r.status !== 200) throw fail(r);
      return r.body;
    },
    async del(name) {
      const r = await send(t, "DELETE", U(name), H);
      if (r.status !== 202 && r.status !== 200 && r.status !== 404) throw fail(r);
    },
  };
}

/** Throws RemoteError when the settings are incomplete. */
export function openProvider(t: RemoteTarget, secret: string, clock: () => Date = () => new Date()): Provider {
  if (t.type === "s3") return s3(t, secret, clock);
  if (t.type === "webdav") return webdav(t, secret);
  if (t.type === "azure") return azure(t, secret);
  throw new RemoteError("Choose the kind of location.");
}

/** Lists, writes a small file, reads it back and deletes it. */
export async function testProvider(p: Provider): Promise<{ files: number }> {
  const name = "foodcost-connection-test.txt";
  const body = Buffer.from(`foodcost connection test ${Date.now()}`);
  const files = await p.list();
  await p.put(name, body);
  const back = await p.get(name);
  await p.del(name);
  if (!back.equals(body)) throw new RemoteError("The file read back was different from the one written.");
  return { files: files.length };
}
