import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { Actions, Body, Button, Line, Notice, RecordGate, ScreenHeader, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api, may } from "../api.ts";
import en from "../locales/en/floor.json";

const t = textsOf("admin", en);

import {
  asPoints,
  chairSize,
  chairsOf,
  clamp,
  nextChair,
  snapChair,
  chairsAreAuto,
  cornersOf,
  itemName,
  said,
  withExtra,
  type Change,
  type FloorTable,
  type Item,
  type ItemKind,
  barChairs,
  metres,
  type Plan,
  type Point,
  type Shape,
  type Wall,
  type Zone,
} from "./floor-shared.ts";
import { Furniture, Walls, ZoneEditor } from "./floor-parts.tsx";
import { PhotoDraft } from "./PhotoDraft.tsx";
import { settleOnWall, snapPoint } from "./snap.ts";
import { ItemArt } from "./item-art.tsx";
import { ColourField, SizeSlider, inkOn } from "./floor-settings.tsx";

interface Site {
  id: string;
  name: string;
}

/** Anything on the plan that has a box and can be moved. */
interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** What is being reshaped: a table's corners or a wall's points. */
interface Shaping {
  kind: "tables" | "walls" | "zones";
  id: string;
}

/**
 * The floor plan of a site (ADR 0037): zones and tables with their seats, and where each table stands. A table is moved by dragging it,
 * or by selecting it and using the arrow keys; the form under the plan changes the rest. Whoever may change the floor writes; others read.
 */
type Side = "top" | "right" | "bottom" | "left";
/** What the side palette offers on the dining plan, besides a table and a wall. */
const PALETTE: ItemKind[] = ["bench", "counter", "sofa", "plant", "door", "window", "stairs", "cupboard"];
/** A new room: a box almost as large as the plan, so the first tables fall inside it. */
const ROOM_BOX: Point[] = [
  [10, 10],
  [990, 10],
  [990, 990],
  [10, 990],
  [10, 10],
];
const SIDES: Side[] = ["top", "right", "bottom", "left"];
/** The room's least width or height when a side of a box-shaped wall is pushed, in thousandths of the room. */
const BOX_MIN = 100;
/** The four sides of a wall drawn as a box (five points, closed, straight), or null for any other shape. */
function boxOf(pts: Point[]): { x0: number; y0: number; x1: number; y1: number } | null {
  if (pts.length !== 5) return null;
  const [a, b, c, d, e] = pts as [Point, Point, Point, Point, Point];
  if (a[0] !== e[0] || a[1] !== e[1] || a[1] !== b[1] || b[0] !== c[0] || c[1] !== d[1] || d[0] !== a[0]) return null;
  return { x0: a[0], y0: a[1], x1: c[0], y1: c[1] };
}
const boxPoints = (b: { x0: number; y0: number; x1: number; y1: number }): Point[] => [
  [b.x0, b.y0],
  [b.x1, b.y0],
  [b.x1, b.y1],
  [b.x0, b.y1],
  [b.x0, b.y0],
];
/** The box with one side moved to `v`, kept at least BOX_MIN across. */
function pushSide(b: { x0: number; y0: number; x1: number; y1: number }, side: Side, v: number) {
  const n = { ...b };
  if (side === "top") n.y0 = clamp(v, 0, b.y1 - BOX_MIN);
  if (side === "bottom") n.y1 = clamp(v, b.y0 + BOX_MIN, 1000);
  if (side === "left") n.x0 = clamp(v, 0, b.x1 - BOX_MIN);
  if (side === "right") n.x1 = clamp(v, b.x0 + BOX_MIN, 1000);
  return n;
}

/**
 * Where a point can be added on an outline: the middle of each side. A box room already has a handle for pushing each side at its
 * middle, so there the spot is nearer the start of the side. A shape that is not closed by repeating its first point (a table, a
 * zone) also has the side from its last point back to its first.
 */
function addSpots(points: Point[], closes: boolean): { at: number; x: number; y: number }[] {
  const out: { at: number; x: number; y: number }[] = [];
  const n = points.length;
  const box =
    n === 5 && boxOf(points) !== null && points.every((p, i) => i === 0 || p[0] === points[i - 1]![0] || p[1] === points[i - 1]![1]);
  const k = box ? 0.2 : 0.5;
  const last = closes ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    out.push({ at: i, x: Math.round(a[0] + (b[0] - a[0]) * k), y: Math.round(a[1] + (b[1] - a[1]) * k) });
  }
  return out;
}

/** The smallest a table is dragged to, in thousandths of the room. */
const RESIZE_MIN = 40;

export function FloorPlanScreen({ role }: { role: string }) {
  const sites = useRecord<Site[]>(() => api<Site[]>("/kitchen/sites"), "floor-sites");
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <>
      <ScreenHeader kicker={t("floor.backOffice")} title={t("floor.title")} />
      <Body>
        <p className="fc-line__sub">{t("floor.intro")}</p>
        <RecordGate record={sites}>
          {(loaded) => {
            const list = loaded!;
            const site = list.find((s) => s.id === chosen) ?? list[0];
            return (
              <>
                {list.length > 1 ? (
                  <SelectField
                    label={t("floor.site")}
                    value={site?.id ?? ""}
                    onChange={setChosen}
                    options={list.map((s) => ({ value: s.id, label: s.name }))}
                  />
                ) : null}
                {site ? <SiteFloor key={site.id} site={site} canWrite={may(role, "floor", "write")} /> : null}
              </>
            );
          }}
        </RecordGate>
      </Body>
    </>
  );
}

/** Draws the room once when a site has nothing yet, so the page opens on a room with its corners to pull. */
function AutoRoom({ siteId, change, pick }: { siteId: string; change: Change; pick: (id: string) => void }) {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void change(async () => {
      const made = await api<{ id?: string }>("/kitchen/floor/walls", {
        method: "POST",
        body: { siteId, room: "dining", points: ROOM_BOX },
      });
      if (made.id) pick(made.id);
      return null;
    });
  }, [siteId, change, pick]);
  return null;
}

function SiteFloor({ site, canWrite }: { site: Site; canWrite: boolean }) {
  const [reload, setReload] = useState(0);
  const planPath = `/kitchen/floor?siteId=${encodeURIComponent(site.id)}`;
  const first = useRecord<Plan>(() => api<Plan>(planPath), `floor-${site.id}`);
  /** The plan as last read after a change. It replaces the one on screen without a loading step, so the plan never blinks. */
  const [latest, setLatest] = useState<Plan | null>(null);
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    api<Plan>(planPath).then(
      (plan) => current && setLatest(plan),
      (e: unknown) => current && setFailed(said(e)),
    );
    return () => {
      current = false;
    };
  }, [reload, planPath]);
  const record = first.status === "ready" && latest ? { status: "ready" as const, value: latest } : first;
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [wallId, setWallId] = useState<string | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  /** A corner or wall point being dragged: whose it is, which one and where it is now. */
  const [pull, setPull] = useState<{ id: string; index: number; x: number; y: number } | null>(null);
  const pulled = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
  const room = useRef<HTMLDivElement>(null);
  /** A table being resized by its corner handle: whose it is and its size now. */
  const [size, setSize] = useState<{ id: string; w: number; h: number } | null>(null);
  /** A side of a box-shaped wall being pushed: the wall, the side and where it is now. */
  const [edge, setEdge] = useState<{ id: string; side: Side; v: number } | null>(null);
  const edging = useRef<{ px: number; py: number; v: number; moved: boolean } | null>(null);
  /** A chair being dragged: its table, which chair and where it is now (fractions of the table's box). */
  const [chairPull, setChairPull] = useState<{ id: string; index: number; fx: number; fy: number } | null>(null);
  const chairGrab = useRef<{ px: number; py: number; fx: number; fy: number; moved: boolean } | null>(null);
  const sizing = useRef<{ px: number; py: number; w: number; h: number; moved: boolean } | null>(null);
  /** The walls as last read, for a door or window to settle on. */
  const wallsNow = useRef<Wall[]>([]);
  /** Where a drag began: the pointer and the table's place then, so a click that moves nothing only selects. */
  const grab = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);

  /** The thing moved with the arrow keys: the plan is read again after each move, so focus is put back on it (or the next press is lost). */
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (!refocus.current) return;
    const again = document.querySelector<HTMLElement>(`[data-floor-id="${refocus.current}"]`);
    if (again && document.activeElement !== again) again.focus();
  });

  /** One change: sends it, says what happened and reads the plan again. */
  async function change(send: () => Promise<string | null>) {
    setFailed(null);
    setMessage(null);
    try {
      const said = await send();
      if (said) setMessage(said);
      setReload((n) => n + 1);
    } catch (e) {
      setFailed(said(e));
    }
  }
  const move = (table: Box, x: number, y: number) =>
    change(async () => {
      await api(`/kitchen/floor/tables/${table.id}`, { method: "PATCH", body: { x, y } });
      return t("floor.moved", { name: (table as FloorTable).name });
    });
  const moveItem = (item: Box, x: number, y: number) =>
    change(async () => {
      const kind = (item as Item).kind;
      // A door or window put down near a wall settles on it and lies along it.
      const body = kind === "door" || kind === "window" ? settleOnWall(item as Item, x, y, wallsNow.current) : { x, y };
      await api(`/kitchen/floor/items/${item.id}`, { method: "PATCH", body });
      return t("floor.itemMoved", { name: itemName(kind) });
    });

  /** Selects one thing on the plan (a table, a wall, a piece of furniture or a zone) and nothing else. */
  const pick = (sel: { table?: string; wall?: string; item?: string; zone?: string }) => {
    setSelected(sel.table ?? null);
    setWallId(sel.wall ?? null);
    setItemId(sel.item ?? null);
    setZoneId(sel.zone ?? null);
    setAnchor(null);
  };
  /** Sends new points for a table or a wall. */
  const reshape = (what: Shaping, points: Point[] | null, said: string) =>
    change(async () => {
      await api(`/kitchen/floor/${what.kind}/${what.id}`, { method: "PATCH", body: what.kind === "zones" ? { area: points } : { points } });
      return said;
    });
  /** A click on the wall that shows its points puts a new point there, to drag; a click on another wall picks it. */
  function wallClick(w: Wall, e: MouseEvent<SVGPolylineElement>) {
    const box = room.current?.getBoundingClientRect();
    const showing = wallId === w.id || (!wallId && !selected && !itemId && !zoneId && wallsNow.current[0]?.id === w.id);
    if (!canWrite || !showing || !box || box.width === 0 || w.points.length >= 24) return pick({ wall: w.id });
    const x = clamp(Math.round(((e.clientX - box.left) / box.width) * 1000), 0, 1000);
    const y = clamp(Math.round(((e.clientY - box.top) / box.height) * 1000), 0, 1000);
    let best = 0;
    let near = Infinity;
    for (let i = 0; i < w.points.length - 1; i++) {
      const [ax, ay] = w.points[i]!;
      const [bx, by] = w.points[i + 1]!;
      const len = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      const k = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len, 0, 1);
      const d = Math.hypot(x - (ax + k * (bx - ax)), y - (ay + k * (by - ay)));
      if (d < near) {
        near = d;
        best = i;
      }
    }
    const next: Point[] = [...w.points.slice(0, best + 1), [x, y], ...w.points.slice(best + 1)];
    pick({ wall: w.id });
    void reshape({ kind: "walls", id: w.id }, next, t("floor.pointAdded"));
  }
  function anchorDown(e: PointerEvent<HTMLButtonElement>, id: string, index: number, at: Point) {
    setAnchor(index);
    if (!canWrite) return;
    pulled.current = { px: e.clientX, py: e.clientY, x: at[0], y: at[1], moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function anchorMove(e: PointerEvent<HTMLButtonElement>, id: string, index: number) {
    const g = pulled.current;
    const box = room.current?.getBoundingClientRect();
    if (!g || !box || box.width === 0 || box.height === 0) return;
    if (!g.moved && Math.hypot(e.clientX - g.px, e.clientY - g.py) < 4) return;
    g.moved = true;
    const free: Point = [
      clamp(Math.round(g.x + ((e.clientX - g.px) / box.width) * 1000), 0, 1000),
      clamp(Math.round(g.y + ((e.clientY - g.py) / box.height) * 1000), 0, 1000),
    ];
    // The point settles on the line of another point of a wall (the room's edge, or the end of another wall) when it comes close.
    const others = wallsNow.current.flatMap((w) => w.points.filter((_, i) => !(w.id === id && i === index)));
    const [x, y] = snapPoint(free, others, [g.x, g.y]);
    setPull({ id, index, x, y });
  }
  function anchorUp(what: Shaping, points: Point[], index: number, said: string) {
    const g = pulled.current;
    pulled.current = null;
    const at = pull;
    setPull(null);
    if (g?.moved && at && at.id === what.id && at.index === index)
      void reshape(
        what,
        points.map((p, i) => (i === index ? [at.x, at.y] : p)),
        said,
      );
  }
  function anchorKeys(e: KeyboardEvent<HTMLButtonElement>, what: Shaping, points: Point[], index: number, said: string) {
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
        what,
        points.map((q, i) => (i === index ? [x, y] : q)),
        said,
      );
  }

  const sideValue = (b: { x0: number; y0: number; x1: number; y1: number }, side: Side) =>
    side === "top" ? b.y0 : side === "bottom" ? b.y1 : side === "left" ? b.x0 : b.x1;
  function edgeDown(e: PointerEvent<HTMLButtonElement>, b: { x0: number; y0: number; x1: number; y1: number }, side: Side) {
    if (!canWrite) return;
    edging.current = { px: e.clientX, py: e.clientY, v: sideValue(b, side), moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function edgeMove(e: PointerEvent<HTMLButtonElement>, id: string, side: Side) {
    const g = edging.current;
    const box = room.current?.getBoundingClientRect();
    if (!g || !box || box.width === 0 || box.height === 0) return;
    if (!g.moved && Math.hypot(e.clientX - g.px, e.clientY - g.py) < 4) return;
    g.moved = true;
    const horizontal = side === "top" || side === "bottom";
    const by = horizontal ? ((e.clientY - g.py) / box.height) * 1000 : ((e.clientX - g.px) / box.width) * 1000;
    setEdge({ id, side, v: Math.round(g.v + by) });
  }
  function edgeUp(wallId: string, b: { x0: number; y0: number; x1: number; y1: number }) {
    const g = edging.current;
    edging.current = null;
    const at = edge;
    setEdge(null);
    if (g?.moved && at && at.id === wallId)
      void reshape({ kind: "walls", id: wallId }, boxPoints(pushSide(b, at.side, at.v)), t("floor.roomResized"));
  }
  function edgeKeys(
    e: KeyboardEvent<HTMLButtonElement>,
    wallId: string,
    b: { x0: number; y0: number; x1: number; y1: number },
    side: Side,
  ) {
    if (!canWrite) return;
    const step = e.shiftKey ? 50 : 10;
    const d = { ArrowLeft: -step, ArrowUp: -step, ArrowRight: step, ArrowDown: step }[e.key as "ArrowLeft"];
    if (d === undefined) return;
    e.preventDefault();
    const moved = pushSide(b, side, sideValue(b, side) + d);
    if (sideValue(moved, side) !== sideValue(b, side)) {
      refocus.current = `edge-${wallId}-${side}`;
      void reshape({ kind: "walls", id: wallId }, boxPoints(moved), t("floor.roomResized"));
    }
  }
  const saveChairs = (table: FloorTable, chairs: [number, number][]) =>
    change(async () => {
      await api(`/kitchen/floor/tables/${table.id}`, { method: "PATCH", body: { chairs } });
      return t("floor.chairMoved", { name: table.name });
    });
  function chairDown(e: PointerEvent<HTMLButtonElement>, at: [number, number]) {
    if (!canWrite) return;
    chairGrab.current = { px: e.clientX, py: e.clientY, fx: at[0], fy: at[1], moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function chairMove(e: PointerEvent<HTMLButtonElement>, table: FloorTable, index: number) {
    const g = chairGrab.current;
    const box = room.current?.getBoundingClientRect();
    if (!g || !box || box.width === 0 || box.height === 0 || table.w === 0 || table.h === 0) return;
    if (!g.moved && Math.hypot(e.clientX - g.px, e.clientY - g.py) < 4) return;
    g.moved = true;
    // The pointer moves a fraction of the room; the chair keeps its place as a fraction of the table.
    setChairPull({
      id: table.id,
      index,
      fx: clamp(g.fx + (((e.clientX - g.px) / box.width) * 1000) / table.w, -1, 2),
      fy: clamp(g.fy + (((e.clientY - g.py) / box.height) * 1000) / table.h, -1, 2),
    });
  }
  function chairUp(table: FloorTable, index: number) {
    const g = chairGrab.current;
    chairGrab.current = null;
    const at = chairPull;
    setChairPull(null);
    if (g?.moved && at && at.id === table.id && at.index === index)
      void saveChairs(
        table,
        chairsOf(table).map((c, i): [number, number] => (i === index ? snapChair(table, [at.fx, at.fy]) : c)),
      );
  }
  function chairKeys(e: KeyboardEvent<HTMLButtonElement>, table: FloorTable, index: number) {
    if (!canWrite) return;
    const step = e.shiftKey ? 0.25 : 0.12;
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = by[e.key];
    if (!d) return;
    e.preventDefault();
    refocus.current = `chair-${table.id}-${index}`;
    void saveChairs(
      table,
      chairsOf(table).map((c, i): [number, number] =>
        i === index ? snapChair(table, [clamp(c[0] + d[0], -1, 2), clamp(c[1] + d[1], -1, 2)]) : c,
      ),
    );
  }
  const resize = (table: Box, w: number, h: number) =>
    change(async () => {
      await api(`/kitchen/floor/tables/${table.id}`, { method: "PATCH", body: { w, h } });
      return t("floor.resized", { name: (table as FloorTable).name });
    });
  const fit = (table: Box, w: number, h: number) => ({
    w: clamp(Math.round(w), RESIZE_MIN, 1000 - table.x),
    h: clamp(Math.round(h), RESIZE_MIN, 1000 - table.y),
  });
  function sizeDown(e: PointerEvent<HTMLButtonElement>, table: Box) {
    if (!canWrite) return;
    sizing.current = { px: e.clientX, py: e.clientY, w: table.w, h: table.h, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function sizeMove(e: PointerEvent<HTMLButtonElement>, table: Box) {
    const g = sizing.current;
    const box = room.current?.getBoundingClientRect();
    if (!g || !box || box.width === 0 || box.height === 0) return;
    if (!g.moved && Math.hypot(e.clientX - g.px, e.clientY - g.py) < 4) return;
    g.moved = true;
    setSize({ id: table.id, ...fit(table, g.w + ((e.clientX - g.px) / box.width) * 1000, g.h + ((e.clientY - g.py) / box.height) * 1000) });
  }
  function sizeUp(table: Box) {
    const g = sizing.current;
    sizing.current = null;
    const at = size;
    setSize(null);
    if (g?.moved && at && at.id === table.id && (at.w !== table.w || at.h !== table.h)) void resize(table, at.w, at.h);
  }
  function sizeKeys(e: KeyboardEvent<HTMLButtonElement>, table: Box) {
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
    const next = fit(table, table.w + d[0], table.h + d[1]);
    if (next.w !== table.w || next.h !== table.h) {
      refocus.current = `size-${table.id}`;
      void resize(table, next.w, next.h);
    }
  }

  function down(e: PointerEvent<HTMLButtonElement>, table: Box, select: () => void) {
    select();
    if (!canWrite) return;
    grab.current = { px: e.clientX, py: e.clientY, x: table.x, y: table.y, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function dragging(e: PointerEvent<HTMLButtonElement>, table: Box) {
    const g = grab.current;
    const box = room.current?.getBoundingClientRect();
    if (!g || !box || box.width === 0 || box.height === 0) return;
    if (!g.moved && Math.hypot(e.clientX - g.px, e.clientY - g.py) < 4) return;
    g.moved = true;
    setDrag({
      id: table.id,
      x: clamp(Math.round(g.x + ((e.clientX - g.px) / box.width) * 1000), 0, 1000 - table.w),
      y: clamp(Math.round(g.y + ((e.clientY - g.py) / box.height) * 1000), 0, 1000 - table.h),
    });
  }
  function up(table: Box, mover: (b: Box, x: number, y: number) => Promise<void>) {
    const g = grab.current;
    grab.current = null;
    const at = drag;
    setDrag(null);
    if (g?.moved && at && at.id === table.id && (at.x !== table.x || at.y !== table.y)) void mover(table, at.x, at.y);
  }
  function keys(e: KeyboardEvent<HTMLButtonElement>, table: Box, mover: (b: Box, x: number, y: number) => Promise<void>) {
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
    const x = clamp(table.x + d[0], 0, 1000 - table.w);
    const y = clamp(table.y + d[1], 0, 1000 - table.h);
    if (x !== table.x || y !== table.y) {
      refocus.current = table.id;
      void mover(table, x, y);
    }
  }

  return (
    <RecordGate record={record}>
      {(loaded) => {
        const plan = loaded!;
        const widthM = plan.widthM ?? 12;
        /** The length the scale bar stands for: the longest round number that takes up at most a third of the plan. */
        const scaleM = [50, 20, 10, 5, 2, 1, 0.5].find((m) => m <= widthM / 3) ?? 0.5;
        wallsNow.current = plan.walls;
        const zoneName = (id: string | null) => plan.zones.find((z) => z.id === id)?.name ?? "";
        const table = plan.tables.find((x) => x.id === selected) ?? null;
        /** The room itself: the first closed wall. With nothing else picked, its corners show, so the room can be pulled into shape at once. */
        const roomWall =
          plan.walls.find(
            (w) =>
              w.points.length > 3 &&
              w.points[0]![0] === w.points[w.points.length - 1]![0] &&
              w.points[0]![1] === w.points[w.points.length - 1]![1],
          ) ?? null;
        const nothingPicked = !selected && !itemId && !zoneId && !wallId;
        const wall = plan.walls.find((x) => x.id === wallId) ?? (nothingPicked ? roomWall : null);
        const item = plan.items.find((x) => x.id === itemId) ?? null;
        const zone = plan.zones.find((x) => x.id === zoneId) ?? null;
        /** The points of what is being reshaped, with the one being dragged where it is now. */
        const live = (id: string, pts: Point[]): Point[] => {
          const b = edge?.id === id ? boxOf(pts) : null;
          if (b && edge) return boxPoints(pushSide(b, edge.side, edge.v));
          return pull?.id === id ? pts.map((p, i) => (i === pull.index ? [pull.x, pull.y] : p)) : pts;
        };
        const shaping: { what: Shaping; points: Point[]; label: (n: number) => string } | null =
          table?.points && canWrite
            ? { what: { kind: "tables", id: table.id }, points: table.points, label: (n) => t("floor.corner", { n, name: table.name }) }
            : wall && canWrite
              ? { what: { kind: "walls", id: wall.id }, points: wall.points, label: (n) => t("floor.wallPoint", { n }) }
              : zone?.area && canWrite
                ? { what: { kind: "zones", id: zone.id }, points: zone.area, label: (n) => t("floor.zoneCorner", { n, name: zone.name }) }
                : null;
        return (
          <>
            {message ? <Notice tone="info">{message}</Notice> : null}
            {failed ? (
              <Notice tone="error" toast>
                {failed}
              </Notice>
            ) : null}
            {canWrite ? null : <p className="fc-line__sub">{t("floor.readOnly")}</p>}
            {plan.tables.length === 0 ? <p>{t("floor.empty")}</p> : null}
            {canWrite && plan.walls.length === 0 && plan.tables.length === 0 && plan.items.length === 0 ? (
              <AutoRoom siteId={site.id} change={change} pick={(id) => pick({ wall: id })} />
            ) : null}
            <div className="bo-floor-stage">
              {canWrite ? (
                <aside className="bo-palette" aria-label={t("floor.palette")}>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      // One tap: the next free number, the seats of the table in hand (or the last one, or 4), in the same zone.
                      const names = new Set(plan.tables.map((x) => x.name.toLowerCase()));
                      let n = plan.tables.length + 1;
                      while (names.has(String(n))) n++;
                      const like = table ?? plan.tables[plan.tables.length - 1];
                      void change(async () => {
                        const made = await api<{ id: string }>("/kitchen/floor/tables", {
                          method: "POST",
                          body: {
                            siteId: site.id,
                            name: String(n),
                            seats: like?.seats ?? 4,
                            ...(like?.zoneId ? { zoneId: like.zoneId } : {}),
                          },
                        });
                        pick({ table: made.id });
                        return t("floor.quickAdded", { name: String(n) });
                      });
                    }}
                  >
                    {t("floor.addTable")}
                  </Button>
                  {plan.walls.length === 0 ? (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        void change(async () => {
                          const made = await api<{ id: string }>("/kitchen/floor/walls", {
                            method: "POST",
                            body: {
                              siteId: site.id,
                              room: "dining",
                              points: [...ROOM_BOX],
                            },
                          });
                          pick({ wall: made.id });
                          return t("floor.roomDrawn");
                        })
                      }
                    >
                      {t("floor.drawRoom")}
                    </Button>
                  ) : null}
                  <button
                    type="button"
                    className="fc-chip bo-palette__item"
                    onClick={() => {
                      // A bar is a long table with its stools in a row: reshaped by its corners like any table, its seats counted for reservations.
                      const names = new Set(plan.tables.map((x) => x.name.toLowerCase()));
                      let name = "Bar";
                      for (let n = 2; names.has(name.toLowerCase()); n++) name = `Bar ${n}`;
                      void change(async () => {
                        const w = 300;
                        const h = 70;
                        const made = await api<{ id: string }>("/kitchen/floor/tables", {
                          method: "POST",
                          body: { siteId: site.id, name, seats: 6, shape: "rect", x: 350, y: 800, w, h, chairs: barChairs(6, w, h) },
                        });
                        pick({ table: made.id });
                        return t("floor.barAdded", { name });
                      });
                    }}
                  >
                    {t("floor.addBar")}
                  </button>
                  {PALETTE.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      className="fc-chip bo-palette__item"
                      aria-label={t("floor.paletteAdd", { name: itemName(kind) })}
                      onClick={() =>
                        void change(async () => {
                          const made = await api<{ id?: string }>("/kitchen/floor/items", {
                            method: "POST",
                            body: { siteId: site.id, room: "dining", kind },
                          });
                          if (made.id) pick({ item: made.id });
                          return t("floor.itemAdded", { name: itemName(kind) });
                        })
                      }
                    >
                      {itemName(kind)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="fc-chip bo-palette__item"
                    onClick={() =>
                      void change(async () => {
                        const y = clamp(300 + plan.walls.length * 60, 0, 1000);
                        const made = await api<{ id?: string }>("/kitchen/floor/walls", {
                          method: "POST",
                          body: {
                            siteId: site.id,
                            room: "dining",
                            points: [
                              [200, y],
                              [800, y],
                            ],
                          },
                        });
                        if (made.id) pick({ wall: made.id });
                        return t("floor.wallAdded");
                      })
                    }
                  >
                    {t("floor.paletteWall")}
                  </button>
                </aside>
              ) : null}
              <div ref={room} className="bo-floor" role="group" aria-label={t("floor.plan", { site: site.name })}>
                <div className="bo-floor__scale" aria-hidden="true">
                  <span style={{ width: `${(scaleM * 100) / widthM}%` }} className="bo-floor__scale-bar">
                    {t("floor.scaleBar", { m: scaleM })}
                  </span>
                </div>
                <svg className="bo-floor__svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
                  {plan.zones.map((z) =>
                    z.area ? (
                      <polygon
                        key={z.id}
                        className={`bo-floor__zone${zoneId === z.id ? " bo-floor__zone--selected" : ""}`}
                        points={asPoints(live(z.id, z.area))}
                      />
                    ) : null,
                  )}
                  {plan.walls.map((w) => (
                    <polyline
                      key={`${w.id}-hit`}
                      className="bo-floor__wall-hit"
                      points={asPoints(live(w.id, w.points))}
                      strokeWidth={Math.max(w.thickness, 36)}
                      onClick={(e) => wallClick(w, e)}
                    />
                  ))}
                  {plan.walls.map((w) => (
                    <polyline
                      key={w.id}
                      className={`bo-floor__wall${wallId === w.id ? " bo-floor__wall--selected" : ""}`}
                      points={asPoints(live(w.id, w.points))}
                      strokeWidth={w.thickness}
                      onClick={(e) => wallClick(w, e)}
                    />
                  ))}
                  {plan.tables.map((x) => {
                    if (!x.points) return null;
                    const by = drag?.id === x.id ? { dx: drag.x - x.x, dy: drag.y - x.y } : { dx: 0, dy: 0 };
                    return (
                      <polygon
                        key={x.id}
                        className={`bo-floor__shape${selected === x.id ? " bo-floor__shape--selected" : ""}`}
                        points={asPoints(live(x.id, x.points).map((p): Point => [p[0] + by.dx, p[1] + by.dy]))}
                      />
                    );
                  })}
                </svg>
                {plan.items.map((x) => {
                  const at = drag?.id === x.id ? drag : x;
                  return (
                    <button
                      key={x.id}
                      type="button"
                      className={`bo-floor__item bo-floor__item--${x.kind}`}
                      aria-pressed={itemId === x.id}
                      aria-label={itemName(x.kind)}
                      style={{
                        left: `${at.x / 10}%`,
                        top: `${at.y / 10}%`,
                        width: `${x.w / 10}%`,
                        height: `${x.h / 10}%`,
                        transform: `rotate(${x.rotation}deg)`,
                        ...(x.color ? { background: x.color, color: inkOn(x.color) } : {}),
                      }}
                      onClick={() => pick({ item: x.id })}
                      onPointerDown={(e) => down(e, x, () => pick({ item: x.id }))}
                      onPointerMove={(e) => dragging(e, x)}
                      onPointerUp={() => up(x, moveItem)}
                      onPointerCancel={() => {
                        grab.current = null;
                        setDrag(null);
                      }}
                      onKeyDown={(e) => keys(e, x, moveItem)}
                      data-floor-id={x.id}
                      onBlur={(e) => {
                        if (e.relatedTarget) refocus.current = null;
                      }}
                    >
                      <ItemArt kind={x.kind} />
                    </button>
                  );
                })}
                {plan.tables.map((x) => {
                  const at = drag?.id === x.id ? drag : x;
                  const big = size?.id === x.id ? size : x;
                  return (
                    <button
                      key={x.id}
                      type="button"
                      className={`bo-floor__table bo-floor__table--${x.shape}${x.points ? " bo-floor__table--shaped" : ""}`}
                      aria-pressed={selected === x.id}
                      aria-label={
                        x.zoneId
                          ? t("floor.tableLabelZone", { name: x.name, seats: x.seats, zone: zoneName(x.zoneId) })
                          : t("floor.tableLabel", { name: x.name, seats: x.seats })
                      }
                      style={{
                        left: `${at.x / 10}%`,
                        top: `${at.y / 10}%`,
                        width: `${big.w / 10}%`,
                        height: `${big.h / 10}%`,
                        ...(x.color ? { background: x.color, color: inkOn(x.color) } : {}),
                      }}
                      onClick={() => pick({ table: x.id })}
                      onPointerDown={(e) => down(e, x, () => pick({ table: x.id }))}
                      onPointerMove={(e) => dragging(e, x)}
                      onPointerUp={() => up(x, move)}
                      onPointerCancel={() => {
                        grab.current = null;
                        setDrag(null);
                      }}
                      onKeyDown={(e) => keys(e, x, move)}
                      data-floor-id={x.id}
                      onBlur={(e) => {
                        if (e.relatedTarget) refocus.current = null;
                      }}
                    >
                      <span className="bo-floor__name">{x.name}</span>
                      <span className="bo-floor__seats">{x.seats}</span>
                    </button>
                  );
                })}
                {plan.tables.map((x) => {
                  const at = drag?.id === x.id ? drag : x;
                  const big = size?.id === x.id ? size : x;
                  const s = chairSize(big);
                  const mine = selected === x.id && canWrite;
                  return chairsOf(x).map((c, i) => {
                    const now = chairPull?.id === x.id && chairPull.index === i ? ([chairPull.fx, chairPull.fy] as [number, number]) : c;
                    const place = {
                      left: `${(at.x + now[0] * big.w - s / 2) / 10}%`,
                      top: `${(at.y + now[1] * big.h - s / 2) / 10}%`,
                      width: `${s / 10}%`,
                      height: `${s / 10}%`,
                      ...(x.color ? { "--chair": x.color } : {}),
                    } as CSSProperties;
                    return mine ? (
                      <button
                        key={`${x.id}-chair-${i}`}
                        type="button"
                        className="bo-floor__chair bo-floor__chair--pick"
                        aria-label={t("floor.chairLabel", { n: i + 1, name: x.name })}
                        data-floor-id={`chair-${x.id}-${i}`}
                        style={place}
                        onPointerDown={(e) => chairDown(e, c)}
                        onPointerMove={(e) => chairMove(e, x, i)}
                        onPointerUp={() => chairUp(x, i)}
                        onPointerCancel={() => {
                          chairGrab.current = null;
                          setChairPull(null);
                        }}
                        onKeyDown={(e) => chairKeys(e, x, i)}
                        onBlur={(e) => {
                          if (e.relatedTarget) refocus.current = null;
                        }}
                      />
                    ) : (
                      <span key={`${x.id}-chair-${i}`} className="bo-floor__chair" style={place} aria-hidden="true" />
                    );
                  });
                })}
                {table && canWrite && !table.points ? (
                  <button
                    type="button"
                    className="bo-floor__resize"
                    aria-label={t("floor.resizeHandle", { name: table.name })}
                    data-floor-id={`size-${table.id}`}
                    style={{
                      left: `${(drag?.id === table.id ? drag.x : table.x) / 10 + (size?.id === table.id ? size.w : table.w) / 10}%`,
                      top: `${(drag?.id === table.id ? drag.y : table.y) / 10 + (size?.id === table.id ? size.h : table.h) / 10}%`,
                    }}
                    onPointerDown={(e) => sizeDown(e, table)}
                    onPointerMove={(e) => sizeMove(e, table)}
                    onPointerUp={() => sizeUp(table)}
                    onPointerCancel={() => {
                      sizing.current = null;
                      setSize(null);
                    }}
                    onKeyDown={(e) => sizeKeys(e, table)}
                    onBlur={(e) => {
                      if (e.relatedTarget) refocus.current = null;
                    }}
                  />
                ) : null}
                {wall && canWrite && boxOf(wall.points)
                  ? SIDES.map((side) => {
                      const b = boxOf(live(wall.id, wall.points))!;
                      const base = boxOf(wall.points)!;
                      const x = side === "left" ? b.x0 : side === "right" ? b.x1 : (b.x0 + b.x1) / 2;
                      const y = side === "top" ? b.y0 : side === "bottom" ? b.y1 : (b.y0 + b.y1) / 2;
                      return (
                        <button
                          key={side}
                          type="button"
                          className={`bo-floor__edge bo-floor__edge--${side}`}
                          aria-label={
                            side === "top"
                              ? t("floor.edge_top")
                              : side === "right"
                                ? t("floor.edge_right")
                                : side === "bottom"
                                  ? t("floor.edge_bottom")
                                  : t("floor.edge_left")
                          }
                          data-floor-id={`edge-${wall.id}-${side}`}
                          style={{ left: `${x / 10}%`, top: `${y / 10}%` }}
                          onPointerDown={(e) => edgeDown(e, base, side)}
                          onPointerMove={(e) => edgeMove(e, wall.id, side)}
                          onPointerUp={() => edgeUp(wall.id, base)}
                          onPointerCancel={() => {
                            edging.current = null;
                            setEdge(null);
                          }}
                          onKeyDown={(e) => edgeKeys(e, wall.id, base, side)}
                          onBlur={(e) => {
                            if (e.relatedTarget) refocus.current = null;
                          }}
                        />
                      );
                    })
                  : null}
                {shaping
                  ? live(shaping.what.id, shaping.points).map((p, i) => (
                      <button
                        key={i}
                        type="button"
                        className="bo-floor__anchor"
                        aria-pressed={anchor === i}
                        aria-label={shaping.label(i + 1)}
                        style={{ left: `${p[0] / 10}%`, top: `${p[1] / 10}%` }}
                        onClick={() => setAnchor(i)}
                        onPointerDown={(e) => anchorDown(e, shaping.what.id, i, shaping.points[i]!)}
                        onPointerMove={(e) => anchorMove(e, shaping.what.id, i)}
                        onPointerUp={() => anchorUp(shaping.what, shaping.points, i, t("floor.reshaped"))}
                        onPointerCancel={() => {
                          pulled.current = null;
                          setPull(null);
                        }}
                        onKeyDown={(e) => anchorKeys(e, shaping.what, shaping.points, i, t("floor.reshaped"))}
                      />
                    ))
                  : null}
                {shaping && shaping.points.length < 24
                  ? addSpots(shaping.points, shaping.what.kind !== "walls").map(({ at, x, y }) => (
                      <button
                        key={`add-${at}`}
                        type="button"
                        className="bo-floor__add"
                        aria-label={t("floor.addPointHere")}
                        style={{ left: `${x / 10}%`, top: `${y / 10}%` }}
                        onClick={() => {
                          const next: Point[] = [...shaping.points.slice(0, at + 1), [x, y], ...shaping.points.slice(at + 1)];
                          setAnchor(at + 1);
                          void reshape(shaping.what, next, t("floor.pointAdded"));
                        }}
                      />
                    ))
                  : null}
              </div>
              <div className="bo-panel">
                <p className="fc-line__sub">{t("floor.summary", { count: plan.tables.length, seats: plan.seats })}</p>
                {table && canWrite ? (
                  <TableForm
                    key={`${table.id}-${reload}`}
                    table={table}
                    zones={plan.zones}
                    widthM={widthM}
                    change={change}
                    close={() => pick({})}
                    points={{ at: anchor, reshape: (pts, said) => reshape({ kind: "tables", id: table.id }, pts, said), pick: setAnchor }}
                  />
                ) : null}
                <Furniture
                  only
                  siteId={site.id}
                  widthM={widthM}
                  items={plan.items}
                  selected={item}
                  canWrite={canWrite}
                  change={change}
                  pick={(id) => pick(id ? { item: id } : {})}
                />
                <Walls
                  only
                  siteId={site.id}
                  widthM={widthM}
                  walls={plan.walls}
                  canWrite={canWrite}
                  selected={wall}
                  anchor={anchor}
                  change={change}
                  pick={(id) => pick(id ? { wall: id } : {})}
                  pickAnchor={setAnchor}
                  reshape={(pts, said) => (wall ? reshape({ kind: "walls", id: wall.id }, pts, said) : Promise.resolve())}
                />
                {canWrite ? <PlanWidth siteId={site.id} widthM={widthM} change={change} /> : null}
              </div>
            </div>

            {canWrite ? (
              <PhotoDraft
                siteId={site.id}
                room="dining"
                hasDrawing={plan.walls.length > 0 || plan.items.some((i) => i.kind === "door" || i.kind === "window")}
                onKept={(m) => void change(async () => m)}
              />
            ) : null}
            <Zones
              siteId={site.id}
              zones={plan.zones}
              canWrite={canWrite}
              change={change}
              editing={zone?.id ?? null}
              edit={(id) => pick(id ? { zone: id } : {})}
            />
            {zone && canWrite ? (
              <ZoneEditor
                key={`${zone.id}-${reload}`}
                zone={zone}
                tables={plan.tables}
                anchor={anchor}
                change={change}
                reshape={(pts, said) => reshape({ kind: "zones", id: zone.id }, pts, said)}
                close={() => pick({})}
              />
            ) : null}
          </>
        );
      }}
    </RecordGate>
  );
}

interface CornerTools {
  /** The corner picked on the plan, if any. */
  at: number | null;
  reshape: (points: Point[] | null, said: string) => Promise<void>;
  pick: (index: number | null) => void;
}

function TableForm({
  table,
  zones,
  widthM,
  change,
  close,
  points,
}: {
  table: FloorTable;
  zones: Zone[];
  widthM: number;
  change: Change;
  close: () => void;
  points: CornerTools;
}) {
  const [name, setName] = useState(table.name);
  const [seats, setSeats] = useState(String(table.seats));
  const [minParty, setMinParty] = useState(table.minParty == null ? "" : String(table.minParty));
  const [zoneId, setZoneId] = useState(table.zoneId ?? "");
  const [shape, setShape] = useState<Shape>(table.shape);
  const [width, setWidth] = useState(String(Math.round(table.w / 10)));
  const [height, setHeight] = useState(String(Math.round(table.h / 10)));
  const [combinable, setCombinable] = useState(table.combinable ? "yes" : "no");
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<{ field: string; text: string } | null>(null);
  const number = (v: string) => (v.trim() === "" ? null : Number(v));

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const w = clamp(Math.round(Number(width) * 10), 20, 1000);
    const h = clamp(Math.round(Number(height) * 10), 20, 1000);
    try {
      await api(`/kitchen/floor/tables/${table.id}`, {
        method: "PATCH",
        body: {
          name,
          seats: number(seats),
          minParty: number(minParty),
          zoneId: zoneId || null,
          shape,
          // A table keeps its place; a changed size is kept inside the room.
          w,
          h,
          x: clamp(table.x, 0, 1000 - w),
          y: clamp(table.y, 0, 1000 - h),
          combinable: combinable === "yes",
        },
      });
      await change(async () => t("floor.saved", { name: name.trim() }));
    } catch (err) {
      const field = err && typeof err === "object" && "field" in err ? String((err as { field?: unknown }).field ?? "") : "";
      setError({ field, text: said(err) });
    }
  }
  const on = (field: string) => (error?.field === field ? error.text : null);
  return (
    <form className="bo-screen" onSubmit={(e) => void save(e)}>
      <h2>{t("floor.selected", { name: table.name })}</h2>
      {error && !["name", "seats", "minParty", "zoneId", "shape", "w", "h"].includes(error.field) ? (
        <Notice tone="error" toast>
          {error.text}
        </Notice>
      ) : null}
      <SizeSlider
        label={t("floor.tableSizeSlider")}
        value={clamp(Math.round(table.w / 10), 4, 60)}
        min={4}
        max={60}
        unit="%"
        note={(pct) => t("floor.sizeNote", { w: metres(pct * 10, widthM), h: metres(Math.round((table.h * pct * 10) / table.w), widthM) })}
        onCommit={(pct) =>
          void change(async () => {
            // The width in thousandths of the room; the height follows, so the table keeps its proportions, and it stays inside the room.
            const w = clamp(pct * 10, 20, 1000 - table.x);
            const h = clamp(Math.round((table.h * w) / table.w), 20, 1000 - table.y);
            await api(`/kitchen/floor/tables/${table.id}`, { method: "PATCH", body: { w, h } });
            return t("floor.resized", { name: table.name });
          })
        }
      />
      <div className="bo-chairs" role="group" aria-label={t("floor.chairs")}>
        <span>{t("floor.chairsCount", { count: table.seats })}</span>
        <Button
          variant="secondary"
          onClick={() =>
            void change(async () => {
              const have = chairsOf(table);
              await api(`/kitchen/floor/tables/${table.id}`, {
                method: "PATCH",
                body: { seats: table.seats - 1, chairs: chairsAreAuto(table) ? null : have.slice(0, -1) },
              });
              return t("floor.chairRemoved", { name: table.name });
            })
          }
          disabled={table.seats <= 1}
          label={t("floor.chairRemove")}
        >
          −
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            void change(async () => {
              await api(`/kitchen/floor/tables/${table.id}`, {
                method: "PATCH",
                body: { seats: table.seats + 1, chairs: chairsAreAuto(table) ? null : [...chairsOf(table), nextChair(table)] },
              });
              return t("floor.chairAdded", { name: table.name });
            })
          }
          disabled={table.seats >= 200}
          label={t("floor.chairAdd")}
        >
          +
        </Button>
        {chairsAreAuto(table) ? null : (
          <Button
            variant="secondary"
            onClick={() =>
              void change(async () => {
                await api(`/kitchen/floor/tables/${table.id}`, { method: "PATCH", body: { chairs: null } });
                return t("floor.chairsEvened", { name: table.name });
              })
            }
          >
            {t("floor.chairsEven")}
          </Button>
        )}
      </div>
      <ColourField
        label={t("floor.colour")}
        value={table.color ?? null}
        onCommit={(color) =>
          void change(async () => {
            await api(`/kitchen/floor/tables/${table.id}`, { method: "PATCH", body: { color } });
            return t("floor.saved", { name: table.name });
          })
        }
      />
      <TextField label={t("floor.tableName")} value={name} onChange={setName} error={on("name")} required />
      <TextField
        label={t("floor.seats")}
        type="number"
        inputMode="numeric"
        value={seats}
        onChange={setSeats}
        error={on("seats")}
        required
      />
      <TextField
        label={t("floor.minParty")}
        type="number"
        inputMode="numeric"
        value={minParty}
        onChange={setMinParty}
        hint={t("floor.minPartyHint")}
        error={on("minParty")}
      />
      <SelectField
        label={t("floor.zone")}
        value={zoneId}
        onChange={setZoneId}
        options={[{ value: "", label: t("floor.noZone") }, ...zones.map((z) => ({ value: z.id, label: z.name }))]}
        error={on("zoneId")}
      />
      <SelectField
        label={t("floor.shape")}
        value={shape}
        onChange={setShape}
        options={[
          { value: "round", label: t("floor.shape_round") },
          { value: "square", label: t("floor.shape_square") },
          { value: "rect", label: t("floor.shape_rect") },
        ]}
        error={on("shape")}
      />
      <TextField
        label={t("floor.width")}
        type="number"
        inputMode="numeric"
        value={width}
        onChange={setWidth}
        hint={t("floor.widthHint")}
        error={on("w")}
      />
      <TextField label={t("floor.height")} type="number" inputMode="numeric" value={height} onChange={setHeight} error={on("h")} />
      {shape !== "round" ? (
        <div className="bo-screen">
          <p className="fc-line__sub">{table.points ? t("floor.cornersHint") : t("floor.reshapeHint")}</p>
          <Actions>
            {table.points ? (
              <>
                <Button
                  variant="secondary"
                  onClick={() =>
                    void points.reshape(withExtra(table.points!, points.at ?? table.points!.length - 1), t("floor.cornerAdded"))
                  }
                >
                  {t("floor.addCorner")}
                </Button>
                {table.points.length > 3 ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const drop = points.at ?? table.points!.length - 1;
                      points.pick(null);
                      void points.reshape(
                        table.points!.filter((_, i) => i !== drop),
                        t("floor.cornerRemoved"),
                      );
                    }}
                  >
                    {t("floor.removeCorner")}
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => void points.reshape(null, t("floor.plainBox"))}>
                  {t("floor.plainBoxButton")}
                </Button>
              </>
            ) : (
              <Button variant="secondary" onClick={() => void points.reshape(cornersOf(table), t("floor.reshaping"))}>
                {t("floor.reshape")}
              </Button>
            )}
          </Actions>
        </div>
      ) : null}
      <SelectField
        label={t("floor.combinable")}
        value={combinable}
        onChange={setCombinable}
        hint={t("floor.combinableHint")}
        options={[
          { value: "yes", label: t("floor.yes") },
          { value: "no", label: t("floor.no") },
        ]}
      />
      <Actions>
        <Button type="submit">{t("floor.save")}</Button>
        <Button variant="secondary" onClick={close}>
          {t("floor.close")}
        </Button>
      </Actions>
      {removing ? (
        <>
          <p className="fc-line__sub">{t("floor.removeHint")}</p>
          <Actions>
            <Button
              onClick={() =>
                void change(async () => {
                  await api(`/kitchen/floor/tables/${table.id}`, { method: "DELETE" });
                  close();
                  return t("floor.removed", { name: table.name });
                })
              }
            >
              {t("floor.removeSure", { name: table.name })}
            </Button>
            <Button variant="secondary" onClick={() => setRemoving(false)}>
              {t("floor.cancel")}
            </Button>
          </Actions>
        </>
      ) : (
        <Actions>
          <Button variant="secondary" onClick={() => setRemoving(true)}>
            {t("floor.remove")}
          </Button>
        </Actions>
      )}
    </form>
  );
}

/** How many metres the plan is across: the one number the sizes on screen are worked out from. */
function PlanWidth({ siteId, widthM, change }: { siteId: string; widthM: number; change: Change }) {
  const [value, setValue] = useState(String(widthM));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setValue(String(widthM)), [widthM]);
  async function save() {
    if (value.trim() === String(widthM)) return;
    setError(null);
    try {
      const made = await api<{ widthM: number }>("/kitchen/floor/scale", { method: "PUT", body: { siteId, widthM: value.trim() } });
      await change(async () => t("floor.planWidthSaved", { m: made.widthM }));
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <form
      className="bo-screen"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <TextField
        label={t("floor.planWidth")}
        type="number"
        inputMode="decimal"
        value={value}
        onChange={setValue}
        hint={t("floor.planWidthHint")}
        error={error}
      />
      <Actions>
        <Button type="submit" variant="secondary">
          {t("floor.planWidthSet")}
        </Button>
      </Actions>
    </form>
  );
}

function Zones({
  siteId,
  zones,
  canWrite,
  change,
  editing,
  edit,
}: {
  siteId: string;
  zones: Zone[];
  canWrite: boolean;
  change: Change;
  editing: string | null;
  edit: (id: string | null) => void;
}) {
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    setNameError(null);
    try {
      await api("/kitchen/floor/zones", { method: "POST", body: { siteId, name } });
      const added = name.trim();
      setName("");
      await change(async () => t("floor.zoneAdded", { name: added }));
    } catch (err) {
      setNameError(said(err));
    }
  }
  return (
    <section>
      <h2>{t("floor.zones")}</h2>
      {zones.length === 0 ? <p className="fc-line__sub">{t("floor.zonesNone")}</p> : null}
      {zones.map((z) => (
        <div key={z.id} className="bo-screen">
          <Line label={z.name} sub={t("floor.zoneTables", { count: z.tables })} value="" />
          {canWrite && renaming?.id === z.id ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void change(async () => {
                  await api(`/kitchen/floor/zones/${z.id}`, { method: "PATCH", body: { name: renaming.name } });
                  setRenaming(null);
                  return t("floor.zoneRenamed", { name: renaming.name.trim() });
                });
              }}
            >
              <TextField label={t("floor.zoneName")} value={renaming.name} onChange={(v) => setRenaming({ id: z.id, name: v })} required />
              <Actions>
                <Button type="submit">{t("floor.saveZone")}</Button>
                <Button variant="secondary" onClick={() => setRenaming(null)}>
                  {t("floor.cancel")}
                </Button>
              </Actions>
            </form>
          ) : canWrite && removing === z.id ? (
            <>
              <p className="fc-line__sub">{t("floor.removeZoneHint")}</p>
              <Actions>
                <Button
                  onClick={() =>
                    void change(async () => {
                      await api(`/kitchen/floor/zones/${z.id}`, { method: "DELETE" });
                      setRemoving(null);
                      return t("floor.zoneRemoved", { name: z.name });
                    })
                  }
                >
                  {t("floor.removeZoneSure", { name: z.name })}
                </Button>
                <Button variant="secondary" onClick={() => setRemoving(null)}>
                  {t("floor.cancel")}
                </Button>
              </Actions>
            </>
          ) : canWrite ? (
            <Actions>
              <Button
                variant="secondary"
                onClick={() => setRenaming({ id: z.id, name: z.name })}
                label={t("floor.renameZoneNamed", { name: z.name })}
              >
                {t("floor.renameZone")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => edit(editing === z.id ? null : z.id)}
                label={t("floor.editZoneNamed", { name: z.name })}
              >
                {editing === z.id ? t("floor.close") : t("floor.editZone")}
              </Button>
              <Button variant="secondary" onClick={() => setRemoving(z.id)} label={t("floor.removeZoneNamed", { name: z.name })}>
                {t("floor.removeZone")}
              </Button>
            </Actions>
          ) : null}
        </div>
      ))}
      {canWrite ? (
        <form onSubmit={(e) => void add(e)}>
          <TextField label={t("floor.newZone")} value={name} onChange={setName} hint={t("floor.newZoneHint")} error={nameError} required />
          <Actions>
            <Button type="submit" variant="secondary">
              {t("floor.addZone")}
            </Button>
          </Actions>
        </form>
      ) : null}
    </section>
  );
}
