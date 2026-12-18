/*
 * Every catalogue the apps ship, read from their locale folders as the build finds them, so the list the Texts screen shows can
 * never be out of step with the apps. Only this screen asks for them (a lazy chunk). Another language is a folder next to `en`.
 */
export type Catalogue = Record<string, string>;
/** part -> language -> key -> text */
export type Catalogues = Record<string, Record<string, Catalogue>>;

const appFiles = import.meta.glob("../../*/src/locales/*/*.json", { import: "default" });
const uiFiles = import.meta.glob("../../../packages/ui/src/locales/*.json", { import: "default" });
const arrangeFiles = import.meta.glob("../../../packages/ui/src/home-arrange/locales/*/*.json", { import: "default" });

/** Which part and language a catalogue file belongs to, by where it is. */
export function whereIs(path: string): { part: string; language: string } | null {
  // The back office's own files come back relative to this folder, without a name for the app.
  const own = /^\.{1,2}\/(?:src\/)?locales\/([^/]+)\/[^/]+\.json$/.exec(path);
  if (own) return { part: "admin", language: own[1]! };
  const arrange0 = /home-arrange\/locales\//.test(path);
  const m = arrange0 ? null : /(?:^|\/)([^/]+)\/src\/locales\/([^/]+)\/[^/]+\.json$/.exec(path);
  if (m && m[1] !== "ui") return { part: m[1]!, language: m[2]! };
  const arrange = /home-arrange\/locales\/([^/]+)\/[^/]+\.json$/.exec(path);
  if (arrange) return { part: "ui-arrange", language: arrange[1]! };
  const ui = /packages\/ui\/src\/locales\/([^/]+)\.json$/.exec(path);
  if (ui) return { part: "ui", language: ui[1]! };
  return null;
}

export async function loadCatalogues(): Promise<Catalogues> {
  const out: Catalogues = {};
  const all = { ...appFiles, ...uiFiles, ...arrangeFiles };
  await Promise.all(
    Object.entries(all).map(async ([path, load]) => {
      const at = whereIs(path);
      if (!at) return;
      const texts = (await load()) as Catalogue;
      Object.assign(((out[at.part] ??= {})[at.language] ??= {}), texts);
    }),
  );
  return out;
}

/** "x_one" and "x_other" are two texts of one sentence; a language may need other plural forms, so each key is edited as it stands. */
export const values = (text: string) =>
  [...text.matchAll(/\{\{(\w+)\}\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");
