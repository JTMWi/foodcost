/**
 * Which packs to order (ADR 0030). An ingredient can be sold in several pack sizes (flour per 1 kg, 5 kg or 10 kg). For an
 * amount needed, `choosePacks` takes the combination of whole packs that covers it with
 *   1. the least over (what comes in beyond the need), then
 *   2. the fewest packs, then
 *   3. the lowest price (a pack without a price counts as 0, so prices only decide when every size has one).
 * With one pack size this is the old rule: round up to whole packs.
 *
 * Pure. Amounts are in the stock unit. They are worked in whole steps of 0.0001 and then in steps of the largest common
 * divisor of the pack sizes. An optimal answer never holds as much as one more of the largest pack than the need (take one away
 * and it still covers), and the smaller packs never add up to a multiple that the largest pack could replace with fewer packs, so
 * the search is a small exact one over the smaller packs and the rest is filled with the largest.
 */
export interface PackOption {
  /** Any text that names the pack in the answer. */
  key: string;
  /** What one pack holds, in the stock unit. */
  size: number;
  priceCents: number | null;
}
export interface PackChoice {
  picks: { key: string; count: number }[];
  /** What the picks hold in all, in the stock unit. */
  total: number;
  /** What comes in beyond the need. */
  over: number;
}

const SCALE = 10_000;
/** The search table is at most this long; beyond it only the largest pack is used. */
const TABLE_MAX = 200_000;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export function choosePacks(need: number, options: PackOption[]): PackChoice | null {
  if (!(need > 0)) return { picks: [], total: 0, over: 0 };
  // One entry per size: the cheapest one (a priced pack before an unpriced one).
  const bySize = new Map<number, PackOption>();
  for (const o of options) {
    const size = Math.round(o.size * SCALE);
    if (!(size > 0)) continue;
    const seen = bySize.get(size);
    if (!seen || (o.priceCents != null && (seen.priceCents == null || o.priceCents < seen.priceCents))) bySize.set(size, o);
  }
  if (bySize.size === 0) return null;
  const sizes = [...bySize.keys()].sort((a, b) => b - a);
  const largest = sizes[0]!;
  const smaller = sizes.slice(1);
  const price = (size: number) => bySize.get(size)!.priceCents ?? 0;
  const N = Math.round(need * SCALE);
  const g = sizes.reduce(gcd, 0);
  const L = largest / g;
  const Ng = Math.ceil(N / g);
  const small = smaller.map((s) => s / g);
  // Smaller packs never add up to a whole multiple of what the largest pack could replace.
  const limit = small.reduce((t, s) => t + (L / gcd(s, L)) * s, 0);

  const fill = (t: number, count: number, cents: number) => {
    const k = Math.max(0, Math.ceil((Ng - t) / L));
    return { k, over: t + k * L - Ng, count: count + k, cents: cents + k * price(largest) };
  };

  if (small.length === 0 || limit > TABLE_MAX) {
    const k = Math.max(1, Math.ceil(Ng / L));
    return { picks: [{ key: bySize.get(largest)!.key, count: k }], total: (k * largest) / SCALE, over: (k * largest - N) / SCALE };
  }

  // best[t]: the fewest smaller packs (then the lowest price) that hold exactly t steps.
  const count = new Int32Array(limit + 1).fill(-1);
  const cents = new Float64Array(limit + 1);
  const last = new Int32Array(limit + 1).fill(-1);
  count[0] = 0;
  for (let t = 0; t <= limit; t++) {
    if (count[t]! < 0) continue;
    for (const [i, s] of small.entries()) {
      const u = t + s;
      if (u > limit) continue;
      const c = count[t]! + 1;
      const p = cents[t]! + price(smaller[i]!);
      if (count[u]! < 0 || c < count[u]! || (c === count[u] && p < cents[u]!)) {
        count[u] = c;
        cents[u] = p;
        last[u] = i;
      }
    }
  }
  let best: { t: number; k: number; over: number; count: number; cents: number } | null = null;
  for (let t = 0; t <= limit; t++) {
    if (count[t]! < 0) continue;
    const f = fill(t, count[t]!, cents[t]!);
    if (f.count === 0) continue;
    if (!best || f.over < best.over || (f.over === best.over && (f.count < best.count || (f.count === best.count && f.cents < best.cents))))
      best = { t, ...f };
  }
  if (!best) return null;
  const counts = new Map<number, number>();
  if (best.k > 0) counts.set(largest, best.k);
  for (let t = best.t; t > 0; t -= small[last[t]!]!) {
    const s = smaller[last[t]!]!;
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const picks = [...counts].sort((a, b) => b[0] - a[0]).map(([size, n]) => ({ key: bySize.get(size)!.key, count: n }));
  const total = [...counts].reduce((t, [size, n]) => t + size * n, 0);
  return { picks, total: total / SCALE, over: (total - N) / SCALE };
}
