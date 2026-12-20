/**
 * Price requests, phase R3 (ADR 0039): matches what a reader found in a supplier's quote file to the lines of the request. Pure: the
 * file is read elsewhere (the invoice reader, outside any company transaction) and only its lines come in. A match is a proposal the person
 * confirms or fixes on the answer form; nothing is saved here. Matching is by the words of the name, never by a guess at a price.
 */
export interface QuoteLine {
  description: string;
  /** The price of one pack in cents, and the pack as far as it could be told. */
  packPriceCents: number;
  packQty: number;
  packUnit: string;
  /** True when the pack size was not printed and is a guess (one piece, or the size already on the price list). */
  assumed: boolean;
}
export interface WantedLine {
  id: string;
  name: string;
}
export interface Proposal {
  lineId: string;
  /** What the file said, as printed. */
  found: string;
  packQty: number;
  packUnit: string;
  packPriceCents: number;
  assumed: boolean;
  /** 0 to 1: how much of the shorter name the two share. */
  score: number;
}

const STOP = new Set([
  "de",
  "du",
  "la",
  "le",
  "les",
  "het",
  "een",
  "van",
  "met",
  "the",
  "and",
  "of",
  "en",
  "et",
  "a",
  "per",
  "kg",
  "g",
  "l",
  "ml",
  "cl",
]);

/** Lower case, no accents, no digits or punctuation, no little words: "Boter, ongezouten 250 g" becomes ["boter", "ongezouten"]. */
export function quoteWords(s: string): string[] {
  const out = s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));
  return [...new Set(out)];
}

/** A pair matches when more than this share of the shorter name is shared: one word of two is not enough. */
export const MATCH_FROM = 0.5;

/** One proposal per wanted line that has a clear best match; a file line serves one request line only. Lines nobody matched are returned in `missing`. */
export function proposeAnswers(wanted: WantedLine[], found: QuoteLine[]): { proposals: Proposal[]; missing: string[]; unused: string[] } {
  const ws = found.map((f) => quoteWords(f.description));
  const pairs: { w: number; f: number; score: number }[] = [];
  wanted.forEach((line, w) => {
    const a = quoteWords(line.name);
    if (!a.length) return;
    ws.forEach((b, f) => {
      if (!b.length) return;
      const shared = a.filter((x) => b.includes(x)).length;
      const score = shared / Math.min(a.length, b.length);
      if (score > MATCH_FROM) pairs.push({ w, f, score });
    });
  });
  // Best pairs first; on a tie the shorter file line (fewer extra words) wins.
  pairs.sort((x, y) => y.score - x.score || ws[x.f]!.length - ws[y.f]!.length || x.w - y.w || x.f - y.f);
  const takenW = new Set<number>();
  const takenF = new Set<number>();
  const proposals: Proposal[] = [];
  for (const p of pairs) {
    if (takenW.has(p.w) || takenF.has(p.f)) continue;
    takenW.add(p.w);
    takenF.add(p.f);
    const f = found[p.f]!;
    proposals.push({
      lineId: wanted[p.w]!.id,
      found: f.description,
      packQty: f.packQty,
      packUnit: f.packUnit,
      packPriceCents: f.packPriceCents,
      assumed: f.assumed,
      score: Math.round(p.score * 100) / 100,
    });
  }
  const order = new Map(wanted.map((w, i) => [w.id, i]));
  proposals.sort((a, b) => order.get(a.lineId)! - order.get(b.lineId)!);
  return {
    proposals,
    missing: wanted.filter((_, i) => !takenW.has(i)).map((w) => w.name),
    unused: found.filter((_, i) => !takenF.has(i)).map((f) => f.description),
  };
}

/** The supplier's delivery cost out of the charge lines of a quote ("Transport 12,50"): the sum of the ones that name delivery or transport. */
export function deliveryFromCharges(charges: { description: string; unitPrice: number; total: number | null }[]): number | null {
  let cents = 0;
  let any = false;
  for (const c of charges) {
    if (!/transport|deliver|livraison|levering|verzend|\bport\b|freight|shipping/i.test(c.description)) continue;
    const euros = c.total ?? c.unitPrice;
    if (!(euros > 0)) continue;
    cents += Math.round(euros * 100);
    any = true;
  }
  return any ? cents : null;
}
