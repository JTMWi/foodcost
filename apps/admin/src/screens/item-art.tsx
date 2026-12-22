import type { ReactNode } from "react";
import type { ItemKind } from "./floor-shared.ts";

/*
 * What each piece of furniture looks like on the plan: a small line drawing that stretches with the piece's box, in the
 * ink colour of the piece (so it follows a colour the person chose). Lines keep their width when the piece is resized
 * (`.bo-floor__art` in styles.css). Drawn in a box of 100 by 100.
 */
const ART: Record<ItemKind, { art: ReactNode; keep?: boolean }> = {
  bench: {
    art: (
      <>
        <line x1="0" y1="34" x2="100" y2="34" />
        <line x1="0" y1="67" x2="100" y2="67" />
      </>
    ),
  },
  bar: {
    art: (
      <>
        <rect x="3" y="8" width="94" height="38" rx="6" />
        {[14, 32, 50, 68, 86].map((x) => (
          <ellipse key={x} cx={x} cy="76" rx="6" ry="14" />
        ))}
      </>
    ),
  },
  counter: {
    art: (
      <>
        <rect x="6" y="14" width="88" height="72" rx="4" />
        <line x1="6" y1="50" x2="94" y2="50" />
      </>
    ),
  },
  sofa: {
    art: (
      <>
        <rect x="4" y="6" width="92" height="30" rx="8" />
        <rect x="4" y="40" width="44" height="54" rx="6" />
        <rect x="52" y="40" width="44" height="54" rx="6" />
      </>
    ),
  },
  plant: {
    keep: true,
    art: (
      <>
        <circle cx="50" cy="50" r="10" />
        {[0, 60, 120, 180, 240, 300].map((a) => (
          <ellipse key={a} cx="50" cy="26" rx="9" ry="20" transform={`rotate(${a} 50 50)`} />
        ))}
      </>
    ),
  },
  door: {
    art: (
      <>
        <line x1="4" y1="5" x2="4" y2="95" strokeWidth="3" />
        <path d="M 4 5 Q 90 5 96 95" strokeDasharray="6 5" />
      </>
    ),
  },
  window: {
    art: (
      <>
        <line x1="0" y1="35" x2="100" y2="35" />
        <line x1="0" y1="65" x2="100" y2="65" />
        <line x1="50" y1="0" x2="50" y2="100" />
      </>
    ),
  },
  stairs: {
    art: (
      <>
        {[17, 33, 50, 67, 83].map((y) => (
          <line key={y} x1="0" y1={y} x2="100" y2={y} />
        ))}
        <path d="M 50 92 L 50 14 M 38 28 L 50 12 L 62 28" />
      </>
    ),
  },
  cupboard: {
    art: (
      <>
        <line x1="50" y1="0" x2="50" y2="100" />
        <line x1="42" y1="38" x2="42" y2="62" />
        <line x1="58" y1="38" x2="58" y2="62" />
      </>
    ),
  },
  fridge: {
    art: (
      <>
        <line x1="0" y1="32" x2="100" y2="32" />
        <line x1="18" y1="12" x2="18" y2="24" />
        <line x1="18" y1="42" x2="18" y2="66" />
      </>
    ),
  },
  freezer: {
    art: (
      <>
        <line x1="50" y1="14" x2="50" y2="86" />
        <line x1="19" y1="32" x2="81" y2="68" />
        <line x1="19" y1="68" x2="81" y2="32" />
      </>
    ),
  },
  shelving: {
    art: (
      <>
        <line x1="0" y1="25" x2="100" y2="25" />
        <line x1="0" y1="50" x2="100" y2="50" />
        <line x1="0" y1="75" x2="100" y2="75" />
      </>
    ),
  },
  sink: {
    art: (
      <>
        <rect x="12" y="18" width="76" height="64" rx="12" />
        <circle cx="50" cy="50" r="5" />
      </>
    ),
  },
  oven: {
    art: (
      <>
        <rect x="14" y="30" width="72" height="56" rx="4" />
        <line x1="25" y1="16" x2="75" y2="16" />
      </>
    ),
  },
  hob: {
    art: (
      <>
        <circle cx="28" cy="30" r="14" />
        <circle cx="72" cy="30" r="14" />
        <circle cx="28" cy="72" r="14" />
        <circle cx="72" cy="72" r="14" />
      </>
    ),
  },
  worktop: {
    art: (
      <>
        <rect x="4" y="16" width="92" height="68" rx="3" />
      </>
    ),
  },
  dishwasher: {
    art: (
      <>
        <line x1="0" y1="26" x2="100" y2="26" />
        <circle cx="50" cy="63" r="20" />
      </>
    ),
  },
};

/** The drawing of a piece of furniture, to put inside its button. */
export function ItemArt({ kind }: { kind: ItemKind }) {
  const one = ART[kind];
  return (
    <svg className="bo-floor__art" viewBox="0 0 100 100" preserveAspectRatio={one.keep ? "xMidYMid meet" : "none"} aria-hidden="true">
      {one.art}
    </svg>
  );
}
