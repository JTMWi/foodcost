/** Small text helpers shared by the parsers. */

export const clean = (v: unknown, max = 4000) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, max));

const ENT: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  deg: "°",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  eacute: "é",
  egrave: "è",
  ouml: "ö",
  uuml: "ü",
  auml: "ä",
  ndash: "–",
  mdash: "—",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  times: "×",
};

export function decode(s: unknown): string {
  return String(s == null ? "" : s).replace(/&(#x?[0-9a-f]+|[a-z0-9]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return Object.hasOwn(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()]! : m;
  });
}

export const stripTags = (s: unknown) =>
  decode(
    String(s == null ? "" : s)
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/(p|li|div|h\d)>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  );

export const fold = (s: unknown) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

export const asList = <T = unknown>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

export const r4 = (n: number) => Math.round(n * 10000) / 10000;
