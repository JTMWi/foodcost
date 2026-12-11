import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  headerFacts,
  linesFromText,
  money,
  packFor,
  parseCsv,
  parseTextLine,
  parsePdf,
  parseXlsx,
  readInvoice,
  sniffInvoice,
  tableLines,
} from "../src/invoice-read.ts";
import { readZip, writeZip } from "../src/zip.ts";

/**
 * Regression: the invoice readers must read files the way they did. The
 * recorded results (__snapshots__) were taken while the readers still agreed
 * with the app this one replaced.
 */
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
      data: Buffer.from('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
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

  it("reads the three PDFs (text, browser-made Type0 fonts, a scan)", () => {
    for (const f of ["invoice-text.pdf", "factuur.pdf", "invoice-scan.pdf"]) {
      const pdf = parsePdf(fx(f));
      expect(
        { lines: pdf.lines, images: pdf.images.map((b) => b.length), read: linesFromText(pdf.lines).map((l) => JSON.stringify(l)) },
        f,
      ).toMatchSnapshot();
    }
    const l = linesFromText(parsePdf(fx("invoice-text.pdf")).lines);
    expect(l.length).toBe(3);
    expect(l[0]).toMatchObject({ sku: "FLR-25", description: "Plain flour 25 kg", qty: 2, unitPrice: 34.5, total: 69 });
    expect(linesFromText(parsePdf(fx("factuur.pdf")).lines).map((x) => [x.sku, x.total])).toEqual([
      ["FL25", 69],
      ["BO250", 18.9],
    ]);
    expect(parsePdf(fx("invoice-scan.pdf")).images.length).toBe(1);
  });

  it("reads CSV and Excel tables, with and without a header row", () => {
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
    const plain = parseXlsx(xlsx(rows, false));
    expect(parseXlsx(xlsx(rows, true))).toEqual(plain);
    expect({ rows: plain, lines: tableLines(plain).map((l) => JSON.stringify(l)) }).toMatchSnapshot();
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
