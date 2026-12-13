import { copyFileSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Reading photos and scanned PDFs on this server with Tesseract (English and
 * Dutch). The packages ship with the app at fixed versions, so nothing is
 * downloaded or installed while it runs; a company switches the reader on in
 * its invoice settings. One worker is kept while it is busy and stopped after
 * a minute without work, because it holds a lot of memory.
 */
const require = createRequire(import.meta.url);
const IDLE_MS = 60_000;
const LANGS = ["eng", "nld"] as const;

type Worker = { recognize(img: Buffer): Promise<{ data: { text: string } }>; terminate(): Promise<unknown> };
let worker: Promise<Worker> | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;
let langDir: string | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** Both languages in one folder, as Tesseract wants them (the packages keep them apart). */
function languages(): string {
  if (langDir) return langDir;
  const dir = mkdtempSync(join(tmpdir(), "foodcost-ocr-"));
  for (const l of LANGS) {
    const pkg = dirname(require.resolve(`@tesseract.js-data/${l}/package.json`));
    copyFileSync(join(pkg, "4.0.0_best_int", `${l}.traineddata.gz`), join(dir, `${l}.traineddata.gz`));
  }
  return (langDir = dir);
}

async function start(): Promise<Worker> {
  const { createWorker } = await import("tesseract.js");
  // cacheMethod "none": read the language files from our folder, never write a cache next to the app.
  return (await createWorker([...LANGS], 1, {
    langPath: languages(),
    gzip: true,
    cacheMethod: "none",
    logger: () => {},
    // Without a handler Tesseract throws from inside a worker message, outside every promise, and Node exits
    // (a cut-off picture did that). The failing recognize() call still rejects, which is how the caller hears.
    errorHandler: () => {},
  })) as unknown as Worker;
}

export async function stopOcr() {
  if (idle) clearTimeout(idle);
  idle = null;
  const w = worker;
  worker = null;
  if (w)
    await w.then(
      (x) => x.terminate(),
      () => {},
    );
}

/** The text in a picture (JPEG, PNG or WebP). One picture at a time, so a busy kitchen can't start ten workers. */
export function recognizeText(img: Buffer): Promise<string> {
  const run = async () => {
    if (idle) clearTimeout(idle);
    worker ??= start();
    let w: Worker;
    try {
      w = await worker;
    } catch (e) {
      worker = null;
      throw new Error(`Tesseract couldn't start: ${String((e as Error)?.message ?? e).slice(0, 200)}`, { cause: e });
    }
    try {
      const r = await w.recognize(img);
      return String(r?.data?.text ?? "");
    } catch (e) {
      // A worker that met a bad picture may be left half way: drop it, the next picture starts a fresh one.
      void stopOcr();
      throw new Error(`Tesseract couldn't read the picture: ${String((e as Error)?.message ?? e).slice(0, 200)}`, { cause: e });
    } finally {
      idle = setTimeout(() => void stopOcr(), IDLE_MS);
      idle.unref?.();
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}
