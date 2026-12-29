import { parseLook, type Look } from "@foodcost/ui";

/**
 * A look as a file (ADR 0047): what the Look page downloads and reads back, so a look made on one server can be handed to
 * another business. Settings only; a file is read through `parseLook`, so anything it holds that is not a look is dropped.
 * Since the library of named looks, a file also carries the look's `name`; an older file without one is still read.
 */
export const LOOK_FILE_KIND = "foodcost-look";

export function lookFile(look: Look, name?: string): string {
  return JSON.stringify({ kind: LOOK_FILE_KIND, version: 1, ...(name ? { name } : {}), ...look }, null, 2);
}

/** The look in a file with its name (null for an older file), or null when the file is not a look file. */
export function readLookFile(text: string): { look: Look; name: string | null } | null {
  try {
    const raw = JSON.parse(text) as { kind?: unknown; name?: unknown };
    if (!raw || typeof raw !== "object" || raw.kind !== LOOK_FILE_KIND) return null;
    const look = parseLook(raw);
    if (!look) return null;
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : null;
    return { look, name };
  } catch {
    return null;
  }
}

/** A file name for a downloaded look: the look's name in plain letters, else its starting look. */
export function lookFileName(look: Look, name: string): string {
  const plain = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `look-${plain || look.theme}.json`;
}
