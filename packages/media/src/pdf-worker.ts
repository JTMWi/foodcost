import { parentPort, workerData } from "node:worker_threads";
import { drawPdfHere, PdfLockedError, PdfTooManyPagesError, PdfUnreadableError } from "./pdf-pages.ts";

/* Draws one PDF and answers once. Started and, when it must be, stopped by `drawPdf` in pdf-pages.ts. */
try {
  parentPort!.postMessage({ pages: await drawPdfHere(workerData as Uint8Array) });
} catch (e) {
  if (e instanceof PdfLockedError) parentPort!.postMessage({ error: "locked" });
  else if (e instanceof PdfTooManyPagesError) parentPort!.postMessage({ error: "pages", pages: e.pages });
  else if (e instanceof PdfUnreadableError) parentPort!.postMessage({ error: "unreadable" });
  else throw e;
}
