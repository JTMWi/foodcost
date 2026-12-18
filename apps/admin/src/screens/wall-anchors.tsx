import { useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { textsOf } from "@foodcost/ui";
import en from "../locales/en/floor.json";
import { clamp, type Point } from "./floor-shared.ts";

const t = textsOf("admin", en);

/**
 * The corner points of a selected wall as buttons on the plan: dragged with a pointer, or moved with the arrow keys (10 at a time, 50
 * with Shift). While one is pulled the wall is drawn with the point where it is now (`live`); the new points are sent when it is let go.
 * The dining room's plan has the same behaviour written in its own screen; this is the version the kitchen plan uses.
 */
export function useAnchors({
  room,
  canWrite,
  reshape,
}: {
  room: RefObject<HTMLDivElement | null>;
  canWrite: boolean;
  reshape: (wallId: string, points: Point[], said: string) => Promise<void>;
}) {
  const [anchor, setAnchor] = useState<number | null>(null);
  const [pull, setPull] = useState<{ id: string; index: number; x: number; y: number } | null>(null);
  const pulled = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);

  /** The points of a wall, with the one being dragged where it is now. */
  const live = (id: string, pts: Point[]): Point[] =>
    pull?.id === id ? pts.map((p, i) => (i === pull.index ? [pull.x, pull.y] : p)) : pts;

  const down = (e: PointerEvent<HTMLButtonElement>, index: number, at: Point) => {
    setAnchor(index);
    if (!canWrite) return;
    pulled.current = { px: e.clientX, py: e.clientY, x: at[0], y: at[1], moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLButtonElement>, id: string, index: number) => {
    const g = pulled.current;
    const box = room.current?.getBoundingClientRect();
    if (!g || !box || box.width === 0 || box.height === 0) return;
    if (!g.moved && Math.hypot(e.clientX - g.px, e.clientY - g.py) < 4) return;
    g.moved = true;
    setPull({
      id,
      index,
      x: clamp(Math.round(g.x + ((e.clientX - g.px) / box.width) * 1000), 0, 1000),
      y: clamp(Math.round(g.y + ((e.clientY - g.py) / box.height) * 1000), 0, 1000),
    });
  };
  const up = (id: string, points: Point[], index: number) => {
    const g = pulled.current;
    pulled.current = null;
    const at = pull;
    setPull(null);
    if (g?.moved && at && at.id === id && at.index === index)
      void reshape(
        id,
        points.map((p, i) => (i === index ? [at.x, at.y] : p)),
        t("floor.reshaped"),
      );
  };
  const keys = (e: KeyboardEvent<HTMLButtonElement>, id: string, points: Point[], index: number) => {
    if (!canWrite) return;
    const step = e.shiftKey ? 50 : 10;
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = by[e.key];
    if (!d) return;
    e.preventDefault();
    const p = points[index]!;
    const x = clamp(p[0] + d[0], 0, 1000);
    const y = clamp(p[1] + d[1], 0, 1000);
    if (x !== p[0] || y !== p[1])
      void reshape(
        id,
        points.map((q, i) => (i === index ? [x, y] : q)),
        t("floor.reshaped"),
      );
  };

  /** One button for each point of the wall; nothing while the person may only read. */
  const handles = (wall: { id: string; points: Point[] } | null) =>
    wall && canWrite
      ? live(wall.id, wall.points).map((p, i) => (
          <button
            key={i}
            type="button"
            className="bo-floor__anchor"
            aria-pressed={anchor === i}
            aria-label={t("floor.wallPoint", { n: i + 1 })}
            style={{ left: `${p[0] / 10}%`, top: `${p[1] / 10}%` }}
            onClick={() => setAnchor(i)}
            onPointerDown={(e) => down(e, i, wall.points[i]!)}
            onPointerMove={(e) => move(e, wall.id, i)}
            onPointerUp={() => up(wall.id, wall.points, i)}
            onPointerCancel={() => {
              pulled.current = null;
              setPull(null);
            }}
            onKeyDown={(e) => keys(e, wall.id, wall.points, i)}
          />
        ))
      : null;

  return { anchor, setAnchor, live, handles };
}
