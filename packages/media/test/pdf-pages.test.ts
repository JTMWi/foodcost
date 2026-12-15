import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  drawPdf,
  PAGE_LONG_EDGE,
  pageScale,
  PdfBusyError,
  PdfLockedError,
  PdfTooHeavyError,
  PdfTooManyPagesError,
  PdfUnreadableError,
  sniffPicture,
} from "../src/index.ts";

/*
 * Drawing a PDF as pictures for a screen (ADR 0029, phase 5). The PDFs are made here by hand, so the page count and sizes are known,
 * plus the importer's own locked invoice.
 */
const fixtures = join(import.meta.dirname, "..", "..", "importer", "test", "fixtures");

/** A PDF of `sizes` pages (width, height in points), each with a line of text. Worked by hand: no library writes it. */
function makePdf(sizes: [number, number][]): Uint8Array {
  const objs: string[] = [];
  const add = (body: string) => objs.push(body) && objs.length;
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds: number[] = [];
  const pagesId = objs.length + 1 + sizes.length * 2; // known below
  for (const [w, h] of sizes) {
    const text = `BT /F1 24 Tf 40 ${h - 60} Td (Menu page) Tj ET`;
    const content = add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
      ),
    );
  }
  const pages = add(`<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${sizes.length} >>`);
  if (pages !== pagesId) throw new Error("test PDF numbering");
  const catalog = add(`<< /Type /Catalog /Pages ${pages} 0 R >>`);
  let out = "%PDF-1.4\n";
  const at: number[] = [];
  objs.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/** Width and height of a JPEG, from its start-of-frame marker. */
function jpegSize(b: Uint8Array): { width: number; height: number } {
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) throw new Error("not a jpeg");
    const marker = b[i + 1]!;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
    i += 2 + ((b[i + 2]! << 8) | b[i + 3]!);
  }
  throw new Error("no size");
}

describe("the scale of a page", () => {
  it("puts the long edge at 2160 pixels", () => {
    expect(pageScale(595, 842)).toBeCloseTo(2160 / 842, 6);
    expect(pageScale(842, 595)).toBeCloseTo(2160 / 842, 6);
  });
  it("keeps a huge page under 12 million pixels, and a small one at its edge", () => {
    // A 200 x 200 point page: edge scale 10.8 gives 4.67 million pixels, within the limit.
    expect(pageScale(200, 200)).toBeCloseTo(10.8, 6);
    // A page shaped like a square poster of 5000 points would be 2160 / 5000 = 0.432: 4.67 million. Nothing in range goes over.
    for (const [w, h] of [
      [595, 842],
      [5000, 5000],
      [14400, 100],
      [100, 14400],
    ] as const)
      expect(w * h * pageScale(w, h) ** 2).toBeLessThanOrEqual(12_000_000 + 1);
  });
  it("falls back to 1 for a page with no size", () => {
    expect(pageScale(0, 0)).toBe(1);
  });
});

describe("drawing a PDF", () => {
  it("draws each page of a two-page file as a JPEG with the long edge at 2160 pixels", async () => {
    const pages = await drawPdf(
      makePdf([
        [595, 842],
        [842, 595],
      ]),
    );
    expect(pages).toHaveLength(2);
    for (const p of pages) expect(sniffPicture(p)).toBe("image/jpeg");
    const [a, b] = pages.map((p) => jpegSize(p)) as [{ width: number; height: number }, { width: number; height: number }];
    expect(Math.max(a.width, a.height)).toBe(PAGE_LONG_EDGE);
    expect(a.height).toBeGreaterThan(a.width);
    expect(b.width).toBeGreaterThan(b.height);
    // A4 is 1 : 1.4143, so 2160 pixels long is 1527 across (rounded).
    expect(Math.abs(a.width - 1527)).toBeLessThanOrEqual(2);
  });

  it("draws one file at a time and refuses the ones that would wait too long", async () => {
    // One is being drawn, PDF_WAITING_MAX (2) wait, and the two after that are told to come back.
    const pdf = makePdf([[595, 842]]);
    const all = await Promise.allSettled([1, 2, 3, 4, 5].map(() => drawPdf(pdf)));
    expect(all.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "rejected", "rejected"]);
    for (const r of all.slice(3)) expect((r as PromiseRejectedResult).reason).toBeInstanceOf(PdfBusyError);
    // Once they are done the next one is drawn again.
    expect(await drawPdf(pdf)).toHaveLength(1);
  });

  it("draws the importer's own invoice", async () => {
    const pages = await drawPdf(new Uint8Array(readFileSync(join(fixtures, "invoice-text.pdf"))));
    expect(pages.length).toBeGreaterThanOrEqual(1);
    expect(sniffPicture(pages[0]!)).toBe("image/jpeg");
  });

  it("says a locked PDF is locked, in the invoice reader's own words", async () => {
    const err = await drawPdf(new Uint8Array(readFileSync(join(fixtures, "invoice-locked.pdf")))).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PdfLockedError);
    expect((err as Error).message).toBe("This PDF is locked with a password. Save a copy without the password and try again.");
  });

  it("refuses 21 pages and takes 20", async () => {
    const page: [number, number] = [200, 200];
    const err = await drawPdf(makePdf(Array.from({ length: 21 }, () => page))).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PdfTooManyPagesError);
    expect((err as PdfTooManyPagesError).pages).toBe(21);
    expect((err as Error).message).toContain("21 pages");
    expect(await drawPdf(makePdf(Array.from({ length: 20 }, () => page)))).toHaveLength(20);
  }, 60_000);

  it("refuses something that is not a PDF", async () => {
    const err = await drawPdf(new TextEncoder().encode("%PDF-1.4 this is not really a pdf at all")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PdfUnreadableError);
  });

  it("stops a PDF that takes too long", async () => {
    const err = await drawPdf(makePdf(Array.from({ length: 20 }, () => [595, 842] as [number, number])), { ms: 1 }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(PdfTooHeavyError);
    expect((err as PdfTooHeavyError).why).toBe("time");
  });

  it("stops a PDF that makes the process grow too much", async () => {
    // The watch compares the process's memory with what it was when the drawing started. The tests before this one leave memory behind
    // that the process may give back during the drawing, so the process can end up smaller than it started and a limit of 1 byte is
    // then never passed: the 20 pages came back instead of the refusal, now and then. A limit below any change is passed at the
    // watch's first look, whichever way the memory went.
    const err = await drawPdf(makePdf(Array.from({ length: 20 }, () => [595, 842] as [number, number])), {
      growBytes: Number.NEGATIVE_INFINITY,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PdfTooHeavyError);
    expect((err as PdfTooHeavyError).why).toBe("memory");
  });
});
