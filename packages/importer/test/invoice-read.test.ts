import { readdirSync, readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  headerFacts,
  linesFromText,
  money,
  packFor,
  parseCsv,
  parseTextLine,
  parsePdf,
  PdfLockedError,
  parseXlsx,
  readInvoice,
  sniffInvoice,
  tableLines,
} from "../src/invoice-read.ts";
import { linesOf, toPng } from "../src/pdf-read.ts";
import { readZip, writeZip } from "../src/zip.ts";

/**
 * Regression: the invoice readers must read files the way they did. The
 * recorded results (__snapshots__) were taken while the readers still agreed
 * with the app this one replaced.
 */
/** Width and height from a PNG file's header. */
const pngSize = (b: Buffer) => `png ${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url));

function xlsx(rows: (string | number)[][], shared = false) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const strings: string[] = [];
  const cell = (v: string | number, ref: string) => {
    if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
    if (shared) {
      strings.push(v);
      return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
    }
    return `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  };
  const sheet = `<?xml version="1.0"?><worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(v, `${String.fromCharCode(65 + j)}${i + 1}`)).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const files = [
    {
      name: "xl/workbook.xml",
      data: Buffer.from('<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
    },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheet) },
  ];
  if (shared)
    files.push({
      name: "xl/sharedStrings.xml",
      data: Buffer.from(`<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`),
    });
  return writeZip(files);
}

const TEXT_LINES = [
  "FL25  Bloem tarwe 25 kg  2  € 34,50 € 69,00",
  "Subtotal  170.10",
  "VAT 21%  35.72",
  "Totaal 87,90",
  "Invoice no. INV-2026-0042   Date 2026-12-01",
  "Rice basmati 10 kg 3 12.00 36.00",
  "Butter 250g 10 x 1,89 18,90",
  "Tomatoes 6x400g 4 st 2.10 8.40",
  "Melk vol 1 l 12 0,95 11,40",
  "Saffron 1 g 12,00",
  "Olive oil 5 l 27.40 27.40",
  "ABC123 Cream 35% 1 l 6 3,10 18,60",
  "Eggs 30 pcs 1 (5,00) 5,00",
  "Onions 2 kg 1.234,50",
  "Peper zwart 500 g 2 7,25 14,50 21%",
  "x",
  "  12 13 14  ",
  "Discount 10%  -5,00",
  "Chicken breast 2,5 kg 3 kg 8,90 26,70",
];

describe("invoice readers", () => {
  it("reads numbers written the Belgian and the English way", () => {
    expect([money("1.234,56"), money("1,234.56"), money("€ 12,50"), money("(3,00)"), money("12.50-"), money("abc")]).toEqual([
      1234.56,
      1234.56,
      12.5,
      -3,
      -12.5,
      null,
    ]);
    expect(
      [
        "1.234,56",
        "1,234.56",
        "€ 12,50",
        "27,40",
        "0.125",
        "abc",
        "12.50-",
        "(3,00)",
        "1.000",
        "1,000",
        "1,000,000",
        "10.5",
        "EUR 7",
        "",
        "1.2.3",
      ].map((t) => [t, money(t)]),
    ).toMatchSnapshot();
  });

  it("splits text lines", () => {
    expect(TEXT_LINES.map((l) => [l, JSON.stringify(parseTextLine(l))])).toMatchSnapshot();
  });

  it("reads the three PDFs (text, browser-made Type0 fonts, a scan)", async () => {
    // Each file is read once (a read starts a thread of its own, which is slow when every package tests at once).
    const pdfs = new Map<string, Awaited<ReturnType<typeof parsePdf>>>();
    for (const f of ["invoice-text.pdf", "factuur.pdf", "invoice-scan.pdf"]) {
      const pdf = await parsePdf(fx(f));
      pdfs.set(f, pdf);
      expect(
        // A scanned page comes out as a PNG picture for Tesseract: its size in pixels is what matters.
        { lines: pdf.lines, images: pdf.images.map(pngSize), read: linesFromText(pdf.lines).map((l) => JSON.stringify(l)) },
        f,
      ).toMatchSnapshot();
    }
    const l = linesFromText(pdfs.get("invoice-text.pdf")!.lines);
    expect(l.length).toBe(3);
    expect(l[0]).toMatchObject({ sku: "FLR-25", description: "Plain flour 25 kg", qty: 2, unitPrice: 34.5, total: 69 });
    expect(linesFromText(pdfs.get("factuur.pdf")!.lines).map((x) => [x.sku, x.total])).toEqual([
      ["FL25", 69],
      ["BO250", 18.9],
    ]);
    expect(pdfs.get("invoice-scan.pdf")!.images.length).toBe(1);
  });

  it("reads CSV and Excel tables, with and without a header row", async () => {
    const csvs = [
      'Article;Description;Qty;Unit price;Total\nFLR-25;Plain flour 25 kg;2;34.50;69.00\nBUT-250;Butter unsalted 250 g;10;1,89;18,90\nOIL5;Olive oil extra virgin 5 l;3;"27,40";"82,20"\nTotal;;;;169,10\n',
      "Omschrijving,Aantal,Eenheid,Prijs,Bedrag\nBloem,2,kg,1.10,2.20\nEieren,30,st,0.20,6.00\n",
      "Melk 1 l,12,0.95,11.40\nKaas 1 kg,1,14.00,14.00\n",
      "﻿Item\tQty\tAmount\nSugar 1 kg\t3\t4,50\n",
    ];
    expect(csvs.map((c) => ({ rows: parseCsv(c), lines: tableLines(parseCsv(c)).map((l) => JSON.stringify(l)) }))).toMatchSnapshot();
    const rows: (string | number)[][] = [
      ["Supplier Metro"],
      ["Code", "Product", "Qty", "Unit", "Unit price", "Total"],
      ["FLR-25", "Flour 25 kg", 2, "pc", 34.5, 69],
      ["B1", "Butter & cream 250 g", 10, "st", "1,89", "18,90"],
    ];
    const plain = await parseXlsx(xlsx(rows, false));
    expect(await parseXlsx(xlsx(rows, true))).toEqual(plain);
    expect({ rows: plain, lines: tableLines(plain).map((l) => JSON.stringify(l)) }).toMatchSnapshot();
  });

  it("reads a real Excel workbook: the first sheet, numbers as written, a date as yyyy-mm-dd", async () => {
    // Made with a spreadsheet library (styles, shared strings, a date cell, a second sheet), unlike the minimal ones above.
    const rows = await parseXlsx(fx("invoice.xlsx"));
    expect(rows).toEqual([
      ["Supplier Metro"],
      ["Invoice no.", "INV-2026-0042", "Date", "2026-12-01"],
      ["Code", "Product", "Qty", "Unit", "Unit price", "Total"],
      ["FLR-25", "Flour 25 kg", "2", "pc", "34.5", "69"],
      ["B1", "Butter & cream 250 g", "10", "st", "1,89", "18,90"],
      ["OIL5", "Olive oil <extra> 5 l", "3", "pc", "27.4", "82.2"],
    ]);
    const read = await readInvoice(fx("invoice.xlsx"), "builtin");
    expect(read).toMatchObject({ kind: "xlsx", date: "2026-12-01", number: "INV-2026-0042", used: "builtin" });
    expect(read.lines.map((l) => [l.sku, l.description, l.qty, l.unitPrice, l.total])).toEqual([
      ["FLR-25", "Flour 25 kg", 2, 34.5, 69],
      ["B1", "Butter & cream 250 g", 10, 1.89, 18.9],
      ["OIL5", "Olive oil <extra> 5 l", 3, 27.4, 82.2],
    ]);
  });

  it("says in plain words when a workbook or a PDF can't be read", async () => {
    const noSheets = writeZip([{ name: "xl/workbook.xml", data: Buffer.from("<workbook><sheets/></workbook>") }]);
    await expect(parseXlsx(noSheets)).rejects.toThrow(/isn't a complete workbook/);
    await expect(parseXlsx(writeZip([{ name: "readme.txt", data: Buffer.from("hello") }]))).rejects.toThrow(/isn't an Excel workbook/);
    await expect(parsePdf(fx("invoice-locked.pdf"))).rejects.toBeInstanceOf(PdfLockedError);
    await expect(readInvoice(fx("invoice-locked.pdf"), "builtin")).rejects.toThrow(/locked with a password/);
    // Not a PDF inside: nothing to read, and the caller explains.
    expect(await parsePdf(Buffer.from("%PDF-1.4\nnothing useful"))).toEqual({ lines: [], images: [] });
  });

  it("puts text items back into lines, with two spaces where a column starts", () => {
    const item = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 6, height: 12 });
    expect(
      linesOf([
        item("69.00", 430, 700),
        item("Plain flour", 110, 700),
        item("25 kg", 110 + 12 * 6, 700), // one space on from "Plain flour"
        item("FLR-25", 40, 701), // a hair off the baseline: still the same line
        item(" ", 300, 700),
        item("Total", 40, 650),
        item("Header", 40, 800),
      ]),
    ).toEqual(["Header", "FLR-25  Plain flour 25 kg  69.00", "Total"]);
  });

  it("turns picture data into a PNG file Tesseract can open", () => {
    // 2 x 2: red, green / blue, white, with transparency that is dropped.
    const rgba = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 255, 255, 255, 255]);
    const png = toPng(rgba, 2, 2);
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]]).toEqual([2, 2, 8, 2]); // 2x2, 8 bits, RGB
    const idat = png.indexOf("IDAT");
    const pixels = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    // Each row: filter 0, then its pixels.
    expect([...pixels]).toEqual([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
    expect(() => toPng(new Uint8Array(5), 2, 2)).toThrow(/unsupported/);
  });

  it("keeps the two file-reading libraries behind one file each", () => {
    // ADR 0014: swapping a library must mean changing one file.
    const src = new URL("../src/", import.meta.url);
    const uses = (needle: string) =>
      readdirSync(src)
        .filter((f) => f.endsWith(".ts") && readFileSync(new URL(f, src), "utf8").includes(`from "${needle}`))
        .sort();
    expect(uses("unpdf")).toEqual(["pdf-read.ts"]);
    expect(uses("read-excel-file")).toEqual(["xlsx-read.ts"]);
  });

  it("finds the invoice number and date, sniffs file types and works out packs", () => {
    expect(
      ["Invoice no. INV-2026-0042 Date 2026-12-01", "Factuur nr: F/2026/77 datum 3/12/2026", "Pakbon 12345", "nothing here"].map((t) => [
        t,
        headerFacts(t),
      ]),
    ).toMatchSnapshot();
    const book = xlsx([["Product", "Qty", "Total"]]);
    const files: [string, Buffer][] = [
      ["pdf", fx("invoice-text.pdf")],
      ["png", fx("invoice.png")],
      ["xlsx", book],
      ["csv", Buffer.from("a;b\n1;2")],
      ["jpeg", Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
      ["text", Buffer.from("hello")],
      ["other zip", writeZip([{ name: "x.txt", data: Buffer.from("x") }])],
    ];
    expect(files.map(([name, b]) => [name, sniffInvoice(b)])).toMatchSnapshot();
    const cases: [Parameters<typeof packFor>[0], { packQty: number; packUnit: string } | null][] = [
      [{ description: "Butter unsalted 250 g", unitPrice: 1.89, qtyUnit: null }, null],
      [{ description: "Flour", unitPrice: 1.2, qtyUnit: "kg" }, null],
      [
        { description: "Salt fine", unitPrice: 2, qtyUnit: null },
        { packQty: 5, packUnit: "kg" },
      ],
      [{ description: "Tomatoes 6x400g", unitPrice: 9, qtyUnit: "each" }, null],
      [{ description: "Lemons", unitPrice: 0.3, qtyUnit: null }, null],
    ];
    expect(
      cases.map(([line, ex]) => {
        const o = packFor(line, ex);
        return [line.description, o.price, o.packQty, o.packUnit, o.from, !!o.assumed];
      }),
    ).toMatchSnapshot();
  });

  it("writes a zip it can read back, and refuses what isn't a zip", () => {
    const z = writeZip([
      { name: "a.txt", data: Buffer.from("héllo") },
      { name: "b/c.txt", data: Buffer.alloc(5000, 7) },
    ]);
    expect(readZip(z).map((e) => [e.name, e.data.length])).toEqual([
      ["a.txt", 6],
      ["b/c.txt", 5000],
    ]);
    expect(readZip(writeZip([{ name: "backup.json", data: Buffer.from('{"a":1}') }])).map((e) => [e.name, e.data.toString()])).toEqual([
      ["backup.json", '{"a":1}'],
    ]);
    expect(() => readZip(Buffer.from("not a zip at all, sorry"))).toThrow(/not a zip/);
  });

  it("reads a whole file: CSV with the built-in reader; pictures need another reader", async () => {
    const r = await readInvoice(Buffer.from("Description;Qty;Unit price;Total\nFlour 25 kg;2;34,50;69,00\n"), "builtin");
    expect(r.lines).toHaveLength(1);
    expect(r.used).toBe("builtin");
    await expect(readInvoice(fx("invoice.png"), "builtin")).rejects.toThrow(/can't read pictures/);
    const scan = await readInvoice(fx("invoice-scan.pdf"), "tesseract", { ocr: async () => "Flour 25 kg 2 34,50 69,00\nTotal 69,00" });
    expect(scan.used).toBe("tesseract");
    expect(scan.lines.map((l) => l.description)).toEqual(["Flour 25 kg"]);
    const ai = await readInvoice(fx("invoice.png"), "ai", {
      ai: async () => ({
        vendor: "Metro",
        date: "2026-12-02",
        number: "A-7",
        lines: [{ raw: "", description: "Saffron", sku: "", qty: 1, qtyUnit: null, unitPrice: 12, total: 12 }],
      }),
    });
    expect([ai.used, ai.vendor, ai.lines.length]).toEqual(["ai", "Metro", 1]);
    await expect(readInvoice(Buffer.from([1, 2, 3, 4, 5]), "builtin")).rejects.toThrow(/isn't supported/);
  });
});

/* Worked by hand: what a line says, not what a recorded file produced. */
describe("lines that are easy to misread", () => {
  it("says so when a file holds no invoice lines, instead of showing an empty preview", async () => {
    const r = await readInvoice(Buffer.from("first, second, third\nnothing, to, see"), "builtin");
    expect(r.lines).toEqual([]);
    expect(r.warnings.join(" ")).toMatch(/No invoice lines were found/);
  });
  it("reads 1.250 in a Qty column with kg in the Unit column as one and a quarter kilos", () => {
    const rows = parseCsv("Article;Description;Qty;Unit;Unit price;Total\nCH-1;Cheese Gouda per kg;1.250;kg;9,80;12,25");
    expect(tableLines(rows)[0]).toMatchObject({ qty: 1.25, qtyUnit: "kg", unitPrice: 9.8, total: 12.25 });
    // No unit beside it: a thousand-point stays one.
    expect(tableLines(parseCsv("Description;Qty;Unit price;Total\nBox;1.250;1,00;1250,00"))[0]).toMatchObject({ qty: 1250 });
  });
  it("reads 1.250 kg as one and a quarter kilos, not as 1250", () => {
    // 1.25 kg at 2.40 a kilo is 3.00 in all.
    expect(parseTextLine("Bloem tarwe 1.250 kg 2,40 3,00")).toMatchObject({
      description: "Bloem tarwe",
      qty: 1.25,
      qtyUnit: "kg",
      unitPrice: 2.4,
      total: 3,
    });
    // A thousand-point that is not before a unit stays a thousand: 1.250 pieces would be odd, 1.250 euro is not.
    expect(money("1.250,00")).toBe(1250);
  });

  it("leaves deposits, transport and credit lines out, and says so", async () => {
    const csv = [
      "Description;Qty;Unit price;Total",
      "Butter unsalted 250 g;10;1,89;18,90",
      "Leeggoed krat;2;1,50;3,00",
      "Transport;1;25,00;25,00",
      "Cream returned 1 l;-2;2,10;-4,20",
    ].join("\n");
    const out = await readInvoice(Buffer.from(csv), "builtin");
    expect(out.lines.map((l) => l.description)).toEqual(["Butter unsalted 250 g"]);
    expect(out.warnings).toEqual([
      "Left out because they are charges, not products: Leeggoed krat, Transport.",
      "Left out because they are credits (a minus), which are not prices: Cream returned 1 l. Check the credit note by hand.",
    ]);
  });
});
