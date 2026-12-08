// Barcode services against local stand-in servers (no internet). Usage: node ci/barcode_test.js
const http = require("http");
let bad = 0;
const chk = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log((ok ? "PASS " : "FAIL ") + label + (ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)); };
const hits = [];
const srv = http.createServer((req, res) => {
  hits.push(req.method + " " + req.url + (req.headers.user_key ? " [user_key]" : "") + (req.headers.authorization ? " [auth " + req.headers.authorization + "]" : "") + (req.headers["x-api"] ? " [x-api " + req.headers["x-api"] + "]" : ""));
  const j = (s, o) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  const u = new URL(req.url, "http://x");
  if (u.pathname.startsWith("/api/v2/product/")) {
    const c = u.pathname.split("/").pop().replace(".json", "");
    if (c === "3017620422003") return j(200, { status: 1, product: { product_name: "Nutella", brands: "Ferrero,Other", quantity: "400 g", categories: "Spreads,Sweet", image_front_small_url: "https://img.example/n.jpg" } });
    return j(404, { status: 0 });
  }
  if (u.pathname === "/prod/trial/lookup" || u.pathname === "/prod/v1/lookup") {
    const c = u.searchParams.get("upc");
    if (c === "429") return j(429, {});
    if (c === "012345678905") return j(200, { items: [{ title: "Sparkling water", brand: "Fizz", size: "6 x 330 ml", category: "Food > Drinks", images: ["https://img.example/w.jpg"] }] });
    return j(200, { items: [] });
  }
  if (u.pathname.startsWith("/api/v1/code/")) { if (req.headers.authorization !== "Bearer GKEY") return j(401, {}); return j(200, { product: { name: "Olive oil", brand: "Oro", category: "Food > Oils", specs: [["Net weight", "1 l"]], imageUrl: "https://img.example/o.jpg" } }); }
  if (u.pathname === "/v3/products") { if (u.searchParams.get("key") !== "BKEY") return j(403, {}); return j(200, { products: [{ title: "Basmati rice", brand: "Tilda", size: "5 kg", category: "Food > Rice", images: ["https://img.example/r.jpg"] }] }); }
  if (u.pathname.startsWith("/custom/")) { if (req.headers["x-api"] !== "k1") return j(401, {}); return j(200, { data: { item: { title: "Mystery box", maker: "ACME", pack: "2,5 kg" } } }); }
  if (u.pathname === "/redir") { res.writeHead(302, { Location: "http://127.0.0.1:" + srv.address().port + "/custom/x" }); return res.end(); }
  j(404, {});
});
srv.listen(0, "127.0.0.1", async () => {
  const base = "http://127.0.0.1:" + srv.address().port;
  process.env.BARCODE_ALLOW_PRIVATE = "true";
  process.env.OFF_BASE = base; process.env.UPCITEMDB_BASE = base; process.env.GOUPC_BASE = base; process.env.BARCODELOOKUP_BASE = base;
  const bc = require("../barcode.js");
  const fail = (s, m) => Object.assign(new Error(m), { status: s });
  // sizes
  chk("size 500 g", bc.parseSize("500 g"), { value: 500, unit: "g" });
  chk("size 1,5 l", bc.parseSize("1,5 L"), { value: 1.5, unit: "l" });
  chk("size 6 x 330 ml", bc.parseSize("6 x 330ml"), { value: 1980, unit: "ml" });
  chk("size 33 cl", bc.parseSize("33cl"), { value: 330, unit: "ml" });
  chk("size 12 fl oz", bc.parseSize("12 fl oz"), { value: 12, unit: "fl oz" });
  chk("size 12 pcs", bc.parseSize("12 pcs"), { value: 12, unit: "each" });
  chk("size junk", bc.parseSize("a big one"), null);
  // providers
  const all = (extra) => bc.normalize([{ id: "off", enabled: true }, { id: "upcitemdb", enabled: true }, { id: "goupc", enabled: true, key: "GKEY" }, { id: "barcodelookup", enabled: true, key: "BKEY" }, ...(extra || [])]);
  let r = await bc.lookup("3017620422003", all());
  chk("open food facts", [r.found, r.source, r.product.name, r.product.brand, r.product.packSize, r.product.unit, r.product.category], [true, "off", "Nutella", "Ferrero", 400, "g", "Spreads"]);
  chk("stops at the first service that knows it", hits.filter((h) => h.includes("/prod/")).length, 0);
  bc.clearCache();
  r = await bc.lookup("012345678905", all());
  chk("falls through to UPCitemdb", [r.source, r.product.name, r.product.packSize, r.product.unit, r.product.category, r.tried.map((t) => t.result)], ["upcitemdb", "Sparkling water", 1980, "ml", "Food", ["not found", "found"]]);
  chk("no key: trial endpoint", hits.some((h) => h.startsWith("GET /prod/trial/lookup")), true);
  r = await bc.lookup("429", bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: true }]));
  chk("rate limit is reported, not thrown", [r.found, r.tried[0].result, r.tried[0].error], [false, "error", "Daily limit reached"]);
  r = await bc.lookup("1111111111111", bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: false }, { id: "goupc", enabled: true, key: "GKEY" }]));
  chk("Go-UPC with key", [r.source, r.product.name, r.product.packSize, r.product.unit], ["goupc", "Olive oil", 1, "l"]);
  r = await bc.lookup("2222222222222", bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: false }, { id: "goupc", enabled: true, key: "wrong" }]));
  chk("Go-UPC refused key", [r.found, r.tried[0].error], [false, "The API key was refused"]);
  r = await bc.lookup("3333333333333", bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: false }, { id: "barcodelookup", enabled: true, key: "BKEY" }]));
  chk("Barcode Lookup with key", [r.source, r.product.name, r.product.packSize, r.product.unit], ["barcodelookup", "Basmati rice", 5, "kg"]);
  r = await bc.lookup("4444444444444", bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: false }, { id: "barcodelookup", enabled: true }]));
  chk("service that needs a key and has none", [r.found, r.tried[0].error], [false, "No API key set"]);
  const custom = { id: "custom", enabled: true, url: base + "/custom/{code}", headerName: "X-Api", headerValue: "k1", map: { name: "data.item.title", brand: "data.item.maker", size: "data.item.pack", category: "", image: "" } };
  r = await bc.lookup("5555555555555", bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: false }, custom]));
  chk("custom API with header and field paths", [r.source, r.product.name, r.product.brand, r.product.packSize, r.product.unit], ["custom", "Mystery box", "ACME", 2.5, "kg"]);
  chk("the header was sent", hits.some((h) => h.includes("/custom/5555555555555") && h.includes("[x-api k1]")), true);
  chk("lookups are cached", (await bc.lookup("5555555555555", bc.normalize([custom]))).cached, true);
  // order matters
  bc.clearCache();
  r = await bc.lookup("3017620422003", bc.normalize([{ id: "upcitemdb", enabled: true }, { id: "off", enabled: true }]));
  chk("order of services is respected", r.tried.map((t) => t.provider), ["upcitemdb", "off"]);
  // config handling
  const pub = bc.publicConfig([{ id: "goupc", enabled: true, key: "abcd1234" }]);
  chk("keys are masked in the public view", pub.find((p) => p.id === "goupc").key, "••••1234");
  const merged = bc.mergeConfig([{ id: "goupc", enabled: true, key: "abcd1234" }], { providers: [{ id: "goupc", enabled: true, key: "••••1234" }] }, fail);
  chk("masked key keeps the old value", merged.find((p) => p.id === "goupc").key, "abcd1234");
  let err = null; try { bc.mergeConfig([], { providers: [{ id: "nope" }] }, fail) } catch (e) { err = e.status } chk("unknown provider refused", err, 400);
  err = null; try { bc.mergeConfig([], { providers: [{ id: "custom", enabled: false, url: "http://x/none" }] }, fail) } catch (e) { err = e.status } chk("custom URL needs {code}", err, 400);
  err = null; try { bc.mergeConfig([], { providers: [{ id: "custom", enabled: false, headerName: "bad header" }] }, fail) } catch (e) { err = e.status } chk("bad header name refused", err, 400);
  // SSRF guard
  process.env.BARCODE_ALLOW_PRIVATE = "false";
  const pr = bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: false }, custom]);
  bc.clearCache();
  r = await bc.lookup("6666666666666", pr);
  chk("private addresses are refused", [r.found, r.tried[0].error], [false, "That address is not allowed."]);
  chk("private ranges", ["10.1.2.3", "192.168.0.1", "172.20.0.1", "127.0.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1", "100.64.0.1"].map(bc.isPrivateIp), Array(9).fill(true));
  chk("public addresses are fine", ["8.8.8.8", "1.1.1.1", "2606:4700::1111"].map(bc.isPrivateIp), [false, false, false]);
  const redirCustom = { ...custom, url: base + "/redir?{code}" };
  process.env.BARCODE_ALLOW_PRIVATE = "false";
  r = await bc.lookup("7777777777777", bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: false }, redirCustom]));
  chk("literal private IP in a redirect is refused too", r.found, false);
  const named = { ...custom, url: base.replace("127.0.0.1", "localhost") + "/custom/{code}" };
  bc.clearCache();
  r = await bc.lookup("8888888888888", bc.normalize([{ id: "off", enabled: false }, { id: "upcitemdb", enabled: false }, named]));
  chk("a hostname that resolves to a private address is refused", [r.found, r.tried[0].error], [false, "That address is not allowed."]);
  srv.close();
  console.log(bad ? "FAILED: " + bad : "ALL PASSED"); process.exit(bad ? 1 : 0);
});
