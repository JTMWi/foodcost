import { Worker } from "node:worker_threads";
import { getDocumentProxy, renderPageAsImage } from "unpdf";
import { PAGE_LONG_EDGE, PAGE_MAX_PIXELS, PDF_MAX_PAGES } from "./limits.ts";

/**
 * Draws the pages of a PDF as pictures for a screen (ADR 0029, phase 5; ADR 0014 amendment). With `pdf-read.ts` in the importer, this is
 * one of the two files that import `unpdf`. The drawing is done by `@napi-rs/canvas`, which ships prebuilt binaries (no build step).
 * A PDF is untrusted input to a large parser, so the app calls `drawPdf`, which runs it on a thread that is stopped when it takes too
 * long or the process grows too much.
 */
export class PdfLockedError extends Error {
  constructor() {
    super("This PDF is locked with a password. Save a copy without the password and try again.");
  }
}
export class PdfTooManyPagesError extends Error {
  readonly pages: number;
  constructor(pages: number) {
    super(`This PDF has ${pages} pages. A screen shows at most ${PDF_MAX_PAGES}: split it, or send fewer pages.`);
    this.pages = pages;
  }
}
export class PdfTooHeavyError extends Error {
  readonly why: "time" | "memory" | "ended";
  constructor(why: "time" | "memory" | "ended", cause?: unknown) {
    super("This PDF is too large or too complicated to draw here. Save it as a picture (PNG or JPG) and upload that.", { cause });
    this.why = why;
  }
}
export class PdfBusyError extends Error {
  constructor() {
    super("Other PDFs are being drawn right now. Wait a moment and send this one again.");
  }
}
export class PdfUnreadableError extends Error {
  constructor() {
    super("This PDF could not be read. Save it again from the program that made it, or upload a picture (PNG or JPG).");
  }
}

/** The scale that makes the long edge `PAGE_LONG_EDGE` pixels without going over `PAGE_MAX_PIXELS`. Pure, so it can be worked by hand. */
export function pageScale(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 1;
  const byEdge = PAGE_LONG_EDGE / Math.max(width, height);
  const byPixels = Math.sqrt(PAGE_MAX_PIXELS / (width * height));
  return Math.min(byEdge, byPixels);
}

/** Draws every page on this thread (at most `PDF_MAX_PAGES`; more is refused). Only the worker and tests call it. */
export async function drawPdfHere(input: Uint8Array): Promise<Uint8Array[]> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // A copy: PDF.js takes over the bytes it is given.
    pdf = await getDocumentProxy(new Uint8Array(input), { verbosity: 0 });
  } catch (e) {
    if ((e as Error)?.name === "PasswordException") throw new PdfLockedError();
    throw new PdfUnreadableError();
  }
  try {
    if (pdf.numPages > PDF_MAX_PAGES) throw new PdfTooManyPagesError(pdf.numPages);
    if (pdf.numPages < 1) throw new PdfUnreadableError();
    const out: Uint8Array[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const view = page.getViewport({ scale: 1 });
      out.push(
        await renderPageAsImage(pdf, n, {
          canvasImport: () => import("@napi-rs/canvas"),
          scale: pageScale(view.width, view.height),
          format: "jpeg",
          quality: 0.88,
        }),
      );
    }
    return out;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

export interface DrawLimits {
  ms?: number;
  growBytes?: number;
}
const DRAW_MS = 30_000;
const DRAW_GROW = 512 * 1024 * 1024;

/** How many PDFs may wait while one is drawn; one more is told to try again. */
export const PDF_WAITING_MAX = 2;
let drawing: Promise<unknown> = Promise.resolve();
let waiting = 0;

/**
 * The pages of a PDF as JPEG pictures. One PDF is drawn at a time on this server: each drawing may take half a gigabyte, so several
 * at once could use up the machine. A few wait their turn; more than that are refused with `PdfBusyError`.
 */
export async function drawPdf(input: Uint8Array, limits: DrawLimits = {}): Promise<Buffer[]> {
  if (waiting > PDF_WAITING_MAX) throw new PdfBusyError();
  waiting++;
  const before = drawing;
  let free!: () => void;
  drawing = new Promise<void>((done) => (free = done));
  try {
    await before;
    return await drawOne(input, limits);
  } finally {
    waiting--;
    free();
  }
}

/** Draws on a thread of its own that is stopped by the clock and the memory watch. */
function drawOne(input: Uint8Array, limits: DrawLimits): Promise<Buffer[]> {
  const ms = limits.ms ?? DRAW_MS;
  const grow = limits.growBytes ?? DRAW_GROW;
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
    worker.once("message", (m: { pages: Uint8Array[] } | { error: "locked" | "unreadable" | "pages"; pages?: number }) =>
      stop(() => {
        if ("pages" in m && Array.isArray(m.pages)) return resolve(m.pages.map((p) => Buffer.from(p)));
        const e = m as { error: string; pages?: number };
        reject(
          e.error === "locked"
            ? new PdfLockedError()
            : e.error === "pages"
              ? new PdfTooManyPagesError(e.pages ?? 0)
              : new PdfUnreadableError(),
        );
      }),
    );
    worker.once("error", (e) => stop(() => reject(new PdfTooHeavyError("ended", e))));
    worker.once("exit", () => stop(() => reject(new PdfTooHeavyError("ended"))));
  });
}
