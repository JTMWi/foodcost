import { useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import { Actions, Body, Button, Line, Notice, RecordGate, ScreenHeader, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api, may } from "../api.ts";
import en from "../locales/en/floor.json";

const t = textsOf("admin", en);

import {
  asPoints,
  clamp,
  cornersOf,
  itemName,
  said,
  withExtra,
  type Change,
  type FloorTable,
  type Item,
  type Plan,
  type Point,
  type Shape,
  type Wall,
  type Zone,
} from "./floor-shared.ts";
import { Furniture, ZoneEditor } from "./floor-parts.tsx";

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
export function FloorPlanScreen({ role, go }: { role: string; go: (path: string) => void }) {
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
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("floor.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

function SiteFloor({ site, canWrite }: { site: Site; canWrite: boolean }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<Plan>(() => api<Plan>(`/kitchen/floor?siteId=${encodeURIComponent(site.id)}`), `floor-${site.id}-${reload}`);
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
  /** Where a drag began: the pointer and the table's place then, so a click that moves nothing only selects. */
  const grab = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);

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
      await api(`/kitchen/floor/items/${item.id}`, { method: "PATCH", body: { x, y } });
      return t("floor.itemMoved", { name: itemName((item as Item).kind) });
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
    setPull({
      id,
      index,
      x: clamp(Math.round(g.x + ((e.clientX - g.px) / box.width) * 1000), 0, 1000),
      y: clamp(Math.round(g.y + ((e.clientY - g.py) / box.height) * 1000), 0, 1000),
    });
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
    if (x !== table.x || y !== table.y) void mover(table, x, y);
  }

  return (
    <RecordGate record={record}>
      {(loaded) => {
        const plan = loaded!;
        const zoneName = (id: string | null) => plan.zones.find((z) => z.id === id)?.name ?? "";
        const table = plan.tables.find((x) => x.id === selected) ?? null;
        const wall = plan.walls.find((x) => x.id === wallId) ?? null;
        const item = plan.items.find((x) => x.id === itemId) ?? null;
        const zone = plan.zones.find((x) => x.id === zoneId) ?? null;
        /** The points of what is being reshaped, with the one being dragged where it is now. */
        const live = (id: string, pts: Point[]): Point[] =>
          pull?.id === id ? pts.map((p, i) => (i === pull.index ? [pull.x, pull.y] : p)) : pts;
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
            <div ref={room} className="bo-floor" role="group" aria-label={t("floor.plan", { site: site.name })}>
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
                    key={w.id}
                    className={`bo-floor__wall${wallId === w.id ? " bo-floor__wall--selected" : ""}`}
                    points={asPoints(live(w.id, w.points))}
                    strokeWidth={w.thickness}
                    onClick={() => pick({ wall: w.id })}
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
                  />
                );
              })}
              {plan.tables.map((x) => {
                const at = drag?.id === x.id ? drag : x;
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
                    style={{ left: `${at.x / 10}%`, top: `${at.y / 10}%`, width: `${x.w / 10}%`, height: `${x.h / 10}%` }}
                    onClick={() => pick({ table: x.id })}
                    onPointerDown={(e) => down(e, x, () => pick({ table: x.id }))}
                    onPointerMove={(e) => dragging(e, x)}
                    onPointerUp={() => up(x, move)}
                    onPointerCancel={() => {
                      grab.current = null;
                      setDrag(null);
                    }}
                    onKeyDown={(e) => keys(e, x, move)}
                  >
                    <span className="bo-floor__name">{x.name}</span>
                    <span className="bo-floor__seats">{x.seats}</span>
                  </button>
                );
              })}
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
            </div>
            <p className="fc-line__sub">{t("floor.summary", { count: plan.tables.length, seats: plan.seats })}</p>

            {table && canWrite ? (
              <TableForm
                key={`${table.id}-${reload}`}
                table={table}
                zones={plan.zones}
                change={change}
                close={() => pick({})}
                points={{ at: anchor, reshape: (pts, said) => reshape({ kind: "tables", id: table.id }, pts, said), pick: setAnchor }}
              />
            ) : null}
            {canWrite ? <NewTable siteId={site.id} zones={plan.zones} change={change} /> : null}
            <Furniture
              siteId={site.id}
              items={plan.items}
              selected={item}
              canWrite={canWrite}
              change={change}
              pick={(id) => pick(id ? { item: id } : {})}
            />
            <Walls
              siteId={site.id}
              walls={plan.walls}
              canWrite={canWrite}
              selected={wall}
              anchor={anchor}
              change={change}
              pick={(id) => pick(id ? { wall: id } : {})}
              pickAnchor={setAnchor}
              reshape={(pts, said) => (wall ? reshape({ kind: "walls", id: wall.id }, pts, said) : Promise.resolve())}
            />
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
  change,
  close,
  points,
}: {
  table: FloorTable;
  zones: Zone[];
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

function Walls({
  siteId,
  walls,
  canWrite,
  selected,
  anchor,
  change,
  pick,
  pickAnchor,
  reshape,
}: {
  siteId: string;
  walls: Wall[];
  canWrite: boolean;
  selected: Wall | null;
  anchor: number | null;
  change: Change;
  pick: (id: string | null) => void;
  pickAnchor: (index: number | null) => void;
  reshape: (points: Point[] | null, said: string) => Promise<void>;
}) {
  const [thickness, setThickness] = useState("");
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function add() {
    setProblem(null);
    // Each new wall starts across the room, a little lower than the one before.
    const y = clamp(300 + walls.length * 60, 0, 1000);
    try {
      await api("/kitchen/floor/walls", {
        method: "POST",
        body: {
          siteId,
          points: [
            [200, y],
            [800, y],
          ],
        },
      });
      await change(async () => t("floor.wallAdded"));
    } catch (err) {
      setProblem(said(err));
    }
  }
  async function saveThickness(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    try {
      await api(`/kitchen/floor/walls/${selected!.id}`, { method: "PATCH", body: { thickness: Number(thickness) } });
      await change(async () => t("floor.wallSaved"));
    } catch (err) {
      setProblem(said(err));
    }
  }
  return (
    <section>
      <h2>{t("floor.walls")}</h2>
      {walls.length === 0 ? <p className="fc-line__sub">{t("floor.wallsNone")}</p> : null}
      {problem ? (
        <Notice tone="error" toast>
          {problem}
        </Notice>
      ) : null}
      <div className="fc-chips">
        {walls.map((w, i) => (
          <button
            key={w.id}
            type="button"
            className="fc-chip"
            aria-pressed={selected?.id === w.id}
            onClick={() => {
              pick(w.id);
              setThickness(String(w.thickness));
              setRemoving(false);
            }}
          >
            {t("floor.wallName", { n: i + 1 })}
          </button>
        ))}
      </div>
      {canWrite && selected ? (
        <form className="bo-screen" onSubmit={(e) => void saveThickness(e)}>
          <h3>{t("floor.wallSelected", { n: walls.findIndex((w) => w.id === selected.id) + 1 })}</h3>
          <p className="fc-line__sub">{t("floor.wallHint")}</p>
          <TextField
            label={t("floor.wallThickness")}
            type="number"
            inputMode="numeric"
            value={thickness}
            onChange={setThickness}
            hint={t("floor.wallThicknessHint")}
          />
          <Actions>
            <Button type="submit">{t("floor.saveWall")}</Button>
            <Button
              variant="secondary"
              onClick={() => void reshape(withExtra(selected.points, anchor ?? selected.points.length - 2), t("floor.cornerAdded"))}
            >
              {t("floor.addWallPoint")}
            </Button>
            {selected.points.length > 2 ? (
              <Button
                variant="secondary"
                onClick={() => {
                  const drop = anchor ?? selected.points.length - 1;
                  pickAnchor(null);
                  void reshape(
                    selected.points.filter((_, i) => i !== drop),
                    t("floor.cornerRemoved"),
                  );
                }}
              >
                {t("floor.removeWallPoint")}
              </Button>
            ) : null}
          </Actions>
          {removing ? (
            <Actions>
              <Button
                onClick={() =>
                  void change(async () => {
                    await api(`/kitchen/floor/walls/${selected.id}`, { method: "DELETE" });
                    pick(null);
                    return t("floor.wallRemoved");
                  })
                }
              >
                {t("floor.removeWallSure")}
              </Button>
              <Button variant="secondary" onClick={() => setRemoving(false)}>
                {t("floor.cancel")}
              </Button>
            </Actions>
          ) : (
            <Actions>
              <Button variant="secondary" onClick={() => setRemoving(true)}>
                {t("floor.removeWall")}
              </Button>
            </Actions>
          )}
        </form>
      ) : null}
      {canWrite ? (
        <Actions>
          <Button variant="secondary" onClick={() => void add()}>
            {t("floor.addWall")}
          </Button>
        </Actions>
      ) : null}
    </section>
  );
}

function NewTable({ siteId, zones, change }: { siteId: string; zones: Zone[]; change: Change }) {
  const [name, setName] = useState("");
  const [seats, setSeats] = useState("");
  const [zoneId, setZoneId] = useState("");
  const [error, setError] = useState<{ field: string; text: string } | null>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/kitchen/floor/tables", {
        method: "POST",
        body: { siteId, name, seats: seats.trim() === "" ? null : Number(seats), ...(zoneId ? { zoneId } : {}) },
      });
      const added = name.trim();
      setName("");
      setSeats("");
      await change(async () => t("floor.added", { name: added }));
    } catch (err) {
      const field = err && typeof err === "object" && "field" in err ? String((err as { field?: unknown }).field ?? "") : "";
      setError({ field, text: said(err) });
    }
  }
  const on = (field: string) => (error?.field === field ? error.text : null);
  return (
    <form onSubmit={(e) => void add(e)}>
      <h2>{t("floor.addTable")}</h2>
      {error && !["name", "seats", "zoneId"].includes(error.field) ? (
        <Notice tone="error" toast>
          {error.text}
        </Notice>
      ) : null}
      <TextField label={t("floor.tableName")} value={name} onChange={setName} hint={t("floor.tableNameHint")} error={on("name")} required />
      <TextField
        label={t("floor.seats")}
        type="number"
        inputMode="numeric"
        value={seats}
        onChange={setSeats}
        error={on("seats")}
        required
      />
      {zones.length ? (
        <SelectField
          label={t("floor.zone")}
          value={zoneId}
          onChange={setZoneId}
          options={[{ value: "", label: t("floor.noZone") }, ...zones.map((z) => ({ value: z.id, label: z.name }))]}
          error={on("zoneId")}
        />
      ) : null}
      <Actions>
        <Button type="submit">{t("floor.add")}</Button>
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
