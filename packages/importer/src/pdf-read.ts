import { Worker } from "node:worker_threads";
import { deflateSync } from "node:zlib";
import { extractImages, getDocumentProxy } from "unpdf";

/**
 * Reads a PDF through `unpdf`, a wrapper around Mozilla's PDF.js (ADR 0014):
 * the text of each page as lines, and the pictures on its pages (a scanned
 * invoice is one picture per page) as PNG files for Tesseract. This file is
 * the only one that imports the library.
 */
const MAX_PAGES = 40;
const MAX_IMAGES = 6;
/** Pictures of one PDF together, unpacked (a page scanned at 300 dpi in colour is about 35 MB). */
const MAX_IMAGE_BYTES = 160 * 1024 * 1024;
const MAX_LINES = 20_000;

export class PdfLockedError extends Error {
  constructor() {
    super("This PDF is locked with a password. Save a copy without the password and try again.");
  }
}
/** The PDF needed more time or memory than one invoice may take (see `parsePdf`). */
export class PdfTooHeavyError extends Error {
  /** What stopped it: the clock, the memory watch, or the reading thread ending on its own (out of memory, a crash). */
  readonly why: "time" | "memory" | "ended";
  constructor(why: "time" | "memory" | "ended", cause?: unknown) {
    super("This PDF is too large or too complicated to read here. Try the AI reader, or ask the supplier for a CSV or Excel file.", {
      cause,
    });
    this.why = why;
  }
}

interface Item {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Text items of one page, as lines top to bottom. Items on one baseline make a line; a gap wider than a
 * letter and a half becomes two spaces, which is how the line reader tells columns from words.
 */
export function linesOf(items: Item[]): string[] {
  const words = items.filter((i) => i.str.trim());
  // Top of the page first (PDF y runs upward), then left to right.
  words.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Item[][] = [];
  for (const w of words) {
    const row = rows[rows.length - 1];
    const tolerance = Math.max(2, (w.height || 10) * 0.35);
    if (row && Math.abs(row[0]!.y - w.y) <= tolerance) row.push(w);
    else rows.push([w]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let out = "";
    let end = 0;
    let letter = 5;
    for (const [i, w] of row.entries()) {
      const s = w.str.replace(/\s+/g, " ").trim();
      if (i > 0) {
        const gap = w.x - end;
        out += gap > letter * 1.5 ? "  " : gap > letter * 0.2 ? " " : "";
      }
      out += s;
      end = w.x + w.width;
      if (s.length && w.width > 0) letter = w.width / s.length;
    }
    return out;
  });
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

/** Pixels (grey, RGB or RGBA, 8 bits each; the library gives RGBA) as a PNG file. Transparency is dropped: OCR reads the page, not through it. */
export function toPng(data: Uint8Array | Uint8ClampedArray, width: number, height: number): Buffer {
  const channels = Math.round(data.length / (width * height));
  if (![1, 3, 4].includes(channels) || data.length !== width * height * channels) throw new Error("unsupported picture data");
  const out = channels === 4 ? 3 : channels;
  const raw = Buffer.alloc(height * (1 + width * out));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * out);
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * channels;
      const to = row + 1 + x * out;
      for (let c = 0; c < out; c++) raw[to + c] = data[from + c]!;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = out === 1 ? 0 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

/**
 * Reads the PDF on this thread. Only `pdf-worker.ts` and tests call it: a PDF comes from outside and a
 * small one can unpack to gigabytes, so the app reads PDFs through `parsePdf`, which can stop the work.
 * A PDF that can't be opened gives nothing (the caller says it looks like a scan or has no lines); one
 * locked with a password says so.
 */
export async function readPdfHere(input: Uint8Array): Promise<{ lines: string[]; images: Buffer[] }> {
  const lines: string[] = [];
  const images: Buffer[] = [];
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // A copy: PDF.js takes over the bytes it is given.
    pdf = await getDocumentProxy(new Uint8Array(input), { verbosity: 0 });
  } catch (e) {
    if ((e as Error)?.name === "PasswordException") throw new PdfLockedError();
    return { lines, images };
  }
  try {
    let pictureBytes = 0;
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const it of content.items) {
        if (!("str" in it)) continue;
        items.push({ str: it.str, x: it.transform[4] as number, y: it.transform[5] as number, width: it.width, height: it.height });
      }
      for (const l of linesOf(items)) if (lines.length < MAX_LINES) lines.push(l);
      if (images.length >= MAX_IMAGES) continue;
      let found: Awaited<ReturnType<typeof extractImages>> = [];
      try {
        found = await extractImages(pdf, n);
      } catch {
        // A picture PDF.js can't decode: the text of the page still counts.
      }
      for (const im of found) {
        // Logos and rules are pictures too: only something the size of a scanned page is worth reading.
        if (images.length >= MAX_IMAGES || im.width < 300 || im.height < 100) continue;
        pictureBytes += im.data.length;
        if (pictureBytes > MAX_IMAGE_BYTES) break;
        try {
          images.push(toPng(im.data, im.width, im.height));
        } catch {
          // Not 8-bit grey, RGB or RGBA: left out.
        }
      }
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
  return { lines, images };
}

export interface PdfLimits {
  /** Longest one PDF may take. */
  ms?: number;
  /** Most memory the whole process may grow by while one PDF is read. */
  growBytes?: number;
}
const PDF_MS = 30_000;
const PDF_GROW = 512 * 1024 * 1024;

/**
 * The text lines of a PDF and the pictures on its pages (PNG). The PDF is read on a thread of its own
 * that is stopped when it takes too long or the process grows too much: whatever the file does once it
 * is unpacked (a flate, JBIG2 or JPEG 2000 bomb, an endless loop), the server keeps answering.
 */
export function parsePdf(input: Uint8Array, limits: PdfLimits = {}): Promise<{ lines: string[]; images: Buffer[] }> {
  const ms = limits.ms ?? PDF_MS;
  const grow = limits.growBytes ?? PDF_GROW;
  return new Promise((resolve, reject) => {
    const bytes = new Uint8Array(input); // a copy the worker takes over
    const worker = new Worker(new URL("./pdf-worker.ts", import.meta.url), {
      workerData: bytes,
      transferList: [bytes.buffer],
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const before = process.memoryUsage().rss;
    let done = false;
    const stop = (act: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(watch);
      void worker.terminate();
      act();
    };
    const timer = setTimeout(() => stop(() => reject(new PdfTooHeavyError("time"))), ms);
    const watch = setInterval(() => {
      if (process.memoryUsage().rss - before > grow) stop(() => reject(new PdfTooHeavyError("memory")));
    }, 25);
    worker.once("message", (m: { lines: string[]; images: Uint8Array[] } | { locked: true }) =>
      stop(() => ("locked" in m ? reject(new PdfLockedError()) : resolve({ lines: m.lines, images: m.images.map((i) => Buffer.from(i)) }))),
    );
    // Out of memory inside the worker, or anything else that ends it without an answer.
    worker.once("error", (e) => stop(() => reject(new PdfTooHeavyError("ended", e))));
    worker.once("exit", () => stop(() => reject(new PdfTooHeavyError("ended"))));
  });
}
