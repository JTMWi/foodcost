/*
 * Times in a recipe from another place (ADR 0022, stage 4). Everything here is a guess for a person to check: the
 * import screen shows each one next to the step and saves only what the person leaves or corrects.
 */

const UNIT: Record<string, number> = { m: 1, min: 1, mins: 1, minute: 1, minutes: 1, h: 60, hr: 60, hrs: 60, hour: 60, hours: 60 };

/** schema.org durations ("PT1H30M", "P1DT2H") and plain words ("1 hour 30 minutes", "90 min") as minutes; null when not one. */
export function durationMinutes(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text) return null;
  const iso = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(text);
  if (iso && (iso[1] || iso[2] || iso[3] || iso[4])) {
    const n = Number(iso[1] ?? 0) * 1440 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0) + Number(iso[4] ?? 0) / 60;
    return n > 0 ? Math.round(n) : null;
  }
  let total = 0;
  let any = false;
  for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/gi)) {
    total += Number(m[1]!.replace(",", ".")) * UNIT[m[2]!.toLowerCase()]!;
    any = true;
  }
  return any && total > 0 ? Math.round(total) : null;
}

export interface RecipeTimes {
  prepMin: number | null;
  cookMin: number | null;
  totalMin: number | null;
  /** What the total leaves over after preparing and cooking: time spent waiting, when all three are stated. */
  waitingMin: number | null;
}

/** The times a recipe states. `waitingMin` only when preparing, cooking and the total are all given and the total is longer. */
export function recipeTimes(source: {
  prepTime?: unknown;
  cookTime?: unknown;
  performTime?: unknown;
  totalTime?: unknown;
}): RecipeTimes | null {
  const prepMin = durationMinutes(source.prepTime);
  const cookMin = durationMinutes(source.cookTime) ?? durationMinutes(source.performTime);
  const totalMin = durationMinutes(source.totalTime);
  if (prepMin == null && cookMin == null && totalMin == null) return null;
  const left = prepMin != null && cookMin != null && totalMin != null ? totalMin - prepMin - cookMin : 0;
  return { prepMin, cookMin, totalMin, waitingMin: left > 0 ? left : null };
}

export interface StepWait {
  /** Minutes the dish waits after this step, as the text seems to say. */
  restMin: number;
  /** The words it was read from, shown so the person can see why. */
  phrase: string;
}

const AMOUNT = String.raw`(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:[.,]\d+)?)?\s*(hours?|hrs?|h|minutes?|mins?)\b`;
// A word that means nothing has to be done for a while, then up to 50 characters, then how long. The shorter end of a range counts.
const WAIT = new RegExp(
  String.raw`\b(?:rest(?:ing|s)?|stand(?:ing)?|sit|rise|rising|prov(?:e|ing)|proof(?:ing)?|chill(?:ing)?|cool(?:ing)?|marinat\w+|refrigerat\w+|freez\w+|set|leave|let|ferment\w*|infus\w+|soak\w*)\b[^.;!?\d]{0,50}?(?:for|about|around|at least|approximately|roughly|\s)\s*${AMOUNT}`,
  "gi",
);
const BAKE = new RegExp(
  String.raw`\b(?:bake|baking|roast|roasting)\b[^.;!?\d]{0,40}?(?:for|about|around|approximately|roughly|\s)\s*${AMOUNT}`,
  "gi",
);
const OVERNIGHT = /\bovernight\b/gi;
/** "Overnight" is not a length of time; 12 hours is a guess that the person is shown and can change. */
export const OVERNIGHT_MIN = 720;

/** The waiting a step seems to ask for: resting, chilling, rising and baking, and "overnight". Null when it asks for none. */
export function waitInStep(text: string): StepWait | null {
  const hits: { at: number; end: number; min: number; phrase: string }[] = [];
  for (const re of [WAIT, BAKE]) {
    for (const m of text.matchAll(re)) {
      const n = Number(m[1]!.replace(",", "."));
      const min = Math.round(n * UNIT[m[2]!.toLowerCase()]!);
      if (min > 0 && min <= 2880) hits.push({ at: m.index, end: m.index + m[0].length, min, phrase: m[0].trim() });
    }
  }
  for (const m of text.matchAll(OVERNIGHT)) {
    if (!hits.some((h) => m.index >= h.at && m.index < h.end))
      hits.push({ at: m.index, end: m.index + m[0].length, min: OVERNIGHT_MIN, phrase: m[0] });
  }
  hits.sort((a, b) => a.at - b.at);
  // The same words can match both patterns; a hit inside an earlier one is the same wait.
  const kept: typeof hits = [];
  for (const h of hits) if (!kept.some((k) => h.at < k.end)) kept.push(h);
  if (!kept.length) return null;
  const restMin = Math.min(
    2880,
    kept.reduce((n, h) => n + h.min, 0),
  );
  return { restMin, phrase: kept.map((h) => h.phrase).join("; ") };
}
