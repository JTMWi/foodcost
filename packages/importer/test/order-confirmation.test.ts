import { describe, expect, it } from "vitest";
import { linesFromText, parseTextLine } from "../src/invoice-read.ts";

/**
 * An order confirmation from a Belgian wholesaler, as the PDF reader gives it (text of pages 1 to 3, shortened,
 * customer anonymised). Its page header carries the supplier's address, which was once read as a product, and
 * its table has a unit code (CU) after the quantity, a promo and a discount column, and descriptions that wrap.
 */
const header = [
  "Orderbevestiging",
  "Van Zon Kampenhout  KLANT BV",
  "Mechelsesteenweg 27  TRIOMFLAAN INRIT 8",
  "B-1910 Kampenhout  1050 Elsene",
  "Belgie",
  "T. 016/53.66.40",
  "F. 016/53.66.55",
  "Ordernr.  Datum  Klantnummer  Ondernemingsnr.  Ritnr.  Verkoper",
  "EVO26071091  05/10/2026  KK04682  BTW BE0000.000.000  V48",
  "Afh/fact  BTW",
  "Art. Nr.  Omschrijving  Aantal  Eh  Ehp  Promo %  Subtotaal  Totaal",
  "korting %  Code",
];
const page1 = [
  ...header,
  "47869  CHIPS CROKY NATUREL ZOUT 20X40G  1  CU  10,41  10,41  5,00  9,89  6 %",
  "7315  HEINZ TOMATENKETCHUP PLASTIEK TUBE  8  CU  5,06  40,50  5,00  38,48  6 %",
  "875ML",
  "10206  BOTER VLOEIBAAR BAKKEN & BRADEN  6  CU  7,78  46,67  5,00  44,34  6 %",
  "GEKLAARD 1L DEBIC",
  "5658  GARNEERSPUIT-MONDJE PLAST GLAD 7 ST 4-  2  CU  6,95  13,90  5,00  13,21  21 %",
  "16MM HENDI",
  "P. 1",
];
const page3 = [
  ...header,
  "Regelbedrag  Financiële korting  Basisbedrag BTW  BTW  BTW %",
  "290,53  14,53  276,00  57,96  21,00  333,96 EUR",
  "Totaal  1.002,92 EUR",
  "P. 3",
];

describe("order confirmation with a unit code and wrapped descriptions", () => {
  it("reads the product lines and nothing from the page header or footer", () => {
    const lines = linesFromText([...page1, ...page3]);
    expect(lines.map((l) => [l.sku, l.description, l.qty, l.unitPrice, l.total])).toEqual([
      ["47869", "CHIPS CROKY NATUREL ZOUT 20X40G", 1, 9.8895, 9.89],
      ["7315", "HEINZ TOMATENKETCHUP PLASTIEK TUBE 875ML", 8, 4.807, 38.48],
      ["10206", "BOTER VLOEIBAAR BAKKEN & BRADEN GEKLAARD 1L DEBIC", 6, 7.391, 44.34],
      ["5658", "GARNEERSPUIT-MONDJE PLAST GLAD 7 ST 4 16MM HENDI", 2, 6.6025, 13.21],
    ]);
    /* the printed price before the 5% discount is kept next to the price after it */
    expect(lines.map((l) => l.listPrice)).toEqual([10.41, 5.06, 7.78, 6.95]);
    expect(lines.every((l) => l.qtyUnit === "each")).toBe(true);
  });

  it("never takes an address for a product", () => {
    expect(parseTextLine("Mechelsesteenweg 27  TRIOMFLAAN INRIT 8")).toBeNull();
  });

  it("does not glue a loose line onto a product when the table has no unit code", () => {
    const lines = linesFromText(["Butter 250g  2  3,10  6,20", "Thank you for your order"]);
    expect(lines.map((l) => l.description)).toEqual(["Butter 250g"]);
  });
});
