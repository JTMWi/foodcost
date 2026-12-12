import { isUnit } from "@foodcost/costing";
import { parseLine } from "./lines.ts";
import { unitFromMealie } from "./lines.ts";
import { match, newName, type MatchResult, type Named } from "./match.ts";
import type { Source } from "./sources.ts";
import { clean, r4 } from "./text.ts";
import { waitInStep, type RecipeTimes, type StepWait } from "./times.ts";

/** A recipe ready for a person to check before it is saved. Nothing is stored yet. */
export interface Draft {
  source: { type: "url" | "mealie"; ref: string; url: string };
  name: string;
  servings: number | null;
  lines: DraftLine[];
  steps: string[];
  /** One entry per step: the waiting its text seems to ask for, or null. A guess; the person checks it. */
  stepWaits: (StepWait | null)[];
  /** The times the source states for the whole recipe, or null. */
  times: RecipeTimes | null;
  nutrition: Source["nutrition"];
  description: string;
  /** The name of a recipe already imported from the same place. */
  alreadyImported: string | null;
  /** Pictures found (stored, so the preview can show them); `image` is the one to use, null until picked when there are several. */
  images?: { id: string; from: string }[];
  image?: string | null;
}

export interface DraftLine {
  text: string;
  /** 0 when the source gives no amount. */
  qty: number;
  unit: string;
  /** The price-list entry it matched, or null: then `newName` becomes a new ingredient. */
  use: Named | null;
  newName: string;
  /** The wording in the source, remembered when a person picks a different match. */
  from: string;
  match: MatchResult["type"];
  candidates: MatchResult["candidates"];
  note: string;
  approx: boolean;
}

/** `learned`: source wording (lower case) -> price-list id, from earlier imports. */
export function toDraft(
  src: Source,
  ref: { type: "url" | "mealie"; ref: string; url: string },
  names: Named[],
  learned: Record<string, string>,
  alreadyImported: string | null,
): Draft {
  const lines = src.ingredients
    .map((raw): DraftLine => {
      let p;
      if (typeof raw === "object") {
        const us = raw.parsed.units.length ? raw.parsed.units : [raw.parsed.unit];
        let un: ReturnType<typeof unitFromMealie> = null;
        for (const x of us) {
          un = unitFromMealie(x, raw.parsed.q);
          if (un) break;
        }
        p =
          raw.parsed.q > 0 && un
            ? { text: raw.text, q: r4(un.q), u: un.u, name: raw.parsed.name, note: raw.parsed.note, approx: un.approx }
            : parseLine(raw.text);
        if (raw.parsed.name && (!p.name || un === null)) p = { ...p, name: raw.parsed.name || p.name };
      } else p = parseLine(raw);
      let m: MatchResult = p.name ? match(p.name, names) : { type: "none", pick: null, score: 0, candidates: [] };
      const taught = p.name ? learned[p.name.trim().toLowerCase()] : undefined;
      const known = taught ? names.find((x) => x.id === taught) : undefined;
      if (known) m = { type: "learned", pick: known, score: 1, candidates: m.candidates };
      return {
        text: p.text,
        qty: p.q || 0,
        unit: isUnit(p.u) ? p.u : "g",
        use: m.pick,
        newName: m.pick ? "" : newName(p.name),
        from: clean(p.name, 120),
        match: m.type,
        candidates: m.candidates,
        note: p.note || "",
        approx: !!p.approx || !!("range" in p && p.range),
      };
    })
    .filter((l) => l.text);
  return {
    source: ref,
    name: src.name,
    servings: src.servings,
    lines,
    steps: src.steps,
    stepWaits: src.steps.map(waitInStep),
    times: src.times ?? null,
    nutrition: src.nutrition,
    description: src.description,
    alreadyImported,
  };
}
