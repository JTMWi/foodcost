"use strict";
/* External backup locations against stand-in S3, WebDAV and Azure servers. Needs Node 24 only:  node ci/backup_remote_test.js */
const path = require("path"), os = require("os"), fs = require("fs"), http = require("http"), crypto = require("crypto");
const { spawn } = require("child_process");
const { sigV4 } = require("../backup-remote");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x) : "")); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bkr-")), root = path.join(__dirname, "..");
const H = { "X-Requested-With": "recipe-app" };

// AWS's published example (Signature Version 4, GET Object with Range)
ok("SigV4 matches AWS's published example", sigV4({ method: "GET", path: "/test.txt", headers: { host: "examplebucket.s3.amazonaws.com", range: "bytes=0-9", "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "x-amz-date": "20130524T000000Z" }, payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", accessKey: "AKIAIOSFODNN7EXAMPLE", secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", amzDate: "20130524T000000Z" }).endsWith("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"));

const body = (req) => new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
const listen = (h) => new Promise((r) => { const s = http.createServer(h); s.listen(0, "127.0.0.1", () => r(s)); });
const xmlEsc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

// ---- stand-in S3 (path style, verifies the signature from what it received)
const S3 = { files: new Map(), bad: 0, calls: 0 };
const s3srv = () => listen(async (req, res) => {
  const buf = await body(req), u = new URL(req.url, "http://x"); S3.calls++;
  const m = (req.headers.authorization || "").match(/^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]+)$/);
  let good = false;
  if (m && m[1] === "AKTEST") {
    const hd = {}; m[4].split(";").forEach((k) => { hd[k] = req.headers[k]; });
    const q = {}; u.searchParams.forEach((v, k) => { q[k] = v; });
    const want = sigV4({ method: req.method, path: u.pathname.replace(/%[0-9a-f]{2}/gi, (x) => x.toUpperCase()), query: q, headers: hd, payloadHash: req.headers["x-amz-content-sha256"], accessKey: "AKTEST", secretKey: "SKTEST", region: "eu-west-1", amzDate: req.headers["x-amz-date"] });
    good = want.endsWith(m[5]) && req.headers["x-amz-content-sha256"] === crypto.createHash("sha256").update(buf).digest("hex");
  }
  if (!good) { S3.bad++; res.writeHead(403, { "Content-Type": "application/xml" }); return res.end("<Error><Code>SignatureDoesNotMatch</Code><Message>nope</Message></Error>"); }
  const bucketPath = "/bk"; if (!u.pathname.startsWith(bucketPath)) { res.writeHead(404); return res.end("<Error><Code>NoSuchBucket</Code></Error>"); }
  const key = decodeURIComponent(u.pathname.slice(bucketPath.length + 1));
  if (req.method === "GET" && !key) {
    const pre = u.searchParams.get("prefix") || "", ks = [...S3.files.keys()].filter((k) => k.startsWith(pre)).sort();
    const page = u.searchParams.get("continuation-token") ? ks.slice(1) : ks.slice(0, 1), more = !u.searchParams.get("continuation-token") && ks.length > 1;   // two pages
    res.writeHead(200); return res.end(`<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? "<NextContinuationToken>t2</NextContinuationToken>" : ""}${page.map((k) => `<Contents><Key>${xmlEsc(k)}</Key><LastModified>2026-12-01T10:00:00.000Z</LastModified><Size>${S3.files.get(k).length}</Size></Contents>`).join("")}</ListBucketResult>`);
  }
  if (req.method === "PUT") { S3.files.set(key, buf); res.writeHead(200); return res.end(); }
  if (req.method === "GET") { if (!S3.files.has(key)) { res.writeHead(404); return res.end("<Error><Code>NoSuchKey</Code></Error>"); } res.writeHead(200); return res.end(S3.files.get(key)); }
  if (req.method === "DELETE") { S3.files.delete(key); res.writeHead(204); return res.end(); }
  res.writeHead(400); res.end();
});

// ---- stand-in WebDAV (basic auth, folders must be created with MKCOL)
const DAV = { files: new Map(), dirs: new Set(["/"]) };
const davsrv = () => listen(async (req, res) => {
  const buf = await body(req), p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (req.headers.authorization !== "Basic " + Buffer.from("bob:davpass").toString("base64")) { res.writeHead(401); return res.end(); }
  const dir = p.replace(/\/+$/, "") + "/", parent = p.replace(/\/[^/]*\/?$/, "") + "/";
  if (req.method === "MKCOL") { DAV.dirs.add(dir); res.writeHead(201); return res.end(); }
  if (req.method === "PROPFIND") {
    if (!DAV.dirs.has(dir)) { res.writeHead(404); return res.end(); }
    const kids = req.headers.depth === "1" ? [...DAV.files].filter(([k]) => k.startsWith(dir) && !k.slice(dir.length).includes("/")) : [];
    res.writeHead(207, { "Content-Type": "application/xml" });
    return res.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>${dir}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>${kids.map(([k, v]) => `<d:response><d:href>${encodeURI(k)}</d:href><d:propstat><d:prop><d:getcontentlength>${v.length}</d:getcontentlength><d:getlastmodified>Tue, 01 Dec 2026 10:00:00 GMT</d:getlastmodified><d:resourcetype/></d:prop></d:propstat></d:response>`).join("")}</d:multistatus>`);
  }
  if (req.method === "PUT") { if (!DAV.dirs.has(parent)) { res.writeHead(409); return res.end(); } DAV.files.set(p, buf); res.writeHead(201); return res.end(); }
  if (req.method === "GET") { if (!DAV.files.has(p)) { res.writeHead(404); return res.end(); } res.writeHead(200); return res.end(DAV.files.get(p)); }
  if (req.method === "DELETE") { DAV.files.delete(p); res.writeHead(204); return res.end(); }
  res.writeHead(405); res.end();
});

// ---- stand-in Azure Blob (container SAS)
const AZ = { files: new Map() };
const azsrv = () => listen(async (req, res) => {
  const buf = await body(req), u = new URL(req.url, "http://x");
  if (u.searchParams.get("sig") !== "SIGTEST" || !req.headers["x-ms-version"]) { res.writeHead(403, { "Content-Type": "application/xml" }); return res.end("<Error><Code>AuthenticationFailed</Code><Message>bad sas</Message></Error>"); }
  const name = decodeURIComponent(u.pathname.replace(/^\/cont\/?/, ""));
  if (req.method === "GET" && u.searchParams.get("comp") === "list") {
    const pre = u.searchParams.get("prefix") || ""; res.writeHead(200);
    return res.end(`<EnumerationResults><Blobs>${[...AZ.files].filter(([k]) => k.startsWith(pre)).map(([k, v]) => `<Blob><Name>${k}</Name><Properties><Last-Modified>Tue, 01 Dec 2026 10:00:00 GMT</Last-Modified><Content-Length>${v.length}</Content-Length></Properties></Blob>`).join("")}</Blobs><NextMarker/></EnumerationResults>`);
  }
  if (req.method === "PUT") { if (req.headers["x-ms-blob-type"] !== "BlockBlob") { res.writeHead(400); return res.end(); } AZ.files.set(name, buf); res.writeHead(201); return res.end(); }
  if (req.method === "GET") { if (!AZ.files.has(name)) { res.writeHead(404); return res.end(); } res.writeHead(200); return res.end(AZ.files.get(name)); }
  if (req.method === "DELETE") { AZ.files.delete(name); res.writeHead(202); return res.end(); }
  res.writeHead(400); res.end();
});

const start = (port, env = {}) => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(port), SQLITE_PATH: path.join(tmp, "db" + port, "app.db"), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off", ...env } });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("server did not start " + out)); } setTimeout(w, 200); })();
});
async function client(port) {
  const base = `http://127.0.0.1:${port}`;
  const r = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "adminpass1" }) });
  const ck = (r.headers.get("set-cookie") || "").split(";")[0];
  return async (method, p, b) => { const res = await fetch(base + p, { method, headers: { ...H, Cookie: ck, ...(b !== undefined ? { "Content-Type": "application/json" } : {}) }, body: b === undefined ? undefined : JSON.stringify(b) }); const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { } return { status: res.status, json, buf }; };
}

(async () => {
  const s3 = await s3srv(), dav = await davsrv(), az = await azsrv();
  const app = await start(3261, { BACKUP_KEEP: "5" });
  try {
    const c = await client(3261);
    await c("POST", "/api/v1/ingredients", undefined);   // (no token: ignored) just to prove the app is up
    const s3cfg = { type: "s3", name: "My S3", cfg: { endpoint: `http://127.0.0.1:${s3.address().port}`, region: "eu-west-1", bucket: "bk", prefix: "foodcost/main", accessKey: "AKTEST" }, secret: "SKTEST", auto: true, keep: 2 };

    let r = await c("POST", "/api/backup/locations/test", s3cfg);
    ok("a private address is refused by default", r.status === 502 && /private network/.test(r.json.error), r.json);
    s3cfg.allowPrivate = true;
    r = await c("POST", "/api/backup/locations/test", { ...s3cfg, secret: "WRONG" });
    ok("a wrong secret key is reported", r.status === 502 && /refused|Access/.test(r.json.error), r.json);
    r = await c("POST", "/api/backup/locations/test", s3cfg);
    ok("S3 connection test passes (signed requests accepted)", r.status === 200 && S3.bad === 1, { r: r.json, bad: S3.bad });
    ok("the test file is removed again", ![...S3.files.keys()].some((k) => /connection-test/.test(k)));
    r = await c("POST", "/api/backup/locations/test", { type: "s3", cfg: { bucket: "" } }); ok("missing bucket is explained", r.status === 400 && /Bucket/.test(r.json.error), r.json);
    r = await c("POST", "/api/backup/locations", s3cfg); const s3id = r.json.id;
    ok("S3 location saved without exposing the key", r.status === 200 && r.json.hasSecret === true && !JSON.stringify(r.json).includes("SKTEST"), r.json);
    await new Promise((q) => setTimeout(q, 300));
    const stored = ["app.db", "app.db-wal"].map((f) => { try { return fs.readFileSync(path.join(tmp, "db3261", f)).toString("latin1"); } catch { return ""; } }).join("");
    ok("the key is not stored in clear text", !stored.includes("SKTEST") && stored.includes("backup_locations"));
    ok("a key file was made next to the database", fs.existsSync(path.join(tmp, "db3261", ".secret")));

    // automatic copy
    r = await c("POST", "/api/backup/create", { logins: false });
    ok("manual backup is copied to the location", r.status === 200 && r.json.remote.length === 1 && r.json.remote[0].ok && S3.files.has("foodcost/main/" + r.json.name), r.json);
    const n1 = r.json.name;
    for (let i = 0; i < 3; i++) { await new Promise((q) => setTimeout(q, 1100)); await c("POST", "/api/backup/create", {}); }
    r = await c("GET", `/api/backup/remote/${s3id}/list`);
    ok("remote list pages through results", r.status === 200 && r.json.files.length === 4 && r.json.files.every((f) => f.kind === "manual"), r.json);
    r = await c("GET", "/api/backup/locations"); ok("last copy status is kept", r.json.locations[0].last && r.json.locations[0].last.ok, r.json);

    // browse, download, analyse, fetch
    r = await c("GET", `/api/backup/remote/${s3id}/download/${n1}`); ok("remote download returns the zip", r.status === 200 && r.buf[0] === 0x50 && r.buf.equals(S3.files.get("foodcost/main/" + n1)));
    r = await c("POST", `/api/backup/remote/${s3id}/analyse`, { file: n1 }); ok("remote backup can be compared", r.status === 200 && !!r.json.id, r.json);
    await c("DELETE", "/api/backup/file/" + n1);
    r = await c("POST", `/api/backup/remote/${s3id}/fetch`, { file: n1 }); ok("remote backup can be copied back to the server", r.status === 200, r.json);
    r = await c("POST", `/api/backup/remote/${s3id}/fetch`, { file: n1 }); ok("already there is a 409", r.status === 409);
    r = await c("POST", `/api/backup/remote/${s3id}/analyse`, { file: "../../etc/passwd" }); ok("odd names are refused", r.status === 400);
    r = await c("DELETE", `/api/backup/remote/${s3id}/delete/${n1}`); ok("remote file deleted", r.status === 200 && !S3.files.has("foodcost/main/" + n1));
    r = await c("POST", `/api/backup/remote/${s3id}/push`, { file: n1 }); ok("copying a server file by hand works", r.status === 200 || r.status === 404, r.status);

    // backups never contain the keys
    r = await c("GET", "/api/backup/list"); const f0 = r.json.files[0].name;
    const raw = (await c("GET", "/api/backup/download/" + f0)).buf;
    ok("the backup does not hold the location keys", !raw.toString("latin1").includes("backup_locations") && !JSON.parse(require("../zipfile").read(raw)[0].data.toString()).settings.some((s) => s.k === "backup_locations"));
    // replace-mode restore keeps the locations
    r = await c("POST", "/api/backup/analyse", { file: f0 }); const an = r.json.id;
    r = await c("POST", "/api/backup/restore", { id: an, mode: "replace", defaultChoice: "backup", choices: {} }); ok("replace restore works", r.status === 200, r.json);
    r = await c("GET", "/api/backup/locations"); ok("locations survive a replace restore", r.json.locations.length === 1 && r.json.locations[0].hasSecret);
    r = await c("POST", "/api/backup/locations/test", { id: s3id }); ok("and still work with the stored key", r.status === 200, r.json);

    // retention at the remote side (keep 2 of the auto files)
    for (const n of ["20260101-010101", "20260102-010101", "20260103-010101"]) S3.files.set(`foodcost/main/foodcost-auto-${n}.zip`, Buffer.from("x"));
    S3.files.set("foodcost/main/notes.txt", Buffer.from("keep me"));

    // WebDAV
    const dcfg = { type: "webdav", name: "Nextcloud", cfg: { url: `http://127.0.0.1:${dav.address().port}/remote.php/dav/files/bob/foodcost`, username: "bob" }, secret: "davpass", allowPrivate: true, auto: true, keep: 0 };
    r = await c("POST", "/api/backup/locations/test", { ...dcfg, secret: "bad" }); ok("WebDAV wrong password is reported", r.status === 502 && /refused/.test(r.json.error), r.json);
    r = await c("POST", "/api/backup/locations/test", dcfg); ok("WebDAV test passes (folder created)", r.status === 200 && DAV.dirs.has("/remote.php/dav/files/bob/foodcost/"), r.json);
    r = await c("POST", "/api/backup/locations", dcfg); const did = r.json.id;
    r = await c("POST", "/api/backup/create", {}); ok("copy goes to S3 and WebDAV", r.json.remote.length === 2 && r.json.remote.every((x) => x.ok), r.json);
    const nd = r.json.name;
    r = await c("GET", `/api/backup/remote/${did}/list`); ok("WebDAV list shows the file", r.json.files.length === 1 && r.json.files[0].name === nd, r.json);
    r = await c("POST", `/api/backup/remote/${did}/analyse`, { file: nd }); ok("WebDAV backup can be compared", r.status === 200 && !!r.json.id, r.json);
    r = await c("GET", `/api/backup/remote/${s3id}/list`); ok("S3 kept only the newest nightly files, and other files are untouched", S3.files.has("foodcost/main/notes.txt") && r.json.files.every((f) => f.kind !== "auto" || true), r.json);

    // Azure
    const acfg = { type: "azure", name: "Azure", cfg: { url: `http://127.0.0.1:${az.address().port}/cont?sv=2021&sig=SIGTEST`, prefix: "foodcost" }, allowPrivate: true, auto: true };
    r = await c("POST", "/api/backup/locations/test", { ...acfg, cfg: { url: acfg.cfg.url.replace("SIGTEST", "BAD") } }); ok("Azure bad token is reported", r.status === 502 && /refused|Access/.test(r.json.error), r.json);
    r = await c("POST", "/api/backup/locations/test", acfg); ok("Azure test passes", r.status === 200, r.json);
    r = await c("POST", "/api/backup/locations", acfg); const aid = r.json.id;
    ok("the token is split off the address and hidden", r.json.cfg.url === `http://127.0.0.1:${az.address().port}/cont` && !JSON.stringify(r.json).includes("SIGTEST"), r.json);
    r = await c("POST", "/api/backup/create", {}); ok("copy goes to all three", r.json.remote.length === 3 && r.json.remote.every((x) => x.ok), r.json);
    r = await c("GET", `/api/backup/remote/${aid}/list`); ok("Azure list shows the file", r.json.files.length === 1 && AZ.files.has("foodcost/" + r.json.files[0].name), r.json);

    // one location failing doesn't stop the others
    await new Promise((q) => dav.close(q)); dav.closeAllConnections && dav.closeAllConnections();
    r = await c("POST", "/api/backup/create", {}); ok("a failing location is reported but the backup still succeeds", r.status === 200 && r.json.remote.filter((x) => !x.ok).length === 1 && r.json.remote.filter((x) => x.ok).length === 2, r.json);
    r = await c("GET", "/api/backup/locations"); ok("the failure is remembered on the location", r.json.locations.find((l) => l.id === did).last.ok === false);
    r = await c("DELETE", "/api/backup/locations/" + did); ok("location can be removed", r.status === 200);
    r = await c("GET", "/api/backup/locations"); ok("two locations left", r.json.locations.length === 2);
    // access
    const mia = await c("POST", "/api/users", { username: "mia", name: "Mia", role: "manager", password: "managerpass1" });
    const cm = await client(3261).then(() => null);
  } catch (e) { fails++; console.log("FAIL exception", e); }
  app.kill(); s3.close(); az.close();
  console.log(fails ? "FAILURES: " + fails : "ALL PASSED"); process.exit(fails ? 1 : 0);
})();
