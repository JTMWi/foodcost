import { parseLook, type Look } from "@foodcost/ui";

/**
 * A look as a file (ADR 0047): what the Look page downloads and reads back, so a look made on one server can be handed to
 * another business. Settings only; a file is read through `parseLook`, so anything it holds that is not a look is dropped.
 */
export const LOOK_FILE_KIND = "foodcost-look";

export function lookFile(look: Look): string {
  return JSON.stringify({ kind: LOOK_FILE_KIND, version: 1, ...look }, null, 2);
}

/** The look in a file, or null when the file is not one. */
export function readLookFile(text: string): Look | null {
  try {
    const raw = JSON.parse(text) as { kind?: unknown };
    if (!raw || typeof raw !== "object" || raw.kind !== LOOK_FILE_KIND) return null;
    return parseLook(raw);
  } catch {
    return null;
  }
}
