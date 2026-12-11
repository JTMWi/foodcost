import { parentPort, workerData } from "node:worker_threads";
import { PdfLockedError, readPdfHere } from "./pdf-read.ts";

/* Reads one PDF and answers once. Started and, when it must be, stopped by `parsePdf` in pdf-read.ts. */
try {
  const { lines, images } = await readPdfHere(workerData as Uint8Array);
  parentPort!.postMessage({ lines, images });
} catch (e) {
  if (e instanceof PdfLockedError) parentPort!.postMessage({ locked: true });
  else throw e;
}
