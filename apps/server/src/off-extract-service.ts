import { runExtractJob, setOffExtract } from "@foodcost/importer";

/**
 * The stored Open Food Facts extract (server setting `OFF_EXTRACT`, off unless "on"). The first look comes two minutes after
 * the start, then it is checked every six hours; the file is built again only when it is older than four weeks, and a failed
 * run leaves the old file in use (it is tried again at the next check).
 */
export function startOffExtract(env: Record<string, string | undefined>, file: string, log: (event: string, data?: unknown) => void): void {
  if (env.OFF_EXTRACT?.trim().toLowerCase() !== "on") return;
  setOffExtract(file);
  const run = () => void runExtractJob({ log }).catch((e: Error) => log("warning", `Open Food Facts extract: ${e.message}`));
  setTimeout(run, 120_000).unref();
  setInterval(run, 6 * 3600_000).unref();
}
