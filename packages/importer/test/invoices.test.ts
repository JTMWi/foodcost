import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createLocation, trackItem } from "@foodcost/stock";
import { createIngredient, saveMenuItem, saveRecipe } from "@foodcost/kitchen";
import {
  aiTestConfig,
  applyInvoice,
  getInvoice,
  getInvoiceSettings,
  invoiceFile,
  listInvoices,
  readerTools,
  readInvoice,
  saveInvoicePreview,
  setInvoiceSettings,
  supplierPrices,
  sweepInvoices,
  testAiKey,
  type ApplyLine,
} from "../src/index.ts";

const sealer = sealerFromKey(Buffer.alloc(32, 9).toString("base64"));
const near = (a: number | null | undefined, b: number) => typeof a === "number" && Math.abs(a - b) < 1e-4;
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `b${++n}` });
const CSV =
  'Article;Description;Qty;Unit price;Total\nFLR-25;Plain flour 25 kg;2;34.50;69.00\nBUT-250;Butter unsalted 250 g;10;1,89;18,90\nOIL5;Olive oil extra virgin 5 l;3;"27,40";"82,20"\nSAF1;Saffron threads 1 g;1;12,00;12,00\n';

/* A stand-in for the AI services: answers like Anthropic's Messages API and OpenAI's chat API. */
let ai: Server;
const seen: { url: string; headers: Record<string, unknown>; body: string }[] = [];
beforeAll(async () => {
  ai = createServer((req, res) => {
    let b = "";
    req.on("data", (d) => {
      b += d;
    });
    req.on("end", () => {
      seen.push({ url: req.url!, headers: req.headers, body: b });
      res.setHeader("content-type", "application/json");
      if (req.headers["x-api-key"] === "bad" || req.headers.authorization === "Bearer bad") {
        res.statusCode = 401;
        return res.end('{"type":"error","error":{"type":"authentication_error","message":"bad key"}}');
      }
      if (req.url?.startsWith("/v1/models/")) {
        if (req.url === "/v1/models/gpt-4o") return res.end('{"id":"gpt-4o","object":"model"}');
        res.statusCode = 404;
        return res.end('{"error":{"message":"The model does not exist"}}');
      }
      if (b.includes('"claude-nothing"')) {
        res.statusCode = 404;
        return res.end('{"type":"error","error":{"type":"not_found_error","message":"model: claude-nothing"}}');
      }
      const json =
        '{"vendor":"AI Foods","date":"2026-12-02","number":"A-7","lines":[{"sku":"","description":"Saffron threads 1 g","quantity":2,"unit":"each","unitPrice":12,"total":24}]}';
      if (req.url === "/v1/chat/completions") return res.end(JSON.stringify({ choices: [{ message: { content: `Here: ${json}` } }] }));
      res.end(
        JSON.stringify({
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [{ type: "text", text: json }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  });
  await new Promise<void>((r) => ai.listen(0, "127.0.0.1", () => r()));
  process.env.INVOICE_AI_BASE = `http://127.0.0.1:${(ai.address() as { port: number }).port}`;
});
afterAll(() => {
  delete process.env.INVOICE_AI_BASE;
  return new Promise<void>((r) => ai.close(() => r()));
});

for (const target of TARGETS) {
  describe(`invoice import on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"])
        await admin.kysely
          .insertInto("companies")
          .values({
            id,
            name: id,
            slug: id,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 0,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
      await withCompany(db, "a", async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", sku: "FLR-25", pack: { priceCents: 3000, qty: 25, unit: "kg" } });
        ids.butter = await createIngredient(s, ctx(), { name: "Butter", pack: { priceCents: 420, qty: 1, unit: "kg" } });
        ids.oil = await createIngredient(s, ctx(), { name: "Olive oil", pack: { priceCents: 2000, qty: 5, unit: "l" } });
        ids.bread = await saveRecipe(s, ctx(), {
          name: "Bread",
          servings: 4,
          lines: [
            { ingredientId: ids.flour!, qty: 500, unit: "g" },
            { ingredientId: ids.butter!, qty: 100, unit: "g" },
          ],
        });
        ids.toast = await saveMenuItem(s, ctx(), {
          name: "Toast",
          prices: [{ channel: "dine_in", priceCents: 500, vatPercent: 12 }],
          components: [{ recipeId: ids.bread!, qty: 1 }],
        });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("reads, matches by article number, name and memory, and changes nothing until applied", async () => {
      const read = await readInvoice(Buffer.from(CSV), "builtin");
      const p = await withCompany(db, "a", (s) =>
        saveInvoicePreview(s, { bytes: Buffer.from(CSV), read, filename: "delivery/../x.csv", vendorName: "Metro", userId: "u1" }),
      );
      ids.preview = p.id;
      expect(p.file.name).toBe("delivery_.._x.csv");
      expect(p.vendor).toEqual({ id: null, name: "Metro" });
      expect(p.lines.map((l) => [l.match.via, l.match.ingredient])).toEqual([
        ["sku", "Flour"],
        ["name", "Butter"],
        ["name", "Olive oil"],
        ["none", ""],
      ]);
      expect(p.lines[3]!.create).toBe(true);
      expect(p.lines.map((l) => [l.new.priceCents, l.new.packQty, l.new.packUnit, l.new.assumed])).toEqual([
        [3450, 25, "kg", false],
        [189, 250, "g", false],
        [2740, 5, "l", false],
        [1200, 1, "g", false],
      ]);
      expect(p.lines[0]!.old).toEqual({ priceCents: 3000, packQty: 25, packUnit: "kg", unitPrice: { cents: 120, per: "kg" } });
      const flour = await withCompany(db, "a", (s) =>
        s.selectFrom("ingredients").select("pack_price_cents").where("id", "=", ids.flour!).executeTakeFirstOrThrow(),
      );
      expect(flour.pack_price_cents).toBe(3000);
      // Another company can't see or apply it.
      await expect(
        withCompany(db, "b", (s) =>
          applyInvoice(
            s,
            ctx(),
            { id: p.id, lines: [{ ingredientId: ids.flour!, priceCents: 1, packQty: 1, packUnit: "kg" }] },
            { pricesIncludeTax: false },
          ),
        ),
      ).rejects.toThrow(/expired/);
    });

    it("shows the effect first, then applies it in one batch with the hand-computed numbers", async () => {
      const lines: ApplyLine[] = [
        { ingredientId: ids.flour!, priceCents: 3450, packQty: 25, packUnit: "kg", sku: "FLR-25", description: "Plain flour 25 kg" },
        { ingredientId: ids.butter!, priceCents: 189, packQty: 250, packUnit: "g", description: "Butter unsalted 250 g" },
        { ingredientId: ids.oil!, priceCents: 2740, packQty: 5, packUnit: "l", description: "Olive oil extra virgin 5 l" },
        { name: "Saffron", create: true, priceCents: 1200, packQty: 1, packUnit: "g", sku: "SAF1", description: "Saffron threads 1 g" },
        { skip: true, priceCents: 0, packQty: 0, packUnit: "" },
      ];
      const dry = await withCompany(db, "a", (s) =>
        applyInvoice(s, ctx(), { id: ids.preview!, vendorName: "Metro", lines, dryRun: true }, { pricesIncludeTax: false }),
      );
      expect(dry.dryRun).toBe(true);
      expect(dry.summary).toEqual({
        ingredients: 4,
        newIngredients: 1,
        recipes: 1,
        menuItems: 1,
        recipesCostUp: 1,
        recipesCostDown: 0,
        menuItemsMarginDown: 1,
        menuItemsMarginUp: 0,
      });
      expect(await withCompany(db, "a", (s) => s.selectFrom("vendors").select("id").execute())).toHaveLength(0);

      const c = ctx();
      const r = await withCompany(db, "a", (s) =>
        applyInvoice(s, c, { id: ids.preview!, vendorName: "Metro", lines }, { pricesIncludeTax: false }),
      );
      expect([r.dryRun, r.batchId]).toEqual([false, c.batchId]);
      const by = Object.fromEntries(r.ingredients.map((i) => [i.name, i]));
      // Price per kg 1.20 -> 1.38 (+15%), butter 4.20 -> 7.56 (+80%), oil per litre 4.00 -> 5.48 (+37%).
      expect([by.Flour!.unitChange!.old, by.Flour!.unitChange!.new, by.Flour!.unitChange!.percent]).toEqual([120, 138, 15]);
      expect([by.Butter!.unitChange!.new, by.Butter!.unitChange!.percent, by["Olive oil"]!.unitChange!.percent]).toEqual([756, 80, 37]);
      expect(by.Saffron!.created).toBe(true);
      expect(by.Saffron!.ingredientId).toBeTruthy();
      // Bread per serving 25.5 -> 36.15 cents (+41.76%); toast margin 474.5 -> 463.85 (94.9% -> 92.77%).
      const bread = r.recipes[0]!;
      expect(bread.name).toBe("Bread");
      expect([bread.costPerServing.old, bread.costPerServing.new, bread.costPerServing.change]).toEqual([25.5, 36.15, 10.65]);
      expect(near(bread.costPerServing.percent, 41.7647)).toBe(true);
      expect(bread.ingredients.slice().sort()).toEqual(["Butter", "Flour"]);
      const toast = r.menuItems[0]!;
      expect([toast.cost.old, toast.cost.new, toast.margin.old, toast.margin.new, toast.margin.change]).toEqual([
        25.5, 36.15, 474.5, 463.85, -10.65,
      ]);
      expect([toast.marginPercent.old, toast.marginPercent.new, toast.marginPercent.change]).toEqual([94.9, 92.77, -2.13]);
      expect(JSON.stringify(dry.recipes)).toBe(JSON.stringify(r.recipes));

      await withCompany(db, "a", async (s) => {
        const vendor = await s.selectFrom("vendors").select(["id", "name"]).executeTakeFirstOrThrow();
        expect(vendor.name).toBe("Metro");
        const flour = await s.selectFrom("ingredients").selectAll().where("id", "=", ids.flour!).executeTakeFirstOrThrow();
        expect([flour.pack_price_cents, flour.pack_qty, flour.pack_unit, flour.vendor_id]).toEqual([3450, 25, "kg", vendor.id]);
        const saffron = await s.selectFrom("ingredients").selectAll().where("name", "=", "Saffron").executeTakeFirstOrThrow();
        expect([saffron.pack_price_cents, saffron.sku]).toEqual([1200, "SAF1"]);
        // One history batch, so one undo puts every price back.
        const changes = await s.selectFrom("changes").select(["batch_id", "source"]).where("batch_id", "=", c.batchId).execute();
        expect(changes.length).toBe(5);
        expect(new Set(changes.map((x) => x.source))).toEqual(new Set(["import"]));
      });
      await expect(
        withCompany(db, "a", (s) => applyInvoice(s, ctx(), { id: ids.preview!, lines }, { pricesIncludeTax: false })),
      ).rejects.toMatchObject({ message: "This invoice was already applied." });
    });

    it("remembers what a supplier's wording meant, and lists, shows and downloads applied invoices", async () => {
      const csv = "Description;Qty;Unit price;Total\nSaffron threads 1 g;1;13,00;13,00\nOlive oil extra virgin 5 l;1;25,00;25,00\n";
      const p = await withCompany(db, "a", async (s) =>
        saveInvoicePreview(s, {
          bytes: Buffer.from(csv),
          read: await readInvoice(Buffer.from(csv), "builtin"),
          filename: "second.csv",
          vendorName: "metro",
          userId: "u1",
        }),
      );
      expect(p.vendor.name).toBe("Metro");
      expect(p.lines.map((l) => [l.match.via, l.match.ingredient])).toEqual([
        ["memory", "Saffron"],
        ["memory", "Olive oil"],
      ]);
      const list = await withCompany(db, "a", listInvoices);
      expect(list.map((x) => [x.filename, x.vendorName, x.lines, x.summary?.ingredients])).toEqual([["delivery_.._x.csv", "Metro", 4, 4]]);
      const one = await withCompany(db, "a", (s) => getInvoice(s, list[0]!.id));
      expect(one).toMatchObject({ filename: "delivery_.._x.csv", vendorName: "Metro" });
      const file = await withCompany(db, "a", (s) => invoiceFile(s, list[0]!.id));
      expect(Buffer.from(file!.data).toString()).toBe(CSV);
      expect(await withCompany(db, "a", (s) => invoiceFile(s, p.id))).toBeNull();
      expect(await withCompany(db, "b", listInvoices)).toEqual([]);
    });

    it("compares suppliers from applied invoices", async () => {
      const csv = "Description;Qty;Unit price;Total\nOlive oil 5 l;1;25,00;25,00\n";
      await withCompany(db, "a", async (s) => {
        const p = await saveInvoicePreview(s, {
          bytes: Buffer.from(csv),
          read: await readInvoice(Buffer.from(csv), "builtin"),
          filename: "c.csv",
          vendorName: "Sligro",
          userId: "u1",
        });
        await applyInvoice(
          s,
          ctx(),
          {
            id: p.id,
            vendorName: "Sligro",
            lines: [{ ingredientId: ids.oil!, priceCents: 2500, packQty: 5, packUnit: "l", description: "Olive oil 5 l" }],
          },
          { pricesIncludeTax: false },
        );
      });
      const cmp = await withCompany(db, "a", (s) => supplierPrices(s));
      expect(cmp.invoices).toBe(2);
      expect(cmp.data.map((r) => [r.ingredient, r.suppliers.map((x) => [x.vendorName, x.unitCents, x.cheapest]), r.spreadPercent])).toEqual(
        [
          [
            "Olive oil",
            [
              ["Sligro", 500, true],
              ["Metro", 548, false],
            ],
            9.6,
          ],
        ],
      );
      expect(cmp.data[0]!.current).toEqual({ vendorName: "Sligro", unitPrice: { cents: 500, per: "l" } });
      expect((await withCompany(db, "a", (s) => supplierPrices(s, { all: true }))).data.length).toBe(4);
    });

    it("removes readings that were never applied after a day", async () => {
      const before = await withCompany(db, "a", (s) => s.selectFrom("invoices").select("id").execute());
      expect(await withCompany(db, "a", (s) => sweepInvoices(s, Date.now() + 25 * 3600 * 1000))).toBe(1);
      expect((await withCompany(db, "a", (s) => s.selectFrom("invoices").select("id").execute())).length).toBe(before.length - 1);
    });

    it("keeps the AI key sealed and reads with Anthropic or OpenAI; Tesseract stays off until switched on", async () => {
      const s0 = await withCompany(db, "a", getInvoiceSettings);
      expect(s0.readers.map((r) => [r.id, r.available])).toEqual([
        ["builtin", true],
        ["tesseract", false],
        ["ai", false],
      ]);
      await expect(withCompany(db, "a", (s) => readerTools(s, sealer, "tesseract"))).rejects.toThrow(/isn't switched on/);
      await expect(
        withCompany(db, "a", (s) => setInvoiceSettings(s, null, { ai: { provider: "anthropic", key: "sk-test-1234" } })),
      ).rejects.toMatchObject({ field: "ai.key" });
      await expect(withCompany(db, "a", (s) => setInvoiceSettings(s, sealer, { ai: { provider: "other" } }))).rejects.toMatchObject({
        field: "ai.provider",
      });
      const s1 = await withCompany(db, "a", (s) =>
        setInvoiceSettings(s, sealer, { ocr: true, ai: { provider: "anthropic", key: "sk-test-1234" } }),
      );
      expect(s1.ai).toMatchObject({ provider: "anthropic", keySet: true, keyHint: "••••1234" });
      expect(s1.readers.map((r) => r.available)).toEqual([true, true, true]);
      expect(JSON.stringify(s1)).not.toContain("sk-test");
      const raw = await withCompany(db, "a", (s) =>
        s.selectFrom("company_settings").select("value").where("key", "=", "invoice.readers").executeTakeFirstOrThrow(),
      );
      expect(raw.value).not.toContain("sk-test");

      const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001", "hex");
      const tools = await withCompany(db, "a", (s) => readerTools(s, sealer, "ai"));
      const r = await readInvoice(png, "ai", tools);
      expect([r.used, r.vendor, r.date, r.number, r.lines[0]!.description, r.lines[0]!.unitPrice]).toEqual([
        "ai",
        "AI Foods",
        "2026-12-02",
        "A-7",
        "Saffron threads 1 g",
        12,
      ]);
      const sent = seen.at(-1)!;
      expect(sent.url).toBe("/v1/messages");
      expect(sent.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
      expect(sent.headers.authorization).toBe("Bearer sk-test-1234");
      const body = JSON.parse(sent.body);
      expect([
        body.model,
        body.fallbacks,
        body.output_config.format.type,
        body.messages[0].content[0].type,
        body.messages[0].content[0].source.media_type,
      ]).toEqual(["claude-opus-5-5", "default", "json_schema", "image", "image/png"]);

      await withCompany(db, "a", (s) =>
        setInvoiceSettings(s, sealer, { ai: { provider: "openai", key: "sk-open-9999", model: "gpt-4o" } }),
      );
      const r2 = await readInvoice(png, "ai", await withCompany(db, "a", (s) => readerTools(s, sealer, "ai")));
      expect(r2.lines.length).toBe(1);
      expect(seen.at(-1)!.headers.authorization).toBe("Bearer sk-open-9999");
      await expect(
        readInvoice(Buffer.from("%PDF-1.4 nothing"), "ai", await withCompany(db, "a", (s) => readerTools(s, sealer, "ai"))),
      ).rejects.toThrow(/only read pictures/);
      await withCompany(db, "a", (s) => setInvoiceSettings(s, sealer, { ai: { key: "bad" } }));
      await expect(readInvoice(png, "ai", await withCompany(db, "a", (s) => readerTools(s, sealer, "ai")))).rejects.toThrow(
        /refused the API key/,
      );
      const cleared = await withCompany(db, "a", (s) => setInvoiceSettings(s, sealer, { ocr: false, ai: { clear: true } }));
      expect(cleared.readers.map((x) => x.available)).toEqual([true, false, false]);
    });

    it("tries an AI key before it is saved, and the saved one after", async () => {
      const config = (input: { provider?: unknown; model?: unknown; key?: unknown }) =>
        withCompany(db, "a", (s) => aiTestConfig(s, sealer, input));
      await expect(config({})).rejects.toMatchObject({ field: "ai.provider" });
      await expect(config({ provider: "anthropic" })).rejects.toMatchObject({ field: "ai.key" });
      await expect(config({ provider: "anthropic", key: "two words" })).rejects.toMatchObject({ field: "ai.key" });
      await expect(config({ provider: "anthropic", key: "k", model: "a b" })).rejects.toMatchObject({ field: "ai.model" });

      // A typed key is tried as typed and nothing is saved.
      const typed = await config({ provider: "anthropic", key: " sk-typed-1 ", model: "" });
      expect(typed).toEqual({ provider: "anthropic", model: "", key: "sk-typed-1" });
      const ok = await testAiKey(typed);
      expect([ok.ok, ok.provider, ok.model, ok.error]).toEqual([true, "anthropic", "claude-opus-5-5", undefined]);
      const sent = seen.at(-1)!;
      const body = JSON.parse(sent.body);
      expect([sent.url, sent.headers.authorization, body.model, body.fallbacks, body.output_config.format.type, body.max_tokens]).toEqual([
        "/v1/messages",
        "Bearer sk-typed-1",
        "claude-opus-5-5",
        "default",
        "json_schema",
        64,
      ]);
      expect(body.messages[0].content.map((c: { type: string }) => c.type)).toEqual(["text"]);
      expect((await withCompany(db, "a", getInvoiceSettings)).ai.keySet).toBe(false);

      const refused = await testAiKey(await config({ provider: "anthropic", key: "bad" }));
      expect(refused.ok).toBe(false);
      expect(refused.error).toMatch(/refused the API key/);
      expect(refused.error).not.toContain("bad key");
      const noModel = await testAiKey(await config({ provider: "anthropic", key: "k", model: "claude-nothing" }));
      expect(noModel.error).toMatch(/doesn't know the model "claude-nothing"/);

      // The saved key is used when none is typed, but only for the provider it was saved for.
      await withCompany(db, "a", (s) =>
        setInvoiceSettings(s, sealer, { ai: { provider: "anthropic", key: "sk-saved-7", model: "claude-x" } }),
      );
      expect(await config({})).toEqual({ provider: "anthropic", model: "claude-x", key: "sk-saved-7" });
      expect(await config({ provider: "anthropic", model: "" })).toEqual({ provider: "anthropic", model: "", key: "sk-saved-7" });
      await expect(config({ provider: "openai" })).rejects.toMatchObject({ field: "ai.key" });
      await expect(withCompany(db, "a", (s) => aiTestConfig(s, null, {}))).rejects.toMatchObject({ field: "ai.key" });

      const open = await testAiKey(await config({ provider: "openai", key: "sk-open-1" }));
      expect([open.ok, open.model, seen.at(-1)!.url, seen.at(-1)!.headers.authorization]).toEqual([
        true,
        "gpt-4o",
        "/v1/models/gpt-4o",
        "Bearer sk-open-1",
      ]);
      expect((await testAiKey(await config({ provider: "openai", key: "bad" }))).error).toMatch(/refused the API key/);
      expect((await testAiKey(await config({ provider: "openai", key: "k", model: "gpt-none" }))).error).toMatch(/doesn't know the model/);

      // Changing the provider without a new key drops the old provider's key.
      const moved = await withCompany(db, "a", (s) => setInvoiceSettings(s, sealer, { ai: { provider: "openai" } }));
      expect(moved.ai).toMatchObject({ provider: "openai", keySet: false, keyHint: "" });
      expect(moved.readers.find((r) => r.id === "ai")!.available).toBe(false);
      await withCompany(db, "a", (s) => setInvoiceSettings(s, sealer, { ai: { clear: true } }));
    });

    it("puts a delivery into stock when asked, and says what it couldn't put in", async () => {
      const read = await readInvoice(Buffer.from(CSV), "builtin");
      const { p, item, cellar } = await withCompany(db, "a", async (s) => {
        await s
          .insertInto("sites", {
            id: "site-a",
            name: "Main",
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            archived_at: null,
            created_at: 1,
          })
          .execute();
        const cellar = await createLocation(s, ctx(), { name: "Cellar" });
        const item = await trackItem(s, ctx(), { ingredientId: ids.oil!, unit: "l", locationIds: [cellar] });
        const p = await saveInvoicePreview(s, {
          bytes: Buffer.from(CSV),
          read,
          filename: "delivery.csv",
          vendorName: "Metro",
          userId: "u1",
        });
        return { p, item, cellar };
      });
      // 2 cans of 5 l olive oil, and 1 kg butter that isn't counted in stock.
      const r = await withCompany(db, "a", (s) =>
        applyInvoice(
          s,
          ctx(),
          {
            id: p.id,
            toStock: true,
            lines: [
              { ingredientId: ids.oil!, priceCents: 2600, packQty: 5, packUnit: "l", received: { qty: 10, unit: "l" } },
              { ingredientId: ids.butter!, priceCents: 430, packQty: 1, packUnit: "kg", received: { qty: 1, unit: "kg" } },
            ],
          },
          { pricesIncludeTax: false },
        ),
      );
      expect(r.stock).toEqual({
        received: [{ ingredientId: ids.oil, name: "Olive oil", qty: 10, unit: "l" }],
        skipped: [{ ingredientId: ids.butter, name: "Butter", reason: "not counted in stock" }],
      });
      const level = await withCompany(db, "a", (s) =>
        s
          .selectFrom("stock_levels")
          .select("qty")
          .where("stock_item_id", "=", item)
          .where("location_id", "=", cellar)
          .executeTakeFirstOrThrow(),
      );
      expect(level.qty).toBe(10);
      await expect(
        withCompany(db, "a", async (s) => {
          const q = await saveInvoicePreview(s, { bytes: Buffer.from(CSV), read, filename: "bad.csv", vendorName: "Metro", userId: "u1" });
          return applyInvoice(
            s,
            ctx(),
            {
              id: q.id,
              toStock: true,
              lines: [{ ingredientId: ids.oil!, priceCents: 2600, packQty: 5, packUnit: "l", received: { qty: -1, unit: "l" } }],
            },
            { pricesIncludeTax: false },
          );
        }),
      ).rejects.toThrow(/how much came in/);

      // A line can go into stock and leave its price alone: 5 l more oil, the price stays at 26.00 for 5 l.
      const only = await withCompany(db, "a", async (s) => {
        const q = await saveInvoicePreview(s, { bytes: Buffer.from(CSV), read, filename: "only.csv", vendorName: "Metro", userId: "u1" });
        return applyInvoice(
          s,
          ctx(),
          {
            id: q.id,
            toStock: true,
            again: true,
            lines: [
              { ingredientId: ids.oil!, keepPrice: true, received: { qty: 5, unit: "l" } },
              // No price and nothing that came in: the line does nothing.
              { ingredientId: ids.butter!, keepPrice: true },
            ],
          },
          { pricesIncludeTax: false },
        );
      });
      expect(only.summary.ingredients).toBe(0);
      expect(only.stock).toEqual({ received: [{ ingredientId: ids.oil, name: "Olive oil", qty: 5, unit: "l" }], skipped: [] });
      const after = await withCompany(db, "a", async (s) => ({
        level: await s
          .selectFrom("stock_levels")
          .select("qty")
          .where("stock_item_id", "=", item)
          .where("location_id", "=", cellar)
          .executeTakeFirstOrThrow(),
        oil: await s.selectFrom("ingredients").select("pack_price_cents").where("id", "=", ids.oil!).executeTakeFirstOrThrow(),
      }));
      expect(after.level.qty).toBe(15);
      expect(after.oil.pack_price_cents).toBe(2600);
      // Without the stock switch such lines have nothing to do, and a new ingredient can't come in without a price.
      const refused = (lines: ApplyLine[], toStock: boolean) =>
        withCompany(db, "a", async (s) => {
          const q = await saveInvoicePreview(s, { bytes: Buffer.from(CSV), read, filename: "no.csv", vendorName: "Metro", userId: "u1" });
          return applyInvoice(s, ctx(), { id: q.id, toStock, again: true, lines }, { pricesIncludeTax: false });
        });
      await expect(refused([{ ingredientId: ids.oil!, keepPrice: true, received: { qty: 5, unit: "l" } }], false)).rejects.toThrow(
        /Every line is skipped/,
      );
      await expect(refused([{ name: "Capers", create: true, keepPrice: true, received: { qty: 1, unit: "kg" } }], true)).rejects.toThrow(
        /needs its price/,
      );
    });

    it("applies an invoice once when Apply is pressed twice at the same moment", async () => {
      const read = await readInvoice(Buffer.from(CSV), "builtin");
      const p = await withCompany(db, "a", (s) =>
        saveInvoicePreview(s, { bytes: Buffer.from(CSV), read, filename: "twice.csv", vendorName: "Metro", userId: "u1" }),
      );
      const lines: ApplyLine[] = [{ ingredientId: ids.oil!, priceCents: 2750, packQty: 5, packUnit: "l" }];
      const oilChanges = () =>
        withCompany(db, "a", (s) => s.selectFrom("changes").select("id").where("entity_id", "=", ids.oil!).execute());
      const before = (await oilChanges()).length;
      const both = await Promise.allSettled(
        [1, 2].map(() => withCompany(db, "a", (s) => applyInvoice(s, ctx(), { id: p.id, lines }, { pricesIncludeTax: false }))),
      );
      expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.message).toBe("This invoice was already applied.");
      expect((await oilChanges()).length - before).toBe(1);
    });

    it("asks before applying an invoice that repeats one already applied", async () => {
      const csv = "Description;Qty;Unit price;Total\nOlive oil 5 l;1;26,00;26,00\n";
      const read = await readInvoice(Buffer.from(csv), "builtin");
      const again = (name: string) =>
        withCompany(db, "a", (s) =>
          saveInvoicePreview(s, {
            bytes: Buffer.from(csv),
            read: { ...read, number: "INV-77" },
            filename: name,
            vendorName: "Dupe Co",
            userId: "u1",
          }),
        );
      const lines = [{ ingredientId: ids.oil!, priceCents: 2600, packQty: 5, packUnit: "l", description: "Olive oil 5 l" }];
      const first = await again("one.csv");
      expect(first.earlier).toBeNull();
      await withCompany(db, "a", (s) =>
        applyInvoice(s, ctx(), { id: first.id, vendorName: "Dupe Co", lines }, { pricesIncludeTax: false }),
      );

      // The same supplier and number, even from another file: it is flagged, and applying it is refused.
      const second = await again("other-name.csv");
      expect(second.earlier).toMatchObject({ id: first.id });
      await expect(
        withCompany(db, "a", (s) => applyInvoice(s, ctx(), { id: second.id, vendorName: "Dupe Co", lines }, { pricesIncludeTax: false })),
      ).rejects.toThrow(/already applied on \d{4}-\d\d-\d\d/);
      // A dry run only looks, and "again" lets it through.
      await withCompany(db, "a", (s) =>
        applyInvoice(s, ctx(), { id: second.id, vendorName: "Dupe Co", lines, dryRun: true }, { pricesIncludeTax: false }),
      );
      const done = await withCompany(db, "a", (s) =>
        applyInvoice(s, ctx(), { id: second.id, vendorName: "Dupe Co", lines, again: true }, { pricesIncludeTax: false }),
      );
      expect(done.appliedAt).not.toBeNull();

      // Another supplier with the same number is not the same invoice.
      const other = await withCompany(db, "a", async (s) =>
        saveInvoicePreview(s, {
          bytes: Buffer.from(csv),
          read: { ...read, number: "INV-77" },
          filename: "x.csv",
          vendorName: "Else Co",
          userId: "u1",
        }),
      );
      expect(other.earlier).toBeNull();
    });
  });
}
