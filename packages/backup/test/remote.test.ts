import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openProvider, sigV4, testProvider, type RemoteTarget } from "../src/index.ts";

/** Backup locations against stand-in S3, WebDAV and Azure servers. */

const body = (req: IncomingMessage) =>
  new Promise<Buffer>((r) => {
    const c: Buffer[] = [];
    req.on("data", (d: Buffer) => c.push(d));
    req.on("end", () => r(Buffer.concat(c)));
  });
const servers: Server[] = [];
const listen = (h: RequestListener) =>
  new Promise<string>((r) => {
    const s = createServer(h);
    servers.push(s);
    s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(s.address() as { port: number }).port}`));
  });
const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

const S3 = { files: new Map<string, Buffer>(), bad: 0 };
const DAV = { files: new Map<string, Buffer>(), dirs: new Set(["/"]) };
const AZ = { files: new Map<string, Buffer>() };
let s3url = "",
  davurl = "",
  azurl = "";

beforeAll(async () => {
  // S3, path style; checks the signature from what it received.
  s3url = await listen(async (req, res) => {
    const buf = await body(req);
    const u = new URL(req.url!, "http://x");
    const m =
      /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]+)$/.exec(
        req.headers.authorization || "",
      );
    let good = false;
    if (m && m[1] === "AKTEST") {
      const hd: Record<string, string> = {};
      for (const k of m[4]!.split(";")) hd[k] = String(req.headers[k]);
      const q: Record<string, string> = {};
      u.searchParams.forEach((v, k) => {
        q[k] = v;
      });
      const want = sigV4({
        method: req.method!,
        path: u.pathname.replace(/%[0-9a-f]{2}/gi, (x) => x.toUpperCase()),
        query: q,
        headers: hd,
        payloadHash: String(req.headers["x-amz-content-sha256"]),
        accessKey: "AKTEST",
        secretKey: "SKTEST",
        region: "eu-west-1",
        amzDate: String(req.headers["x-amz-date"]),
      });
      good = want.endsWith(m[5]!) && req.headers["x-amz-content-sha256"] === createHash("sha256").update(buf).digest("hex");
    }
    if (!good) {
      S3.bad++;
      res.writeHead(403, { "Content-Type": "application/xml" });
      return res.end("<Error><Code>SignatureDoesNotMatch</Code><Message>nope</Message></Error>");
    }
    if (!u.pathname.startsWith("/bk")) {
      res.writeHead(404);
      return res.end("<Error><Code>NoSuchBucket</Code></Error>");
    }
    const key = decodeURIComponent(u.pathname.slice(4));
    if (req.method === "GET" && !key) {
      const pre = u.searchParams.get("prefix") || "";
      const ks = [...S3.files.keys()].filter((k) => k.startsWith(pre)).sort();
      const second = !!u.searchParams.get("continuation-token");
      const page = second ? ks.slice(1) : ks.slice(0, 1);
      const more = !second && ks.length > 1;
      res.writeHead(200);
      return res.end(
        `<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? "<NextContinuationToken>t2</NextContinuationToken>" : ""}${page.map((k) => `<Contents><Key>${xmlEsc(k)}</Key><LastModified>2026-12-01T10:00:00.000Z</LastModified><Size>${S3.files.get(k)!.length}</Size></Contents>`).join("")}</ListBucketResult>`,
      );
    }
    if (req.method === "PUT") {
      S3.files.set(key, buf);
      res.writeHead(200);
      return res.end();
    }
    if (req.method === "GET") {
      if (!S3.files.has(key)) {
        res.writeHead(404);
        return res.end("<Error><Code>NoSuchKey</Code></Error>");
      }
      res.writeHead(200);
      return res.end(S3.files.get(key));
    }
    if (req.method === "DELETE") {
      S3.files.delete(key);
      res.writeHead(204);
      return res.end();
    }
    res.writeHead(400);
    res.end();
  });
  // WebDAV: basic auth, folders made with MKCOL.
  davurl = await listen(async (req, res) => {
    const buf = await body(req);
    const p = decodeURIComponent(new URL(req.url!, "http://x").pathname);
    if (req.headers.authorization !== "Basic " + Buffer.from("bob:davpass").toString("base64")) {
      res.writeHead(401);
      return res.end();
    }
    const dir = p.replace(/\/+$/, "") + "/";
    const parent = p.replace(/\/[^/]*\/?$/, "") + "/";
    if (req.method === "MKCOL") {
      DAV.dirs.add(dir);
      res.writeHead(201);
      return res.end();
    }
    if (req.method === "PROPFIND") {
      if (!DAV.dirs.has(dir)) {
        res.writeHead(404);
        return res.end();
      }
      const kids = req.headers.depth === "1" ? [...DAV.files].filter(([k]) => k.startsWith(dir) && !k.slice(dir.length).includes("/")) : [];
      res.writeHead(207, { "Content-Type": "application/xml" });
      return res.end(
        `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>${dir}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>${kids.map(([k, v]) => `<d:response><d:href>${encodeURI(k)}</d:href><d:propstat><d:prop><d:getcontentlength>${v.length}</d:getcontentlength><d:getlastmodified>Tue, 01 Dec 2026 10:00:00 GMT</d:getlastmodified><d:resourcetype/></d:prop></d:propstat></d:response>`).join("")}</d:multistatus>`,
      );
    }
    if (req.method === "PUT") {
      if (!DAV.dirs.has(parent)) {
        res.writeHead(409);
        return res.end();
      }
      DAV.files.set(p, buf);
      res.writeHead(201);
      return res.end();
    }
    if (req.method === "GET") {
      if (!DAV.files.has(p)) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200);
      return res.end(DAV.files.get(p));
    }
    if (req.method === "DELETE") {
      DAV.files.delete(p);
      res.writeHead(204);
      return res.end();
    }
    res.writeHead(405);
    res.end();
  });
  // Azure Blob with a container SAS.
  azurl = await listen(async (req, res) => {
    const buf = await body(req);
    const u = new URL(req.url!, "http://x");
    if (u.searchParams.get("sig") !== "SIGTEST" || !req.headers["x-ms-version"]) {
      res.writeHead(403, { "Content-Type": "application/xml" });
      return res.end("<Error><Code>AuthenticationFailed</Code><Message>bad sas</Message></Error>");
    }
    const name = decodeURIComponent(u.pathname.replace(/^\/cont\/?/, ""));
    if (req.method === "GET" && u.searchParams.get("comp") === "list") {
      const pre = u.searchParams.get("prefix") || "";
      res.writeHead(200);
      return res.end(
        `<EnumerationResults><Blobs>${[...AZ.files]
          .filter(([k]) => k.startsWith(pre))
          .map(
            ([k, v]) =>
              `<Blob><Name>${k}</Name><Properties><Last-Modified>Tue, 01 Dec 2026 10:00:00 GMT</Last-Modified><Content-Length>${v.length}</Content-Length></Properties></Blob>`,
          )
          .join("")}</Blobs><NextMarker/></EnumerationResults>`,
      );
    }
    if (req.method === "PUT") {
      if (req.headers["x-ms-blob-type"] !== "BlockBlob") {
        res.writeHead(400);
        return res.end();
      }
      AZ.files.set(name, buf);
      res.writeHead(201);
      return res.end();
    }
    if (req.method === "GET") {
      if (!AZ.files.has(name)) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200);
      return res.end(AZ.files.get(name));
    }
    if (req.method === "DELETE") {
      AZ.files.delete(name);
      res.writeHead(202);
      return res.end();
    }
    res.writeHead(400);
    res.end();
  });
});
afterAll(() => Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r())))));

describe("backup locations", () => {
  it("signs requests like AWS's published example, and odd paths and queries the same as before", () => {
    const ex = {
      method: "GET",
      path: "/test.txt",
      payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      accessKey: "AKIAIOSFODNN7EXAMPLE",
      headers: {
        host: "examplebucket.s3.amazonaws.com",
        range: "bytes=0-9",
        "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        "x-amz-date": "20130524T000000Z",
      },
      secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      region: "us-east-1",
      amzDate: "20130524T000000Z",
    };
    expect(sigV4(ex).endsWith("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")).toBe(true);
    const signed: string[] = [];
    for (let i = 0; i < 50; i++) {
      const o = {
        ...ex,
        path: `/b/k ${i}/ü(${i})`,
        query: { prefix: `p/${i}`, "list-type": "2", x: "a b!" },
        region: ["eu-west-1", "auto"][i % 2]!,
        secretKey: `s${i}*'`,
      };
      signed.push(sigV4(o).slice(-64));
    }
    expect(signed).toMatchSnapshot();
  });

  it("writes, lists over two pages, reads and deletes on S3", async () => {
    const t: RemoteTarget = {
      type: "s3",
      cfg: { endpoint: s3url, region: "eu-west-1", bucket: "bk", prefix: "/foodcost/", accessKey: "AKTEST" },
      allowPrivate: true,
    };
    const p = openProvider(t, "SKTEST");
    expect(await testProvider(p)).toEqual({ files: 0 });
    await p.put("foodcost-auto-20261201-023000.zip", Buffer.from("one"));
    await p.put("foodcost-manual-20261202-090000.zip", Buffer.from("two!"));
    const list = await p.list();
    expect(list.map((f) => [f.name, f.size])).toEqual([
      ["foodcost-auto-20261201-023000.zip", 3],
      ["foodcost-manual-20261202-090000.zip", 4],
    ]);
    expect(String(await p.get("foodcost-manual-20261202-090000.zip"))).toBe("two!");
    await p.del("foodcost-auto-20261201-023000.zip");
    expect((await p.list()).length).toBe(1);
    expect([...S3.files.keys()]).toEqual(["foodcost/foodcost-manual-20261202-090000.zip"]);
    expect(S3.bad).toBe(0);
    await expect(openProvider(t, "wrong").list()).rejects.toThrow(/Access was refused.*nope/);
  });

  it("creates missing WebDAV folders and refuses private addresses unless allowed", async () => {
    const t: RemoteTarget = {
      type: "webdav",
      cfg: { url: `${davurl}/remote.php/dav/files/bob/backups`, username: "bob" },
      allowPrivate: true,
    };
    const p = openProvider(t, "davpass");
    await p.put("foodcost-manual-20261202-090000.zip", Buffer.from("dav"));
    expect(DAV.dirs.has("/remote.php/dav/files/bob/backups/")).toBe(true);
    expect((await p.list()).map((f) => f.name)).toEqual(["foodcost-manual-20261202-090000.zip"]);
    expect(String(await p.get("foodcost-manual-20261202-090000.zip"))).toBe("dav");
    await expect(openProvider({ ...t, allowPrivate: false }, "davpass").list()).rejects.toThrow(/private network/);
    await expect(openProvider(t, "nope").list()).rejects.toThrow(/Access was refused/);
  });

  it("uses an Azure container SAS", async () => {
    const t: RemoteTarget = { type: "azure", cfg: { url: `${azurl}/cont`, prefix: "fc" }, allowPrivate: true };
    const p = openProvider(t, "?sv=2022&sig=SIGTEST");
    expect(await testProvider(p)).toEqual({ files: 0 });
    await p.put("foodcost-auto-20261201-023000.zip.enc", Buffer.from("az"));
    expect([...AZ.files.keys()]).toEqual(["fc/foodcost-auto-20261201-023000.zip.enc"]);
    expect((await p.list())[0]).toMatchObject({ name: "foodcost-auto-20261201-023000.zip.enc", size: 2 });
    await expect(openProvider(t, "sig=bad").list()).rejects.toThrow(/Access was refused.*bad sas/);
    expect(() => openProvider({ ...t, cfg: {} }, "x")).toThrow(/container address is missing/);
  });
});
