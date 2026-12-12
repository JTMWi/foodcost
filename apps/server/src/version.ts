import { readFileSync } from "node:fs";

/** What this install is, for the screen that says which update is running. The build comes from the image (BUILD_SHA). */
export interface AppVersion {
  version: string;
  build: string | null;
}

export function appVersion(env: Record<string, string | undefined> = process.env): AppVersion {
  let version = "0.0.0";
  try {
    version = String(
      (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string }).version ?? version,
    );
  } catch {
    /* no package.json next to the source: keep the placeholder */
  }
  const build = (env.BUILD_SHA ?? "").trim().slice(0, 7);
  return { version, build: build || null };
}
