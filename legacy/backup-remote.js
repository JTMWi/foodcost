"use strict";
/* External backup locations: S3-compatible storage (AWS S3, MinIO, Backblaze B2, Wasabi, Cloudflare R2, Oracle Object Storage's S3 API...),
   WebDAV (Nextcloud, ownCloud, a NAS...) and Azure Blob Storage (container SAS address). No dependencies: requests are signed by hand.
   A provider has list(), put(name, buf), get(name), del(name). Every request refuses private addresses unless the location allows them. */
const net = require("net"), http = require("http"), https = require("https"), dns = require("dns"), crypto = require("crypto");
const { isPrivateIp } = require("./barcode");

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (p) => p.split("/").map(enc).join("/");
const EMPTY = sha("");
const tag = (xml, t) => { const m = xml.match(new RegExp(`<(?:\\w+:)?${t}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${t}>`)); return m ? m[1] : ""; };
const blocks = (xml, t) => xml.match(new RegExp(`<(?:\\w+:)?${t}[ >][\\s\\S]*?</(?:\\w+:)?${t}>`, "g")) || [];
const unxml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const cleanPrefix = (p) => String(p || "").trim().replace(/^\/+|\/+$/g, "");

/* AWS Signature Version 4. `headers` keys lower-case; returns the Authorization header value. */
function sigV4({ method, path, query = {}, headers, payloadHash, accessKey, secretKey, region, amzDate, service = "s3" }) {
  const date = amzDate.slice(0, 8);
  const cq = Object.keys(query).sort().map((k) => enc(k) + "=" + enc(query[k])).join("&");
  const names = Object.keys(headers).sort();
  const ch = names.map((k) => k + ":" + String(headers[k]).trim().replace(/\s+/g, " ") + "\n").join(""), sh = names.join(";");
  const creq = [method, path, cq, ch, sh, payloadHash].join("\n");
  const scope = `${date}/${region}/${service}/aws4_request`;
  const sts = ["AWS4-HMAC-SHA256", amzDate, scope, sha(creq)].join("\n");
  const key = hmac(hmac(hmac(hmac("AWS4" + secretKey, date), region), service), "aws4_request");
  const sig = crypto.createHmac("sha256", key).update(sts).digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${sh}, Signature=${sig}`;
}

function send(loc, method, urlStr, headers, body, { timeoutMs = 60000, maxBytes = 700 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(urlStr); } catch { return reject(new Error("That address isn't valid.")); }
    if (u.protocol !== "https:" && u.protocol !== "http:") return reject(new Error("The address must start with https:// (or http://)."));
    const allow = !!loc.allowPrivate || process.env.BARCODE_ALLOW_PRIVATE === "true";
    const lit = u.hostname.replace(/^\[|\]$/g, "");
    if (!allow && net.isIP(lit) && isPrivateIp(lit)) return reject(new Error("That address is on a private network. Tick “This server is on my own network” to allow it."));
    const lookup = (host, o, cb) => dns.lookup(host, { ...o, all: true }, (err, list) => {
      if (err) return cb(err);
      if (!allow && list.some((x) => isPrivateIp(x.address))) return cb(Object.assign(new Error("That address is on a private network. Tick “This server is on my own network” to allow it."), { code: "EBLOCKED" }));
      if (o && o.all) return cb(null, list);
      cb(null, list[0].address, list[0].family);
    });
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(u, { method, headers: { ...headers, ...(body ? { "Content-Length": body.length } : {}) }, lookup, timeout: timeoutMs }, (res) => {
      const chunks = []; let n = 0;
      res.on("data", (c) => { n += c.length; if (n > maxBytes) { req.destroy(new Error("The answer is too large.")); } else chunks.push(c); });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("The server didn't answer in time.")));
    req.on("error", (e) => reject(new Error(/EBLOCKED|private network/.test(e.message + (e.code || "")) ? e.message : e.code === "ENOTFOUND" ? "That address can't be found." : e.code === "ECONNREFUSED" ? "The connection was refused." : e.message)));
    if (body) req.write(body);
    req.end();
  });
}
const failText = (r) => {
  const t = unxml(tag(r.body.toString("utf8"), "Message") || tag(r.body.toString("utf8"), "Code") || "").slice(0, 160);
  const hint = r.status === 401 || r.status === 403 ? "Access was refused: check the keys or password." : r.status === 404 ? "Not found: check the address, bucket or folder." : "The server answered " + r.status + ".";
  return t ? `${hint} (${t})` : hint;
};

/* ---------- S3 ---------- */
function s3(loc, cfg, secret, clock = () => new Date()) {
  const region = (cfg.region || "us-east-1").trim(), bucket = (cfg.bucket || "").trim(), prefix = cleanPrefix(cfg.prefix);
  let base = (cfg.endpoint || "").trim().replace(/\/+$/, "");
  const pathStyle = cfg.endpoint ? cfg.pathStyle !== false : !!cfg.pathStyle;
  if (!bucket) throw new Error("Bucket name is missing.");
  if (!cfg.accessKey || !secret) throw new Error("Access key and secret key are required.");
  if (!base) base = pathStyle ? `https://s3.${region}.amazonaws.com` : `https://${bucket}.s3.${region}.amazonaws.com`;
  const bu = new URL(base);
  const host = pathStyle || !cfg.endpoint ? bu.host : `${bucket}.${bu.host}`;
  const proto = bu.protocol;
  const pre = pathStyle ? "/" + enc(bucket) : "";
  async function call(method, key, query = {}, body) {
    const payloadHash = body ? sha(body) : EMPTY, amzDate = clock().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const p = pre + "/" + (key ? encPath(key) : "");
    const headers = { host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
    const auth = sigV4({ method, path: p === "" ? "/" : p, query, headers, payloadHash, accessKey: cfg.accessKey, secretKey: secret, region, amzDate });
    const qs = Object.keys(query).sort().map((k) => enc(k) + "=" + enc(query[k])).join("&");
    const { host: _h, ...rest } = headers;
    return send(loc, method, `${proto}//${host}${p === "" ? "/" : p}${qs ? "?" + qs : ""}`, { ...rest, Authorization: auth }, body);
  }
  const keyOf = (name) => (prefix ? prefix + "/" : "") + name;
  return {
    async list() {
      const out = []; let token = "";
      for (let i = 0; i < 50; i++) {
        const q = { "list-type": "2", prefix: prefix ? prefix + "/" : "" }; if (token) q["continuation-token"] = token;
        const r = await call("GET", "", q); if (r.status !== 200) throw new Error(failText(r));
        const x = r.body.toString("utf8");
        for (const c of blocks(x, "Contents")) { const k = unxml(tag(c, "Key")); out.push({ name: k.slice(prefix ? prefix.length + 1 : 0), size: Number(tag(c, "Size")), at: Date.parse(tag(c, "LastModified")) || 0 }); }
        if (tag(x, "IsTruncated") !== "true") break; token = unxml(tag(x, "NextContinuationToken")); if (!token) break;
      }
      return out.filter((f) => !f.name.includes("/"));
    },
    async put(name, buf) { const r = await call("PUT", keyOf(name), {}, buf); if (r.status < 200 || r.status > 299) throw new Error(failText(r)); },
    async get(name) { const r = await call("GET", keyOf(name)); if (r.status !== 200) throw new Error(failText(r)); return r.body; },
    async del(name) { const r = await call("DELETE", keyOf(name)); if (r.status !== 204 && r.status !== 200 && r.status !== 404) throw new Error(failText(r)); },
  };
}

/* ---------- WebDAV ---------- */
function webdav(loc, cfg, secret) {
  let base = (cfg.url || "").trim().replace(/\/+$/, "");
  if (!base) throw new Error("The WebDAV address is missing.");
  const auth = cfg.username || secret ? { Authorization: "Basic " + Buffer.from((cfg.username || "") + ":" + (secret || "")).toString("base64") } : {};
  const U = (name) => base + (name ? "/" + enc(name) : "/");
  async function ensure() {   // create the folder (and parents below the address) when it is missing
    const u = new URL(base), parts = u.pathname.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const p = `${u.protocol}//${u.host}/${parts.slice(0, i).join("/")}/`;
      const r = await send(loc, "PROPFIND", p, { ...auth, Depth: "0" });
      if (r.status === 404) { const m = await send(loc, "MKCOL", p, auth); if (m.status !== 201 && m.status !== 405) throw new Error(failText(m)); }
    }
  }
  return {
    async list() {
      const r = await send(loc, "PROPFIND", U(""), { ...auth, Depth: "1", "Content-Type": "application/xml" }, Buffer.from('<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:getlastmodified/><d:resourcetype/></d:prop></d:propfind>'));
      if (r.status === 404) return [];
      if (r.status !== 207 && r.status !== 200) throw new Error(failText(r));
      return blocks(r.body.toString("utf8"), "response").map((b) => {
        if (/<(?:\w+:)?collection\s*\/?>/.test(b)) return null;
        const href = unxml(tag(b, "href")).replace(/\/+$/, ""); let name = href.split("/").pop(); try { name = decodeURIComponent(name); } catch { /* keep */ }
        return { name, size: Number(tag(b, "getcontentlength")) || 0, at: Date.parse(tag(b, "getlastmodified")) || 0 };
      }).filter(Boolean);
    },
    async put(name, buf) {
      let r = await send(loc, "PUT", U(name), auth, buf);
      if (r.status === 404 || r.status === 409) { await ensure(); r = await send(loc, "PUT", U(name), auth, buf); }
      if (r.status < 200 || r.status > 299) throw new Error(failText(r));
    },
    async get(name) { const r = await send(loc, "GET", U(name), auth); if (r.status !== 200) throw new Error(failText(r)); return r.body; },
    async del(name) { const r = await send(loc, "DELETE", U(name), auth); if (r.status > 299 && r.status !== 404) throw new Error(failText(r)); },
  };
}

/* ---------- Azure Blob Storage (container address + shared access signature) ---------- */
function azure(loc, cfg, secret) {
  const base = (cfg.url || "").trim().replace(/\/+$/, ""), prefix = cleanPrefix(cfg.prefix);
  if (!base) throw new Error("The container address is missing.");
  if (!secret) throw new Error("The access token (SAS) is missing.");
  const sas = secret.replace(/^\?/, "");
  const H = { "x-ms-version": "2021-08-06" };
  const keyOf = (name) => (prefix ? prefix + "/" : "") + name;
  const U = (name) => `${base}/${encPath(keyOf(name))}?${sas}`;
  return {
    async list() {
      const out = []; let marker = "";
      for (let i = 0; i < 50; i++) {
        const r = await send(loc, "GET", `${base}?restype=container&comp=list&prefix=${enc(prefix ? prefix + "/" : "")}${marker ? "&marker=" + enc(marker) : ""}&${sas}`, H);
        if (r.status !== 200) throw new Error(failText(r));
        const x = r.body.toString("utf8");
        for (const b of blocks(x, "Blob")) { const k = unxml(tag(b, "Name")); out.push({ name: k.slice(prefix ? prefix.length + 1 : 0), size: Number(tag(b, "Content-Length")), at: Date.parse(tag(b, "Last-Modified")) || 0 }); }
        marker = unxml(tag(x, "NextMarker")); if (!marker) break;
      }
      return out.filter((f) => !f.name.includes("/"));
    },
    async put(name, buf) { const r = await send(loc, "PUT", U(name), { ...H, "x-ms-blob-type": "BlockBlob", "Content-Type": "application/octet-stream" }, buf); if (r.status !== 201 && r.status !== 200) throw new Error(failText(r)); },
    async get(name) { const r = await send(loc, "GET", U(name), H); if (r.status !== 200) throw new Error(failText(r)); return r.body; },
    async del(name) { const r = await send(loc, "DELETE", U(name), H); if (r.status !== 202 && r.status !== 200 && r.status !== 404) throw new Error(failText(r)); },
  };
}

const TYPES = { s3, webdav, azure };
const LABEL = { s3: "S3-compatible storage", webdav: "WebDAV (Nextcloud, NAS…)", azure: "Azure Blob Storage" };
function open(loc, secret, clock) { const f = TYPES[loc.type]; if (!f) throw new Error("Unknown kind of location."); return f(loc, loc.cfg || {}, secret, clock); }
/* Connection test: list, write a small file, read it back, delete it. */
async function test(loc, secret) {
  const p = open(loc, secret), n = "foodcost-connection-test.txt", body = Buffer.from("foodcost connection test " + Date.now());
  const files = await p.list();
  await p.put(n, body);
  const back = await p.get(n);
  await p.del(n);
  if (!back.equals(body)) throw new Error("The file read back was different from the one written.");
  return { files: files.length };
}
module.exports = { open, test, sigV4, TYPES, LABEL };
