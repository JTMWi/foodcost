import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Actions, Body, Button, Notice, RecordGate, ScreenHeader, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api, may } from "../api.ts";
import en from "../locales/en/kitchenPlan.json";
import { asPoints, clamp, itemName, said, type Change, type Item, type Point, type Wall } from "./floor-shared.ts";
import { Furniture, Walls } from "./floor-parts.tsx";
import { PhotoDraft } from "./PhotoDraft.tsx";
import { settleOnWall } from "./snap.ts";
import { useAnchors } from "./wall-anchors.tsx";

const t = textsOf("admin", en);

interface Site {
  id: string;
  name: string;
}
interface Mark {
  id: string;
  kind: "station" | "storage";
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}
interface Unplaced {
  kind: "station" | "storage";
  id: string;
  name: string;
}
/** A paired screen of the site; where it hangs is `config.spot` (thousandths of the room), written only by the spot route. */
interface ScreenSpot {
  id: string;
  name: string;
  siteId: string;
  paired: boolean;
  config: { spot?: { x: number; y: number } | null };
}
/** A screen on the plan is a small square of this size (thousandths of the room). */
const SCREEN_SIZE = 50;
interface KitchenPlanData {
  walls: Wall[];
  items: Item[];
  marks: Mark[];
  unplaced: Unplaced[];
}
/** Anything on the plan that has a box and can be moved. */
interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The kitchen plan of a site (ADR 0037, amendment "the kitchen plan"): the kitchen's furniture, and the work stations and stock locations
 * the business already has, placed on the plan and moved by dragging (or by selecting and using the arrow keys). Placing or moving a
 * station or a storage place changes nothing about the station or the place itself.
 */
export function KitchenPlanScreen({ role, go }: { role: string; go: (path: string) => void }) {
  const sites = useRecord<Site[]>(() => api<Site[]>("/kitchen/sites"), "kitchen-plan-sites");
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <>
      <ScreenHeader kicker={t("kitchenPlan.backOffice")} title={t("kitchenPlan.title")} />
      <Body>
        <p className="fc-line__sub">{t("kitchenPlan.intro")}</p>
        <RecordGate record={sites}>
          {(loaded) => {
            const list = loaded!;
            const site = list.find((s) => s.id === chosen) ?? list[0];
            return (
              <>
                {list.length > 1 ? (
                  <SelectField
                    label={t("kitchenPlan.site")}
                    value={site?.id ?? ""}
                    onChange={setChosen}
                    options={list.map((s) => ({ value: s.id, label: s.name }))}
                  />
                ) : null}
                {site ? <SiteKitchen key={site.id} site={site} canWrite={may(role, "floor", "write")} /> : null}
              </>
            );
          }}
        </RecordGate>
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("kitchenPlan.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

function SiteKitchen({ site, canWrite }: { site: Site; canWrite: boolean }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<KitchenPlanData>(
    () => api<KitchenPlanData>(`/kitchen/floor?siteId=${encodeURIComponent(site.id)}&room=kitchen`),
    `kitchen-plan-${site.id}-${reload}`,
  );
  const screens = useRecord<ScreenSpot[]>(
    () =>
      api<{ screens: ScreenSpot[] }>("/kitchen/screens").then(
        (r) => r.screens.filter((x) => x.siteId === site.id && x.paired),
        () => [] as ScreenSpot[],
      ),
    `kitchen-plan-screens-${site.id}-${reload}`,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [markId, setMarkId] = useState<string | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [screenId, setScreenId] = useState<string | null>(null);
  const [wallId, setWallId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const room = useRef<HTMLDivElement>(null);
  /** The walls as last read, for a door or window to settle on. */
  const walls = useRef<Wall[]>([]);
  const grab = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);

  const change: Change = async (send) => {
    setFailed(null);
    setMessage(null);
    try {
      const done = await send();
      if (done) setMessage(done);
      setReload((n) => n + 1);
    } catch (e) {
      setFailed(said(e));
    }
  };
  const reshape = (id: string, points: Point[], said: string) =>
    change(async () => {
      await api(`/kitchen/floor/walls/${id}`, { method: "PATCH", body: { points } });
      return said;
    });
  const anchors = useAnchors({ room, canWrite, reshape });
  const moveMark = (m: Box, x: number, y: number) =>
    change(async () => {
      await api(`/kitchen/floor/marks/${m.id}`, { method: "PATCH", body: { x, y } });
      return t("kitchenPlan.moved", { name: (m as Mark).name });
    });
  const moveItem = (i: Box, x: number, y: number) =>
    change(async () => {
      const item = i as Item;
      // A door or window put down near a wall settles on it and lies along it.
      const body = item.kind === "door" || item.kind === "window" ? settleOnWall(item, x, y, walls.current) : { x, y };
      await api(`/kitchen/floor/items/${i.id}`, { method: "PATCH", body });
      return t("kitchenPlan.itemMoved", { name: itemName(item.kind) });
    });
  const moveScreen = (b: Box, x: number, y: number) =>
    change(async () => {
      await api(`/kitchen/screens/${b.id}/spot`, { method: "PUT", body: { x, y } });
      return t("kitchenPlan.screenMoved", { name: screenList.find((x) => x.id === b.id)?.name ?? "" });
    });
  const screenList = screens.status === "ready" ? (screens.value ?? []) : [];
  const pick = (sel: { mark?: string; item?: string; wall?: string; screen?: string }) => {
    setMarkId(sel.mark ?? null);
    setItemId(sel.item ?? null);
    setWallId(sel.wall ?? null);
    setScreenId(sel.screen ?? null);
    anchors.setAnchor(null);
  };

  function down(e: PointerEvent<HTMLButtonElement>, b: Box, select: () => void) {
    select();
    if (!canWrite) return;
    grab.current = { px: e.clientX, py: e.clientY, x: b.x, y: b.y, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function dragging(e: PointerEvent<HTMLButtonElement>, b: Box) {
    const g = grab.current;
    const box = room.current?.getBoundingClientRect();
    if (!g || !box || box.width === 0 || box.height === 0) return;
    if (!g.moved && Math.hypot(e.clientX - g.px, e.clientY - g.py) < 4) return;
    g.moved = true;
    setDrag({
      id: b.id,
      x: clamp(Math.round(g.x + ((e.clientX - g.px) / box.width) * 1000), 0, 1000 - b.w),
      y: clamp(Math.round(g.y + ((e.clientY - g.py) / box.height) * 1000), 0, 1000 - b.h),
    });
  }
  function up(b: Box, mover: (b: Box, x: number, y: number) => Promise<void>) {
    const g = grab.current;
    grab.current = null;
    const at = drag;
    setDrag(null);
    if (g?.moved && at && at.id === b.id && (at.x !== b.x || at.y !== b.y)) void mover(b, at.x, at.y);
  }
  function keys(e: KeyboardEvent<HTMLButtonElement>, b: Box, mover: (b: Box, x: number, y: number) => Promise<void>) {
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
    const x = clamp(b.x + d[0], 0, 1000 - b.w);
    const y = clamp(b.y + d[1], 0, 1000 - b.h);
    if (x !== b.x || y !== b.y) void mover(b, x, y);
  }
  const pointerProps = (b: Box, select: () => void, mover: (b: Box, x: number, y: number) => Promise<void>) => ({
    onClick: select,
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => down(e, b, select),
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => dragging(e, b),
    onPointerUp: () => up(b, mover),
    onPointerCancel: () => {
      grab.current = null;
      setDrag(null);
    },
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => keys(e, b, mover),
  });

  return (
    <RecordGate record={record}>
      {(loaded) => {
        const plan = loaded!;
        walls.current = plan.walls;
        const wall = plan.walls.find((w) => w.id === wallId) ?? null;
        const mark = plan.marks.find((m) => m.id === markId) ?? null;
        const item = plan.items.find((i) => i.id === itemId) ?? null;
        const onPlan = screenList.filter((x) => x.config.spot);
        const offPlan = screenList.filter((x) => !x.config.spot);
        const screen = onPlan.find((x) => x.id === screenId) ?? null;
        return (
          <>
            {message ? <Notice tone="info">{message}</Notice> : null}
            {failed ? (
              <Notice tone="error" toast>
                {failed}
              </Notice>
            ) : null}
            {canWrite ? null : <p className="fc-line__sub">{t("kitchenPlan.readOnly")}</p>}
            {plan.marks.length === 0 && plan.items.length === 0 ? <p>{t("kitchenPlan.empty")}</p> : null}
            <div ref={room} className="bo-floor" role="group" aria-label={t("kitchenPlan.plan", { site: site.name })}>
              <svg className="bo-floor__svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
                {plan.walls.map((w) => (
                  <polyline
                    key={w.id}
                    className={`bo-floor__wall${wallId === w.id ? " bo-floor__wall--selected" : ""}`}
                    points={asPoints(anchors.live(w.id, w.points as Point[]))}
                    strokeWidth={w.thickness}
                    onClick={() => pick({ wall: w.id })}
                  />
                ))}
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
                    {...pointerProps(x, () => pick({ item: x.id }), moveItem)}
                  />
                );
              })}
              {plan.marks.map((m) => {
                const at = drag?.id === m.id ? drag : m;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`bo-floor__mark bo-floor__mark--${m.kind}`}
                    aria-pressed={markId === m.id}
                    aria-label={
                      m.kind === "station"
                        ? t("kitchenPlan.stationLabel", { name: m.name })
                        : t("kitchenPlan.storageLabel", { name: m.name })
                    }
                    style={{
                      left: `${at.x / 10}%`,
                      top: `${at.y / 10}%`,
                      width: `${m.w / 10}%`,
                      height: `${m.h / 10}%`,
                      transform: `rotate(${m.rotation}deg)`,
                    }}
                    {...pointerProps(m, () => pick({ mark: m.id }), moveMark)}
                  >
                    <span className="bo-floor__name">{m.name}</span>
                  </button>
                );
              })}
              {onPlan.map((sc) => {
                const spot = sc.config.spot!;
                const box: Box = { id: sc.id, x: spot.x, y: spot.y, w: SCREEN_SIZE, h: SCREEN_SIZE };
                const at = drag?.id === sc.id ? drag : box;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    className="bo-floor__mark bo-floor__mark--screen"
                    aria-pressed={screenId === sc.id}
                    aria-label={t("kitchenPlan.screenLabel", { name: sc.name })}
                    style={{ left: `${at.x / 10}%`, top: `${at.y / 10}%`, width: `${SCREEN_SIZE / 10}%`, height: `${SCREEN_SIZE / 10}%` }}
                    {...pointerProps(box, () => pick({ screen: sc.id }), moveScreen)}
                  >
                    <span className="bo-floor__name">{sc.name}</span>
                  </button>
                );
              })}
              {anchors.handles(wall)}
            </div>
            <p className="fc-line__sub">
              {t("kitchenPlan.summary", {
                stations: plan.marks.filter((m) => m.kind === "station").length,
                places: plan.marks.filter((m) => m.kind === "storage").length,
              })}
            </p>

            {screen && canWrite ? (
              <Actions>
                <Button
                  variant="secondary"
                  onClick={() =>
                    void change(async () => {
                      await api(`/kitchen/screens/${screen.id}/spot`, { method: "PUT", body: { x: null, y: null } });
                      pick({});
                      return t("kitchenPlan.screenTaken", { name: screen.name });
                    })
                  }
                >
                  {t("kitchenPlan.screenTakeOff", { name: screen.name })}
                </Button>
              </Actions>
            ) : null}
            {mark && canWrite ? <MarkForm key={`${mark.id}-${reload}`} mark={mark} change={change} close={() => pick({})} /> : null}
            <Unplaced siteId={site.id} list={plan.unplaced} canWrite={canWrite} change={change} />
            <ScreensToPlace list={offPlan} canWrite={canWrite} change={change} />
            <Walls
              siteId={site.id}
              room="kitchen"
              walls={plan.walls}
              canWrite={canWrite}
              selected={wall}
              anchor={anchors.anchor}
              change={change}
              pick={(id) => pick(id ? { wall: id } : {})}
              pickAnchor={anchors.setAnchor}
              reshape={(pts, said) => (wall && pts ? reshape(wall.id, pts, said) : Promise.resolve())}
            />
            {canWrite ? (
              <PhotoDraft
                siteId={site.id}
                room="kitchen"
                hasDrawing={plan.walls.length > 0 || plan.items.some((i) => i.kind === "door" || i.kind === "window")}
                onKept={(m) => void change(async () => m)}
              />
            ) : null}
            <Furniture
              siteId={site.id}
              room="kitchen"
              items={plan.items}
              selected={item}
              canWrite={canWrite}
              change={change}
              pick={(id) => pick(id ? { item: id } : {})}
            />
          </>
        );
      }}
    </RecordGate>
  );
}

/** Stations and stock locations that are not on the plan yet, one button each. */
function Unplaced({ siteId, list, canWrite, change }: { siteId: string; list: Unplaced[]; canWrite: boolean; change: Change }) {
  const place = (u: Unplaced) =>
    change(async () => {
      await api("/kitchen/floor/marks", {
        method: "POST",
        body: { siteId, ...(u.kind === "station" ? { stationId: u.id } : { locationId: u.id }) },
      });
      return t("kitchenPlan.placed", { name: u.name });
    });
  return (
    <section>
      <h2>{t("kitchenPlan.toPlace")}</h2>
      {list.length === 0 ? (
        <p className="fc-line__sub">{t("kitchenPlan.allPlaced")}</p>
      ) : (
        <p className="fc-line__sub">{t("kitchenPlan.toPlaceHint")}</p>
      )}
      <div className="fc-chips">
        {list.map((u) => (
          <button key={`${u.kind}-${u.id}`} type="button" className="fc-chip" disabled={!canWrite} onClick={() => void place(u)}>
            {u.kind === "station" ? t("kitchenPlan.placeStation", { name: u.name }) : t("kitchenPlan.placeStorage", { name: u.name })}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Paired screens of the site that are not on the plan yet, one button each. */
function ScreensToPlace({ list, canWrite, change }: { list: ScreenSpot[]; canWrite: boolean; change: Change }) {
  if (list.length === 0) return null;
  const place = (sc: ScreenSpot) =>
    change(async () => {
      await api(`/kitchen/screens/${sc.id}/spot`, { method: "PUT", body: { x: 475, y: 475 } });
      return t("kitchenPlan.screenPlaced", { name: sc.name });
    });
  return (
    <section>
      <h2>{t("kitchenPlan.screensToPlace")}</h2>
      <p className="fc-line__sub">{t("kitchenPlan.screensHint")}</p>
      <div className="fc-chips">
        {list.map((sc) => (
          <button key={sc.id} type="button" className="fc-chip" disabled={!canWrite} onClick={() => void place(sc)}>
            {t("kitchenPlan.placeScreen", { name: sc.name })}
          </button>
        ))}
      </div>
    </section>
  );
}

function MarkForm({ mark, change, close }: { mark: Mark; change: Change; close: () => void }) {
  const [width, setWidth] = useState(String(Math.round(mark.w / 10)));
  const [height, setHeight] = useState(String(Math.round(mark.h / 10)));
  const [turn, setTurn] = useState(String(mark.rotation));
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const w = clamp(Math.round((Number(width) || 0) * 10), 20, 1000);
      const h = clamp(Math.round((Number(height) || 0) * 10), 20, 1000);
      await api(`/kitchen/floor/marks/${mark.id}`, {
        method: "PATCH",
        body: {
          w,
          h,
          rotation: ((Math.round(Number(turn) || 0) % 360) + 360) % 360,
          x: clamp(mark.x, 0, 1000 - w),
          y: clamp(mark.y, 0, 1000 - h),
        },
      });
      await change(async () => t("kitchenPlan.saved", { name: mark.name }));
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <form className="bo-screen" onSubmit={(e) => void save(e)}>
      <h3>{mark.name}</h3>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      <p className="fc-line__sub">{t("kitchenPlan.markHint")}</p>
      <TextField
        label={t("kitchenPlan.width")}
        type="number"
        inputMode="numeric"
        value={width}
        onChange={setWidth}
        hint={t("kitchenPlan.sizeHint")}
      />
      <TextField label={t("kitchenPlan.height")} type="number" inputMode="numeric" value={height} onChange={setHeight} />
      <TextField
        label={t("kitchenPlan.turn")}
        type="number"
        inputMode="numeric"
        value={turn}
        onChange={setTurn}
        hint={t("kitchenPlan.turnHint")}
      />
      <Actions>
        <Button type="submit">{t("kitchenPlan.save")}</Button>
        <Button variant="secondary" onClick={close}>
          {t("kitchenPlan.close")}
        </Button>
      </Actions>
      {removing ? (
        <Actions>
          <Button
            onClick={() =>
              void change(async () => {
                await api(`/kitchen/floor/marks/${mark.id}`, { method: "DELETE" });
                close();
                return t("kitchenPlan.taken", { name: mark.name });
              })
            }
          >
            {t("kitchenPlan.takeOffSure", { name: mark.name })}
          </Button>
          <Button variant="secondary" onClick={() => setRemoving(false)}>
            {t("kitchenPlan.cancel")}
          </Button>
        </Actions>
      ) : (
        <Actions>
          <Button variant="secondary" onClick={() => setRemoving(true)}>
            {t("kitchenPlan.takeOff")}
          </Button>
        </Actions>
      )}
    </form>
  );
}
