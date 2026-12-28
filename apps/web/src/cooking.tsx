import { useEffect, useState, type ReactNode } from "react";

const DAY_MS = 24 * 60 * 60 * 1000;
const keyOf = (recipeId: string) => `fc.ticks.${recipeId}`;

/** What was ticked on a recipe, kept on this phone only. A tick that is more than a day old is forgotten. */
function read(recipeId: string, now: number): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(keyOf(recipeId)) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    const kept: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === "number" && now - v < DAY_MS) kept[k] = v;
    return kept;
  } catch {
    return {};
  }
}

/** Ticks for the lines and steps of one recipe: `has(id)`, `flip(id)`, `clear()`. Ids are the line or step ids. */
export function useTicks(recipeId: string) {
  const [ticks, setTicks] = useState<Record<string, number>>(() => read(recipeId, Date.now()));
  useEffect(() => setTicks(read(recipeId, Date.now())), [recipeId]);
  const save = (next: Record<string, number>) => {
    setTicks(next);
    try {
      if (Object.keys(next).length) localStorage.setItem(keyOf(recipeId), JSON.stringify(next));
      else localStorage.removeItem(keyOf(recipeId));
    } catch {
      // Storage may be full or refused: the ticks then last until the page is closed.
    }
  };
  return {
    has: (id: string) => id in ticks,
    count: Object.keys(ticks).length,
    flip: (id: string) => {
      const next = { ...ticks };
      if (id in next) delete next[id];
      else next[id] = Date.now();
      save(next);
    },
    clear: () => save({}),
  };
}

/** A line or step with its tick box. */
export function Tick({ ticks, id, children }: { ticks: ReturnType<typeof useTicks>; id: string; children: ReactNode }) {
  return (
    <label className={ticks.has(id) ? "fc-tick fc-tick--done" : "fc-tick"}>
      <input type="checkbox" checked={ticks.has(id)} onChange={() => ticks.flip(id)} />
      <span>{children}</span>
    </label>
  );
}
