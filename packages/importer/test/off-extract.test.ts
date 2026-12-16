import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  buildExtract,
  lookupExtract,
  extractStatus,
  fetchOffAllergens,
  lookupBarcode,
  runExtractJob,
  safeStream,
  setOffExtract,
  trimRecord,
  wantedCountry,
} from "../src/index.ts";

/* John, 16 Dec: a stored Belgian and French Open Food Facts extract, off until an owner switches it on. */
const rec = (o: Record<string, unknown>) => JSON.stringify(o);
const BE = {
  code: "5400000000017",
  product_name: "Speculoos",
  brands: "Lotus,Other",
  quantity: "250 g",
  categories: "Biscuits, Spreads",
  countries_tags: ["en:belgium", "en:germany"],
  allergens_tags: ["en:gluten"],
  traces_tags: ["en:milk"],
  ingredients_analysis_tags: ["en:vegan"],
  nutriments: { energy: 1 },
  lots_of_other_fields: "x".repeat(1000),
};
const FR = { code: "3000000000019", generic_name: "Baguette", countries_tags: ["en:france"] };
const DE = { code: "4000000000011", product_name: "Brot", countries_tags: ["en:germany"] };
const NONAME = { code: "3000000000026", countries_tags: ["en:france"] };
const dump = [rec(BE), rec(FR), rec(DE), rec(NONAME), "not json en:belgium", rec({ ...FR, code: "x" })].join("\n") + "\n";

async function* lines(text: string) {
  for (const l of text.split("\n")) if (l) yield l;
}

const dir = mkdtempSync(join(tmpdir(), "off-extract-"));
let server: Server;
let base = "";
let mode: "ok" | "cut" | "empty" | "live" = "ok";
const liveHits: string[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/api/v2/product/")) {
      liveHits.push(req.url);
      res.writeHead(404, { "content-type": "application/json" });
      return res.end(JSON.stringify({ status: 0 }));
    }
    const body = gzipSync(mode === "empty" ? rec(DE) + "\n" : dump);
    res.writeHead(200, { "content-type": "application/gzip" });
    res.end(mode === "cut" ? body.subarray(0, body.length - 12) : body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.FOODCOST_IMPORT_ALLOW_PRIVATE = "true";
  process.env.OFF_DUMP_URL = `${base}/dump.jsonl.gz`;
  process.env.OFF_BASE = base;
});
afterAll(async () => {
  server.close();
  setOffExtract(null);
  for (const k of ["FOODCOST_IMPORT_ALLOW_PRIVATE", "OFF_DUMP_URL", "OFF_BASE"]) delete process.env[k];
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => setOffExtract(null));

describe("what is kept", () => {
  it("keeps products sold in Belgium or France and trims the record to what the screens read", () => {
    expect(wantedCountry(BE)).toBe(true);
    expect(wantedCountry(FR)).toBe(true);
    expect(wantedCountry(DE)).toBe(false);
    expect(trimRecord(BE)).toEqual({
      code: "5400000000017",
      data: {
        product_name: "Speculoos",
        brands: "Lotus,Other",
        quantity: "250 g",
        categories: "Biscuits",
        allergens_tags: ["en:gluten"],
        traces_tags: ["en:milk"],
        ingredients_analysis_tags: ["en:vegan"],
      },
    });
  });
  it("drops a record with no usable code or no name", () => {
    expect(trimRecord(NONAME)).toBeNull();
    expect(trimRecord({ ...FR, code: "x" })).toBeNull();
  });
});

describe("building the file", () => {
  it("stores only the wanted products and reads them back", async () => {
    const file = join(dir, "a.db");
    setOffExtract(file);
    const built = await buildExtract(lines(dump), file, 5);
    expect(built).toEqual({ scanned: 6, count: 2 });
    expect(existsSync(`${file}.tmp`)).toBe(false);
    expect(lookupExtract("5400000000017")?.product_name).toBe("Speculoos");
    expect(lookupExtract("3000000000019")?.generic_name).toBe("Baguette");
    expect(lookupExtract("4000000000011")).toBeNull();
  });
  it("leaves the old file alone when the build fails", async () => {
    const file = join(dir, "b.db");
    setOffExtract(file);
    await buildExtract(lines(dump), file, 5);
    async function* broken() {
      yield rec(BE);
      throw new Error("cut");
    }
    await expect(buildExtract(broken(), file, 6)).rejects.toThrow("cut");
    expect(lookupExtract("5400000000017")).not.toBeNull();
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });
});

describe("lookups", () => {
  it("answers a barcode and an allergen suggestion from the file, and asks the live service only for a code it lacks", async () => {
    const file = join(dir, "c.db");
    setOffExtract(file);
    await buildExtract(lines(dump), file, 5);
    liveHits.length = 0;
    const hit = await lookupBarcode([{ id: "off", enabled: true }], "5400000000017", { companyId: "ext" });
    expect(hit.product?.name).toBe("Speculoos");
    expect(hit.product?.brand).toBe("Lotus");
    const s = await fetchOffAllergens("5400000000017", 1);
    expect(s.found).toBe(true);
    expect(s.contains).toContain("gluten");
    expect(liveHits).toEqual([]);
    const missing = await fetchOffAllergens("5400000000099", 1);
    expect(missing.found).toBe(false);
    expect(liveHits.length).toBe(1);
  });
  it("uses only the live service while the extract is off", async () => {
    liveHits.length = 0;
    await fetchOffAllergens("5400000000017", 1);
    expect(liveHits.length).toBe(1);
  });
});

describe("the job", () => {
  it("downloads, builds once and does not build again while the file is fresh", async () => {
    const file = join(dir, "d.db");
    setOffExtract(file);
    expect(extractStatus().count).toBeNull();
    await runExtractJob({ now: 1000 });
    expect(extractStatus()).toMatchObject({ on: true, running: false, builtAt: 1000, count: 2, error: null });
    mode = "empty";
    await runExtractJob({ now: 2000 });
    expect(extractStatus().builtAt).toBe(1000);
    mode = "ok";
  });
  it("keeps the old file and says why when the download is cut or holds nothing", async () => {
    const file = join(dir, "e.db");
    setOffExtract(file);
    await runExtractJob({ now: 1000 });
    for (const m of ["cut", "empty"] as const) {
      mode = m;
      await runExtractJob({ now: 1000 + 40 * 86_400_000, force: true });
      const st = extractStatus();
      expect(st.count).toBe(2);
      expect(st.builtAt).toBe(1000);
      expect(st.error).toBeTruthy();
    }
    mode = "ok";
    await runExtractJob({ now: 1000 + 41 * 86_400_000, force: true });
    expect(extractStatus()).toMatchObject({ builtAt: 1000 + 41 * 86_400_000, error: null });
  });
});

describe("the download", () => {
  it("refuses a private address like every other outbound request", async () => {
    delete process.env.FOODCOST_IMPORT_ALLOW_PRIVATE;
    await expect(safeStream("http://127.0.0.1:9/x")).rejects.toThrow(/private network/);
    process.env.FOODCOST_IMPORT_ALLOW_PRIVATE = "true";
  });
});
