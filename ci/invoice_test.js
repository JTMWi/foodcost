"use strict";
/* Invoice and delivery-note import, end to end against real app servers (SQLite) and stand-in services. Needs Node 24:  node ci/invoice_test.js
   Set SKIP_OCR=1 to skip the Tesseract install (it needs the npm registry). */
const path = require("path"), os = require("os"), fs = require("fs"), http = require("http");
const { spawn } = require("child_process");
const zip = require("../zipfile");
const R = require("../invoice-read");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 600) : "")); } };
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-4;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inv-")), root = path.join(__dirname, "..");
const procs = [];
const start = (port, env = {}) => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(port), SQLITE_PATH: path.join(tmp, "db" + port, "app.db"), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off", ...env } });
  procs.push(p); const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("server did not start " + out)); } setTimeout(w, 200); })();
});
const H = { "X-Requested-With": "recipe-app" };
async function client(port, user = "admin", pw = "adminpass1") {
  const base = `http://127.0.0.1:${port}`;
  const r = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: user, password: pw }) });
  const ck = (r.headers.get("set-cookie") || "").split(";")[0];
  const call = async (method, p, body, raw) => {
    const h = { ...H, Cookie: ck }; if (raw) h["Content-Type"] = "application/octet-stream"; else if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + p, { method, headers: h, body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
    const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { }
    return { status: res.status, json, buf };
  };
  return { call, v1: (m, p, b) => call(m, "/api/v1" + p, b), preview: (file, q) => call("POST", "/api/v1/invoices/preview?" + new URLSearchParams(q).toString(), undefined, file) };
}
const fx = (n) => fs.readFileSync(path.join(__dirname, "fixtures", n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* a small workbook: header row, three lines */
function xlsx(rows) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const sheet = '<?xml version="1.0"?><worksheet><sheetData>' + rows.map((r, i) => `<row r="${i + 1}">` + r.map((v, j) => typeof v === "number" ? `<c r="${String.fromCharCode(65 + j)}${i + 1}"><v>${v}</v></c>` : `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join("") + "</row>").join("") + "</sheetData></worksheet>";
  return zip.write([
    { name: "xl/workbook.xml", data: Buffer.from('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>') },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheet) },
  ]);
}

(async () => {
  /* ---------- the readers on their own ---------- */
  ok("money: European and English numbers", R.money("1.234,56") === 1234.56 && R.money("1,234.56") === 1234.56 && R.money("€ 12,50") === 12.5 && R.money("27,40") === 27.4 && R.money("0.125") === 0.125 && R.money("abc") === null);
  const tl = R.parseTextLine("FL25  Bloem tarwe 25 kg  2  € 34,50 € 69,00");
  ok("a text line splits into article, description, quantity, price, total", tl && tl.sku === "FL25" && tl.description === "Bloem tarwe 25 kg" && tl.qty === 2 && tl.unitPrice === 34.5 && tl.total === 69, tl);
  ok("totals, VAT and addresses are not lines", !R.parseTextLine("Subtotal  170.10") && !R.parseTextLine("VAT 21%  35.72") && !R.parseTextLine("Totaal 87,90") && !R.parseTextLine("Invoice no. INV-2026-0042   Date 2026-12-01"));
  const tl2 = R.parseTextLine("Rice basmati 10 kg 3 12.00 36.00");
  ok("the size in the name is kept, the quantity is the number that multiplies", tl2 && tl2.description === "Rice basmati 10 kg" && tl2.qty === 3 && tl2.unitPrice === 12, tl2);
  const pdf1 = R.parsePdf(fx("invoice-text.pdf")), l1 = R.linesFromText(pdf1.lines);
  ok("a text PDF (reportlab, compressed, WinAnsi) is read", l1.length === 3 && l1[0].sku === "FLR-25" && l1[2].unitPrice === 27.4 && l1[2].total === 82.2, l1);
  const pdf2 = R.parsePdf(fx("factuur.pdf")), l2 = R.linesFromText(pdf2.lines);
  ok("a browser-made PDF (Type0 fonts with ToUnicode, Dutch) is read, in order", l2.length === 2 && l2[0].description === "Bloem tarwe 25 kg" && l2[1].description === "Boter ongezouten 250 g" && l2[1].unitPrice === 1.89, l2);
  ok("the picture of a scanned PDF is found", R.parsePdf(fx("invoice-scan.pdf")).images.length === 1 && R.parsePdf(fx("invoice-scan.pdf")).lines.length === 0);
  ok("pack size: from the description, the quantity unit, or assumed", (() => {
    const a = R.packFor({ description: "Butter unsalted 250 g", unitPrice: 1.89 }, null), b = R.packFor({ description: "Flour", unitPrice: 1.2, qtyUnit: "kg" }, null), c = R.packFor({ description: "Salt fine", unitPrice: 2 }, { pq: "5", pu: "kg" });
    return a.pq === 250 && a.pu === "g" && b.pq === 1 && b.pu === "kg" && c.pq === 5 && c.pu === "kg" && c.assumed;
  })());

  /* ---------- the app ---------- */
  const ai = http.createServer((req, res) => { let b = ""; req.on("data", (d) => { b += d; }); req.on("end", () => { ai.last = { url: req.url, headers: req.headers, body: b }; res.setHeader("Content-Type", "application/json"); if (req.headers["x-api-key"] === "bad") { res.statusCode = 401; return res.end('{"error":{"message":"bad key"}}'); } res.end(JSON.stringify({ content: [{ type: "text", text: 'Here you go: {"vendor":"AI Foods","date":"2026-12-02","number":"A-7","lines":[{"sku":"","description":"Saffron threads 1 g","quantity":2,"unit":"each","unitPrice":12,"total":24}]}' }] })); }); });
  await new Promise((r) => ai.listen(3293, "127.0.0.1", r));
  const app = await start(3291, { INVOICE_AI_BASE: "http://127.0.0.1:3293" });
  try {
    const c = await client(3291);
    await c.v1("POST", "/ingredients", { name: "Flour", price: 30, packSize: 25, unit: "kg", sku: "FLR-25" });
    await c.v1("POST", "/ingredients", { name: "Butter", price: 4.2, packSize: 1, unit: "kg" });
    await c.v1("POST", "/ingredients", { name: "Olive oil", price: 20, packSize: 5, unit: "l" });
    const rc = await c.v1("POST", "/recipes", { name: "Bread", servings: 4, items: [{ ingredient: "Flour", quantity: 500, unit: "g" }, { ingredient: "Butter", quantity: 100, unit: "g" }], steps: [{ text: "Bake." }] });
    const rid = rc.json.id;
    const mi = await c.v1("POST", "/menu-items", { name: "Toast", components: [{ type: "recipe", recipeId: rid, quantity: 1 }], netPrice: 5 });
    await c.call("POST", "/api/users", { username: "cora", name: "Cora", role: "cook", password: "cookpass12" });
    await c.call("POST", "/api/users", { username: "vic", name: "Vic", role: "viewer", password: "viewerpass1" });

    let r = await c.v1("GET", "/invoices/readers");
    const rd = Object.fromEntries(r.json.data.map((x) => [x.id, x]));
    ok("readers: built-in is available, Tesseract and the AI reader are off until an admin sets them up", rd.builtin.available && !rd.tesseract.available && !rd.tesseract.enabled && !rd.ai.available, r.json);
    ok("Tesseract is not installed on a fresh server", !fs.existsSync(path.join(tmp, "db3291", "ocr")));

    /* CSV with ; and decimal commas */
    const csv = "Article;Description;Qty;Unit price;Total\nFLR-25;Plain flour 25 kg;2;34.50;69.00\nBUT-250;Butter unsalted 250 g;10;1,89;18,90\nOIL5;Olive oil extra virgin 5 l;3;\"27,40\";\"82,20\"\nSAF1;Saffron threads 1 g;1;12,00;12,00\n";
    r = await c.preview(Buffer.from(csv), { reader: "builtin", filename: "delivery.csv", vendor: "Metro" });
    ok("CSV preview reads four lines", r.status === 200 && r.json.lines.length === 4 && r.json.vendor === "Metro", r.json);
    const L = r.json.lines, pid = r.json.id;
    ok("matching: by article number, by name, by name, none", L.map((l) => l.match.via).join() === "sku,name,name,none", L.map((l) => [l.match.via, l.match.ingredient]));
    ok("matched ingredients are the right ones", [L[0].match.ingredient, L[1].match.ingredient, L[2].match.ingredient].join() === "Flour,Butter,Olive oil" && L[3].create === true);
    ok("pack sizes come from the descriptions", L[0].new.packSize === 25 && L[0].new.unit === "kg" && L[1].new.packSize === 250 && L[1].new.unit === "g" && L[2].new.packSize === 5 && L[2].new.unit === "l" && near(L[2].new.price, 27.4) && !L[0].new.assumed, L.map((l) => l.new));
    ok("the old price is shown next to the new one", L[0].old.price === 30 && L[0].old.packSize === 25 && near(L[0].old.unitPrice.value, 1.2) && L[0].old.unitPrice.per === "kg", L[0].old);
    ok("a preview changes nothing", (await c.v1("GET", "/ingredients/flour")).json.price === 30 && (await c.v1("GET", "/ingredients?limit=100")).json.data.length === 3);

    /* the line choices the person makes in the review */
    const lines = [
      { ingredient: "Flour", price: 34.5, packSize: 25, unit: "kg", sku: "FLR-25", description: "Plain flour 25 kg" },
      { ingredient: "Butter", price: 1.89, packSize: 250, unit: "g", description: "Butter unsalted 250 g" },
      { ingredient: "Olive oil", price: 27.4, packSize: 5, unit: "l", description: "Olive oil extra virgin 5 l" },
      { ingredient: "Saffron", create: true, price: 12, packSize: 1, unit: "g", sku: "SAF1", description: "Saffron threads 1 g" },
    ];
    r = await c.v1("POST", "/invoices/apply", { id: pid, vendor: "Metro", dryRun: true, lines });
    const dry = r.json;
    ok("a dry run returns the impact and changes nothing", r.status === 200 && dry.dryRun === true && dry.summary.ingredients === 4 && (await c.v1("GET", "/ingredients/flour")).json.price === 30 && !(await c.v1("GET", "/ingredients/saffron")).json.price);

    /* hand-computed: bread per serving 0.255 -> 0.3615; toast cost 0.255 -> 0.3615, margin 4.745 -> 4.6385 (94.9% -> 92.77%) */
    r = await c.v1("POST", "/invoices/apply", { id: pid, vendor: "Metro", lines });
    const I = r.json;
    ok("apply succeeds", r.status === 200 && I.invoiceId === pid, r);
    ok("summary counts", I.summary.ingredients === 4 && I.summary.newIngredients === 1 && I.summary.recipes === 1 && I.summary.menuItems === 1 && I.summary.recipesCostUp === 1 && I.summary.menuItemsMarginDown === 1, I.summary);
    const byName = Object.fromEntries(I.ingredients.map((i) => [i.name, i]));
    ok("ingredient changes: price per kg 1.20 -> 1.38 (+15%), butter 4.20 -> 7.56 (+80%), oil 4.00 -> 5.48 (+37%)", near(byName.Flour.unitChange.old, 1.2) && near(byName.Flour.unitChange.new, 1.38) && near(byName.Flour.unitChange.percent, 15) && near(byName.Butter.unitChange.new, 7.56) && near(byName.Butter.unitChange.percent, 80) && near(byName["Olive oil"].unitChange.percent, 37) && byName.Saffron.created === true, byName);
    const rb = I.recipes[0];
    ok("recipe cost per serving 0.255 -> 0.3615 (+0.1065, +41.76%)", rb.name === "Bread" && near(rb.costPerServing.old, 0.255) && near(rb.costPerServing.new, 0.3615) && near(rb.costPerServing.change, 0.1065) && near(rb.costPerServing.percent, 41.7647) && rb.ingredients.slice().sort().join() === "Butter,Flour", rb);
    const mt = I.menuItems[0];
    ok("menu item cost 0.255 -> 0.3615", mt.name === "Toast" && near(mt.cost.old, 0.255) && near(mt.cost.new, 0.3615) && near(mt.cost.change, 0.1065), mt);
    ok("margin amount 4.745 -> 4.6385 and percentage 94.9 -> 92.77", near(mt.margin.old, 4.745) && near(mt.margin.new, 4.6385) && near(mt.margin.change, -0.1065) && near(mt.marginPercent.old, 94.9) && near(mt.marginPercent.new, 92.77) && near(mt.marginPercent.change, -2.13), mt);
    ok("the dry run and the real thing agree", JSON.stringify(dry.menuItems) === JSON.stringify(I.menuItems) && JSON.stringify(dry.recipes) === JSON.stringify(I.recipes), [dry.recipes, I.recipes]);
    const f = (await c.v1("GET", "/ingredients/flour")).json;
    ok("the price list now holds the new prices and the vendor", f.price === 34.5 && f.packSize === 25 && f.vendor === "Metro" && (await c.v1("GET", "/ingredients/saffron")).json.price === 12);
    ok("the same import can't be applied twice", (await c.v1("POST", "/invoices/apply", { id: pid, lines })).status === 409);

    /* log, undo, list, file */
    const h = (await c.call("GET", "/api/history")).json, b0 = h.batches[0];
    ok("the change log holds one batch with source invoice", b0.src === "invoice" && b0.count >= 4, b0 && { src: b0.src, n: b0.count });
    r = await c.call("POST", "/api/history/undo", { batch: b0.batch });
    ok("one undo restores the old prices", r.status === 200 && (await c.v1("GET", "/ingredients/flour")).json.price === 30 && !(await c.v1("GET", "/ingredients/saffron")).json.price, r.json);
    const lst = (await c.v1("GET", "/invoices")).json;
    ok("the import is listed with its summary", lst.data.length === 1 && lst.data[0].filename === "delivery.csv" && lst.data[0].summary.ingredients === 4, lst);
    ok("it can be opened again", (await c.v1("GET", "/invoices/" + pid)).json.menuItems[0].name === "Toast");
    const dl = await c.call("GET", "/api/v1/invoices/" + pid + "/file");
    ok("the original file is kept and downloadable", dl.status === 200 && dl.buf.toString() === csv);

    /* remembered descriptions */
    const mystery = "Article;Description;Qty;Unit price;Total\nZZ9;Mystery spread 250 g;4;2.00;8.00\n";
    r = await c.preview(Buffer.from(mystery), { reader: "builtin", filename: "m.csv", vendor: "Metro" });
    ok("an unknown description has no match at first", r.json.lines[0].match.via === "none");
    await c.v1("POST", "/invoices/apply", { id: r.json.id, vendor: "Metro", lines: [{ ingredient: "Butter", price: 2, packSize: 250, unit: "g", description: "Mystery spread 250 g" }] });
    r = await c.preview(Buffer.from(mystery), { reader: "builtin", filename: "m2.csv", vendor: "Metro" });
    ok("what a person matched is remembered for that supplier", r.json.lines[0].match.via === "memory" && r.json.lines[0].match.ingredient === "Butter", r.json.lines[0].match);
    r = await c.preview(Buffer.from(mystery), { reader: "builtin", filename: "m3.csv", vendor: "Other supplier" });
    ok("but not for another supplier", r.json.lines[0].match.via === "none", r.json.lines[0].match);

    /* price per supplier: Butter at Metro 2.00 per 250 g = 8 per kg; Aldi 1.50 per 250 g = 6 per kg */
    const bl = (price) => ({ ingredient: "Butter", price, packSize: 250, unit: "g" });
    await c.v1("POST", "/invoices/apply", { vendor: "Aldi", lines: [bl(1.5)] });
    r = await c.v1("GET", "/invoices/suppliers");
    let bt = r.json.data.find((x) => x.ingredient === "Butter");
    ok("two suppliers for Butter are compared per kg, cheapest first", r.status === 200 && bt && bt.per === "kg" && bt.suppliers.length === 2 && bt.suppliers[0].vendor === "Aldi" && bt.suppliers[0].unitPrice === 6 && bt.suppliers[0].cheapest === true && bt.suppliers[1].vendor === "Metro" && bt.suppliers[1].unitPrice === 8 && bt.suppliers[1].cheapest === false && bt.spreadPercent === 33.3333, bt);
    await c.v1("POST", "/invoices/apply", { vendor: "Metro", lines: [bl(2.25)] });
    bt = (await c.v1("GET", "/invoices/suppliers")).json.data.find((x) => x.ingredient === "Butter");
    ok("a newer invoice replaces that supplier's earlier price (9 per kg, 50% above Aldi)", bt.suppliers.length === 2 && bt.suppliers[1].unitPrice === 9 && bt.spreadPercent === 50, bt);
    r = await c.v1("POST", "/invoices/apply", { lines: [{ ingredient: "Butter", price: 3, packSize: 250, unit: "g" }] });
    ok("an invoice without a supplier name adds nothing to the comparison", r.status === 200 && (await c.v1("GET", "/invoices/suppliers")).json.data.find((x) => x.ingredient === "Butter").suppliers.length === 2);
    ok("an ingredient with one supplier is only listed with all=1", !(await c.v1("GET", "/invoices/suppliers")).json.data.some((x) => x.suppliers.length < 2) && (await c.v1("GET", "/invoices/suppliers?all=1")).json.data.some((x) => x.suppliers.length === 1));

    /* other formats */
    r = await c.preview(xlsx([["Code", "Omschrijving", "Aantal", "Prijs per stuk", "Totaal"], ["FLR-25", "Bloem 25 kg", 1, 33, 33], ["X1", "Zout fijn 1 kg", 4, 0.8, 3.2]]), { reader: "builtin", filename: "x.xlsx" });
    ok("an Excel file is read (Dutch headers)", r.status === 200 && r.json.lines.length === 2 && r.json.lines[0].sku === "FLR-25" && r.json.lines[0].new.price === 33 && r.json.lines[0].match.via === "sku" && r.json.lines[1].invoiceUnitPrice === 0.8, r.json);
    r = await c.preview(fx("invoice-text.pdf"), { reader: "builtin", filename: "t.pdf" });
    ok("a text PDF is read through the API", r.status === 200 && r.json.lines.length === 3 && r.json.number === "INV-2026-0042" && r.json.date === "2026-12-01", { n: r.json.lines && r.json.lines.length, num: r.json.number, d: r.json.date });
    r = await c.preview(fx("invoice.png"), { reader: "builtin", filename: "p.png" });
    ok("a photo with the built-in reader says which readers can do it", r.status === 422 && /Tesseract or the AI reader/.test(r.json.error || r.json.message || JSON.stringify(r.json)), r.json);
    r = await c.preview(fx("invoice.png"), { reader: "tesseract", filename: "p.png" });
    ok("Tesseract can't be chosen while it is off", r.status === 400 && /switched on|isn't switched/.test(JSON.stringify(r.json)), r.json);
    r = await c.preview(Buffer.from("just some words"), { reader: "builtin" });
    ok("an unsupported file is refused", r.status === 422, r);
    r = await c.preview(fx("invoice-scan.pdf"), { reader: "builtin", filename: "s.pdf" });
    ok("a scanned PDF with the built-in reader says to choose another reader", r.status === 200 && r.json.lines.length === 0 && /scan/.test((r.json.warnings || []).join(" ")), r.json);

    /* roles */
    const cook = await client(3291, "cora", "cookpass12"), vic = await client(3291, "vic", "viewerpass1");
    ok("cooks and viewers can't use it", (await cook.v1("GET", "/invoices/readers")).status === 403 && (await vic.preview(Buffer.from(csv), { reader: "builtin" })).status === 403 && (await cook.v1("POST", "/invoices/apply", { lines })).status === 403 && (await cook.v1("GET", "/invoices")).status === 403);
    ok("only admins change the reader settings", (await c.v1("PUT", "/invoices/settings", { ocr: false })).status === 200);
    await c.call("POST", "/api/users", { username: "mia", name: "Mia", role: "manager", password: "managerpass1" });
    const mia = await client(3291, "mia", "managerpass1");
    ok("managers can import but not change settings", (await mia.v1("GET", "/invoices/readers")).status === 200 && (await mia.v1("PUT", "/invoices/settings", { ai: { provider: "anthropic", key: "x" } })).status === 403 && (await mia.v1("POST", "/invoices/ocr/install")).status === 403);

    /* validation */
    ok("apply checks prices, units and names", (await c.v1("POST", "/invoices/apply", { lines: [{ ingredient: "Flour", price: 0, packSize: 1, unit: "kg" }] })).status === 400 && (await c.v1("POST", "/invoices/apply", { lines: [{ ingredient: "Flour", price: 1, packSize: 1, unit: "bucket" }] })).status === 400 && (await c.v1("POST", "/invoices/apply", { lines: [{ ingredient: "Nope", price: 1, packSize: 1, unit: "kg" }] })).status === 400 && (await c.v1("POST", "/invoices/apply", { lines: [{ ingredient: "Flour", skip: true }] })).status === 400);
    ok("an expired or unknown import is a 404", (await c.v1("POST", "/invoices/apply", { id: "iv0000000000000000", lines })).status === 404);

    /* AI reader against a stand-in service */
    ok("the AI reader needs a key first", (await c.preview(fx("invoice.png"), { reader: "ai" })).status === 400);
    r = await c.v1("PUT", "/invoices/settings", { ai: { provider: "anthropic", key: "sk-test-1234", model: "claude-test" } });
    const st = (await c.v1("GET", "/invoices/settings")).json;
    ok("the key is saved sealed and never returned", r.status === 200 && st.ai.keySet === true && st.ai.keyHint === "••••1234" && !JSON.stringify(st).includes("sk-test-1234"), st.ai);
    const raw = require("child_process").execFileSync("node", ["-e", `const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(${JSON.stringify(path.join(tmp, "db3291", "app.db"))});console.log(d.prepare("select v from settings where k='invoice_ai'").get().v)`], { encoding: "utf8" });
    ok("the key is not stored in clear text", !raw.includes("sk-test-1234") && raw.includes("v1:"));
    r = await c.preview(fx("invoice.png"), { reader: "ai", filename: "photo.png" });
    ok("the AI reader's answer becomes lines (image sent as base64 with the key)", r.status === 200 && r.json.reader === "ai" && r.json.vendor === "AI Foods" && r.json.date === "2026-12-02" && r.json.lines.length === 1 && r.json.lines[0].invoiceUnitPrice === 12 && ai.last.headers["x-api-key"] === "sk-test-1234" && JSON.parse(ai.last.body).model === "claude-test" && JSON.parse(ai.last.body).messages[0].content[0].type === "image", r.json);
    r = await c.preview(fx("invoice-scan.pdf"), { reader: "ai", filename: "scan.pdf" });
    ok("a PDF goes to Anthropic as a document", r.status === 200 && JSON.parse(ai.last.body).messages[0].content[0].type === "document");
    await c.v1("PUT", "/invoices/settings", { ai: { key: "bad" } });
    r = await c.preview(fx("invoice.png"), { reader: "ai" });
    ok("a refused key gives a clear message", r.status === 502 && /refused the API key/.test(JSON.stringify(r.json)), r.json);
    await c.v1("PUT", "/invoices/settings", { ai: { provider: "openai" } });
    r = await c.preview(fx("invoice-scan.pdf"), { reader: "ai" });
    ok("OpenAI is only offered pictures, and says so for a PDF", r.status === 502 && /pictures/.test(JSON.stringify(r.json)), r.json);
    await c.v1("PUT", "/invoices/settings", { ai: { clear: true } });
    ok("the AI key can be removed", (await c.v1("GET", "/invoices/settings")).json.ai.keySet === false);

    /* Tesseract: switched on by an admin, installed on demand, then used */
    if (process.env.SKIP_OCR) console.log("SKIP Tesseract install and use (SKIP_OCR)");
    else {
      const c2app = await start(3292), c2 = await client(3292);
      await c2.v1("POST", "/ingredients", { name: "Flour", price: 30, packSize: 25, unit: "kg", sku: "FLR-25" });
      ok("server 2 starts without Tesseract", !fs.existsSync(path.join(tmp, "db3292", "ocr")) && (await c2.v1("GET", "/invoices/settings")).json.ocr.installed === false);
      r = await c2.v1("PUT", "/invoices/settings", { ocr: true });
      ok("an admin switches it on", r.status === 200);
      let s2; for (let i = 0; i < 240; i++) { s2 = (await c2.v1("GET", "/invoices/settings")).json.ocr; if (s2.installed || s2.error) break; await sleep(1000); }
      ok("Tesseract installs itself into the data folder", s2.installed === true && fs.existsSync(path.join(tmp, "db3292", "ocr", "node_modules", "tesseract.js")), s2);
      if (s2.installed) {
        r = await c2.preview(fx("invoice.png"), { reader: "tesseract", filename: "photo.png" });
        ok("a photo is read with Tesseract", r.status === 200 && r.json.reader === "tesseract" && r.json.lines.length >= 2 && r.json.lines[0].sku === "FLR-25" && r.json.lines[0].match.via === "sku" && near(r.json.lines[0].invoiceUnitPrice, 34.5) && near(r.json.lines[1].invoiceUnitPrice, 1.89), r.json.lines && r.json.lines.map((l) => l.raw));
        r = await c2.preview(fx("invoice-scan.pdf"), { reader: "tesseract", filename: "scan.pdf" });
        ok("a scanned PDF is read with Tesseract (its page picture)", r.status === 200 && r.json.reader === "tesseract" && r.json.lines.length >= 2, r.json.lines && r.json.lines.map((l) => l.raw));
        r = await c2.v1("PUT", "/invoices/settings", { ocr: false });
        ok("switching it off removes it again", r.status === 200 && !fs.existsSync(path.join(tmp, "db3292", "ocr")) && (await c2.v1("GET", "/invoices/settings")).json.ocr.installed === false);
      }
      c2app.kill();
      /* the environment variable switches it on without the setting */
      const c3app = await start(3294, { FOODCOST_OCR: "tesseract" }), c3 = await client(3294);
      let s3; for (let i = 0; i < 30; i++) { s3 = (await c3.v1("GET", "/invoices/settings")).json.ocr; if (s3.installing || s3.installed) break; await sleep(500); }
      ok("FOODCOST_OCR=tesseract switches it on and starts the install", s3.enabled === true && s3.fromEnvironment === true && (s3.installing || s3.installed), s3);
      c3app.kill();
    }
  } catch (e) { fails++; console.log("FAIL exception " + (e && e.stack || e)); }
  procs.forEach((p) => p.kill()); ai.close();
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})();
