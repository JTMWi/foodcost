import { useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import { Actions, Body, Button, Line, Notice, RecordGate, ScreenHeader, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api, may } from "../api.ts";
import en from "../locales/en/floor.json";

const t = textsOf("admin", en);

interface Site {
  id: string;
  name: string;
}
type Shape = "round" | "square" | "rect";
interface Zone {
  id: string;
  name: string;
  tables: number;
}
interface FloorTable {
  id: string;
  zoneId: string | null;
  name: string;
  seats: number;
  minParty: number | null;
  shape: Shape;
  x: number;
  y: number;
  w: number;
  h: number;
  combinable: boolean;
}
interface Plan {
  zones: Zone[];
  tables: FloorTable[];
  seats: number;
}
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("floor.failed"));

/** The three sizes a table can have on the plan, by shape. The room is 1000 wide and 1000 high. */
const SIZES: Record<Shape, { small: [number, number]; medium: [number, number]; large: [number, number] }> = {
  round: { small: [100, 100], medium: [130, 130], large: [170, 170] },
  square: { small: [100, 100], medium: [130, 130], large: [170, 170] },
  rect: { small: [150, 90], medium: [190, 110], large: [250, 130] },
};
type Size = keyof (typeof SIZES)["round"];
const SIZE_NAMES: Size[] = ["small", "medium", "large"];
/** The size a table is closest to. */
function sizeOf(table: Pick<FloorTable, "shape" | "w">): Size {
  const by = SIZES[table.shape];
  return SIZE_NAMES.reduce((best, n) => (Math.abs(by[n][0] - table.w) < Math.abs(by[best][0] - table.w) ? n : best), "medium" as Size);
}
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/**
 * The floor plan of a site (ADR 0036): zones and tables with their seats, and where each table stands. A table is moved by dragging it,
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
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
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
  const move = (table: FloorTable, x: number, y: number) =>
    change(async () => {
      await api(`/kitchen/floor/tables/${table.id}`, { method: "PATCH", body: { x, y } });
      return t("floor.moved", { name: table.name });
    });

  function down(e: PointerEvent<HTMLButtonElement>, table: FloorTable) {
    setSelected(table.id);
    if (!canWrite) return;
    grab.current = { px: e.clientX, py: e.clientY, x: table.x, y: table.y, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function dragging(e: PointerEvent<HTMLButtonElement>, table: FloorTable) {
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
  function up(table: FloorTable) {
    const g = grab.current;
    grab.current = null;
    const at = drag;
    setDrag(null);
    if (g?.moved && at && at.id === table.id && (at.x !== table.x || at.y !== table.y)) void move(table, at.x, at.y);
  }
  function keys(e: KeyboardEvent<HTMLButtonElement>, table: FloorTable) {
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
    if (x !== table.x || y !== table.y) void move(table, x, y);
  }

  return (
    <RecordGate record={record}>
      {(loaded) => {
        const plan = loaded!;
        const zoneName = (id: string | null) => plan.zones.find((z) => z.id === id)?.name ?? "";
        const table = plan.tables.find((x) => x.id === selected) ?? null;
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
              {plan.tables.map((x) => {
                const at = drag?.id === x.id ? drag : x;
                return (
                  <button
                    key={x.id}
                    type="button"
                    className={`bo-floor__table bo-floor__table--${x.shape}`}
                    aria-pressed={selected === x.id}
                    aria-label={
                      x.zoneId
                        ? t("floor.tableLabelZone", { name: x.name, seats: x.seats, zone: zoneName(x.zoneId) })
                        : t("floor.tableLabel", { name: x.name, seats: x.seats })
                    }
                    style={{ left: `${at.x / 10}%`, top: `${at.y / 10}%`, width: `${x.w / 10}%`, height: `${x.h / 10}%` }}
                    onClick={() => setSelected(x.id)}
                    onPointerDown={(e) => down(e, x)}
                    onPointerMove={(e) => dragging(e, x)}
                    onPointerUp={() => up(x)}
                    onPointerCancel={() => {
                      grab.current = null;
                      setDrag(null);
                    }}
                    onKeyDown={(e) => keys(e, x)}
                  >
                    <span className="bo-floor__name">{x.name}</span>
                    <span className="bo-floor__seats">{x.seats}</span>
                  </button>
                );
              })}
            </div>
            <p className="fc-line__sub">{t("floor.summary", { count: plan.tables.length, seats: plan.seats })}</p>

            {table && canWrite ? (
              <TableForm key={`${table.id}-${reload}`} table={table} zones={plan.zones} change={change} close={() => setSelected(null)} />
            ) : null}
            {canWrite ? <NewTable siteId={site.id} zones={plan.zones} change={change} /> : null}
            <Zones siteId={site.id} zones={plan.zones} canWrite={canWrite} change={change} />
          </>
        );
      }}
    </RecordGate>
  );
}

type Change = (send: () => Promise<string | null>) => Promise<void>;

function TableForm({ table, zones, change, close }: { table: FloorTable; zones: Zone[]; change: Change; close: () => void }) {
  const [name, setName] = useState(table.name);
  const [seats, setSeats] = useState(String(table.seats));
  const [minParty, setMinParty] = useState(table.minParty == null ? "" : String(table.minParty));
  const [zoneId, setZoneId] = useState(table.zoneId ?? "");
  const [shape, setShape] = useState<Shape>(table.shape);
  const [size, setSize] = useState<Size>(sizeOf(table));
  const [combinable, setCombinable] = useState(table.combinable ? "yes" : "no");
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<{ field: string; text: string } | null>(null);
  const number = (v: string) => (v.trim() === "" ? null : Number(v));

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const [w, h] = SIZES[shape][size];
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
      {error && !["name", "seats", "minParty", "zoneId", "shape"].includes(error.field) ? (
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
      <SelectField
        label={t("floor.size")}
        value={size}
        onChange={setSize}
        options={[
          { value: "small", label: t("floor.size_small") },
          { value: "medium", label: t("floor.size_medium") },
          { value: "large", label: t("floor.size_large") },
        ]}
      />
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

function Zones({ siteId, zones, canWrite, change }: { siteId: string; zones: Zone[]; canWrite: boolean; change: Change }) {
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
