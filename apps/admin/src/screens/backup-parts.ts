/** The parts a backup can be made of, as the server names them, each with the parts it can't do without. */
export type Part = "inventory" | "stock" | "recipes" | "menu" | "production" | "shifts" | "tasks" | "books" | "loyalty" | "rental";
export interface PartInfo {
  id: Part;
  needs: Part[];
}

/**
 * The ticked parts after one tickbox changes: ticking a part ticks what it needs, and unticking a part unticks every
 * part that needs it. Kept in the server's order.
 */
export function togglePart(all: PartInfo[], ticked: Part[], part: Part, on: boolean): Part[] {
  const next = new Set(ticked);
  if (on) {
    next.add(part);
    for (const need of all.find((p) => p.id === part)?.needs ?? []) next.add(need);
  } else {
    next.delete(part);
    for (const p of all) if (p.needs.includes(part)) next.delete(p.id);
  }
  return all.map((p) => p.id).filter((id) => next.has(id));
}
