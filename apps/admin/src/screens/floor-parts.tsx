import { useState, type FormEvent } from "react";
import { Actions, Button, Notice, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/floor.json";
import {
  clamp,
  inside,
  ROOM_KINDS,
  ITEM_SIZES,
  itemName,
  said,
  withExtra,
  type Change,
  type FloorTable,
  type Item,
  type ItemKind,
  type Point,
  type Zone,
} from "./floor-shared.ts";

const t = textsOf("admin", en);

/** Furniture: added from a fixed list, then moved, resized (never reshaped) and turned. */
export function Furniture({
  siteId,
  room = "dining",
  items,
  selected,
  canWrite,
  change,
  pick,
}: {
  siteId: string;
  room?: "dining" | "kitchen";
  items: Item[];
  selected: Item | null;
  canWrite: boolean;
  change: Change;
  pick: (id: string | null) => void;
}) {
  const kinds = ROOM_KINDS[room];
  const [kind, setKind] = useState<ItemKind>(kinds[0]!);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  async function add() {
    setProblem(null);
    try {
      await api("/kitchen/floor/items", { method: "POST", body: { siteId, room, kind } });
      await change(async () => t("floor.itemAdded", { name: itemName(kind) }));
    } catch (err) {
      setProblem(said(err));
    }
  }
  return (
    <section>
      <h2>{t("floor.furniture")}</h2>
      {items.length === 0 ? <p className="fc-line__sub">{t("floor.furnitureNone")}</p> : null}
      {problem ? (
        <Notice tone="error" toast>
          {problem}
        </Notice>
      ) : null}
      <div className="fc-chips">
        {items.map((i, n) => (
          <button
            key={i.id}
            type="button"
            className="fc-chip"
            aria-pressed={selected?.id === i.id}
            onClick={() => {
              pick(i.id);
              setRemoving(false);
            }}
          >
            {t("floor.itemNumbered", { name: itemName(i.kind), n: n + 1 })}
          </button>
        ))}
      </div>
      {canWrite && selected ? (
        <ItemForm
          key={`${selected.id}-${selected.w}-${selected.rotation}`}
          item={selected}
          change={change}
          removing={removing}
          setRemoving={setRemoving}
          pick={pick}
        />
      ) : null}
      {canWrite ? (
        <>
          <SelectField
            label={t("floor.addFurniture")}
            value={kind}
            onChange={(v) => setKind(v as ItemKind)}
            options={kinds.map((k) => ({ value: k, label: itemName(k) }))}
          />
          <Actions>
            <Button variant="secondary" onClick={() => void add()}>
              {t("floor.addFurnitureButton")}
            </Button>
          </Actions>
        </>
      ) : null}
    </section>
  );
}

function ItemForm({
  item,
  change,
  removing,
  setRemoving,
  pick,
}: {
  item: Item;
  change: Change;
  removing: boolean;
  setRemoving: (on: boolean) => void;
  pick: (id: string | null) => void;
}) {
  const base = ITEM_SIZES[item.kind];
  const [size, setSize] = useState(String(Math.round((item.w / base.w) * 100)));
  const [turn, setTurn] = useState(String(item.rotation));
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const pct = clamp(Number(size) || 100, 20, 1000);
    // Resizing keeps the proportions of the piece; it never changes its shape.
    const w = clamp(Math.round((base.w * pct) / 100), 20, 1000);
    const h = clamp(Math.round((base.h * pct) / 100), 20, 1000);
    try {
      await api(`/kitchen/floor/items/${item.id}`, {
        method: "PATCH",
        body: {
          w,
          h,
          rotation: ((Math.round(Number(turn) || 0) % 360) + 360) % 360,
          x: clamp(item.x, 0, 1000 - w),
          y: clamp(item.y, 0, 1000 - h),
        },
      });
      await change(async () => t("floor.itemSaved", { name: itemName(item.kind) }));
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <form className="bo-screen" onSubmit={(e) => void save(e)}>
      <h3>{itemName(item.kind)}</h3>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      <p className="fc-line__sub">{t("floor.itemHint")}</p>
      <TextField
        label={t("floor.itemSize")}
        type="number"
        inputMode="numeric"
        value={size}
        onChange={setSize}
        hint={t("floor.itemSizeHint")}
      />
      <TextField
        label={t("floor.itemTurn")}
        type="number"
        inputMode="numeric"
        value={turn}
        onChange={setTurn}
        hint={t("floor.itemTurnHint")}
      />
      <Actions>
        <Button type="submit">{t("floor.saveItem")}</Button>
      </Actions>
      {removing ? (
        <Actions>
          <Button
            onClick={() =>
              void change(async () => {
                await api(`/kitchen/floor/items/${item.id}`, { method: "DELETE" });
                pick(null);
                return t("floor.itemRemoved", { name: itemName(item.kind) });
              })
            }
          >
            {t("floor.removeItemSure", { name: itemName(item.kind) })}
          </Button>
          <Button variant="secondary" onClick={() => setRemoving(false)}>
            {t("floor.cancel")}
          </Button>
        </Actions>
      ) : (
        <Actions>
          <Button variant="secondary" onClick={() => setRemoving(true)}>
            {t("floor.removeItem")}
          </Button>
        </Actions>
      )}
    </form>
  );
}

/** One zone's outline (corners dragged on the plan) and which tables belong to it (ticked here). */
export function ZoneEditor({
  zone,
  tables,
  anchor,
  change,
  reshape,
  close,
}: {
  zone: Zone;
  tables: FloorTable[];
  anchor: number | null;
  change: Change;
  reshape: (points: Point[] | null, said: string) => Promise<void>;
  close: () => void;
}) {
  const [ticked, setTicked] = useState<string[]>(tables.filter((x) => x.zoneId === zone.id).map((x) => x.id));
  const area = zone.area;
  const toggle = (id: string, on: boolean) => setTicked((now) => (on ? [...now, id] : now.filter((x) => x !== id)));
  return (
    <div className="bo-screen">
      <h3>{t("floor.zoneEditing", { name: zone.name })}</h3>
      <p className="fc-line__sub">{area ? t("floor.outlineHint") : t("floor.noOutlineHint")}</p>
      <Actions>
        {area ? (
          <>
            <Button variant="secondary" onClick={() => void reshape(withExtra(area, anchor ?? area.length - 1), t("floor.cornerAdded"))}>
              {t("floor.addOutlineCorner")}
            </Button>
            {area.length > 3 ? (
              <Button
                variant="secondary"
                onClick={() =>
                  void reshape(
                    area.filter((_, i) => i !== (anchor ?? area.length - 1)),
                    t("floor.cornerRemoved"),
                  )
                }
              >
                {t("floor.removeOutlineCorner")}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => void reshape(null, t("floor.outlineRemoved"))}>
              {t("floor.removeOutline")}
            </Button>
          </>
        ) : (
          <Button
            variant="secondary"
            onClick={() =>
              void reshape(
                [
                  [100, 100],
                  [500, 100],
                  [500, 500],
                  [100, 500],
                ],
                t("floor.outlineDrawn"),
              )
            }
          >
            {t("floor.drawOutline")}
          </Button>
        )}
      </Actions>
      <fieldset>
        <legend>{t("floor.zoneTablesLegend")}</legend>
        {tables.length === 0 ? <p className="fc-line__sub">{t("floor.zoneNoTables")}</p> : null}
        {tables.map((x) => (
          <label key={x.id} className="fc-check">
            <input type="checkbox" checked={ticked.includes(x.id)} onChange={(e) => toggle(x.id, e.target.checked)} /> {x.name}
          </label>
        ))}
      </fieldset>
      <Actions>
        {area ? (
          <Button
            variant="secondary"
            onClick={() => setTicked(tables.filter((x) => inside(x.x + x.w / 2, x.y + x.h / 2, area)).map((x) => x.id))}
          >
            {t("floor.tickInside")}
          </Button>
        ) : null}
        <Button
          onClick={() =>
            void change(async () => {
              await api(`/kitchen/floor/zones/${zone.id}/tables`, { method: "PUT", body: { tableIds: ticked } });
              return t("floor.zoneTablesSaved", { name: zone.name });
            })
          }
        >
          {t("floor.saveZoneTables")}
        </Button>
        <Button variant="secondary" onClick={close}>
          {t("floor.close")}
        </Button>
      </Actions>
    </div>
  );
}
