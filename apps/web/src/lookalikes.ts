/** An ingredient as far as telling look-alikes apart goes. */
export interface Named {
  id: string;
  name: string;
  groupId: string | null;
  kind: string;
}

const small = new Set(["of", "the", "de", "la", "le", "du", "des", "and", "et", "en", "van", "met"]);

/** One word without accents, case or a plural s: "Tomatoes" and "tomato" come out the same. */
function stem(word: string): string {
  const w = word
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("oes")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

/** What two names must share to look alike: the same words in any order, small words and plurals left out. */
export function likeness(name: string): string {
  return name
    .split(/[\s,;/()+-]+/)
    .map(stem)
    .filter((w) => w && !small.has(w))
    .sort()
    .join(" ");
}

/**
 * Ingredients that look like the same thing written twice ("Crushed tomatoes" and "tomato, crushed"). Only a hint to look at: nothing is
 * merged or changed. Ingredients the business already grouped together (the same product from other suppliers) are not reported, and a
 * supply is never compared with food.
 */
export function lookAlikes<T extends Named>(list: T[]): T[][] {
  const by = new Map<string, T[]>();
  for (const i of list) {
    const key = `${i.kind}|${likeness(i.name)}`;
    if (likeness(i.name)) by.set(key, [...(by.get(key) ?? []), i]);
  }
  return [...by.values()]
    .filter((g) => g.length > 1)
    .filter((g) => !(g[0]!.groupId && g.every((i) => i.groupId === g[0]!.groupId)))
    .sort((a, b) => a[0]!.name.localeCompare(b[0]!.name));
}
