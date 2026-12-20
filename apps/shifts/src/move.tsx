import { useEffect, useRef } from "react";
import { Actions, Button, plansForPositions, serverText, textsOf } from "@foodcost/ui";
import { api, type Person } from "./api.ts";
import { addDays, dayName } from "./days.ts";
import type { Shift, View } from "./roster.ts";
import type { Finding } from "./screens/Checks.tsx";
import en from "./locales/en/move.json";

const t = textsOf("shifts", en);

/*
 * Moving a shift on the roster by hand: to another day, or to another person (ADR 0019, "Moving a shift by hand").
 * One handle does it three ways. Dragged with a mouse or a finger it follows the pointer and is let go over a day or
 * a name; tapped, clicked or pressed with Enter or Space it is "picked up", and every place it can go is a button.
 * Either way the change is the same save as the shift form's, so the server refuses and checks exactly as it does there.
 * The roster fetches this file after it is drawn: it is not part of the app's first script.
 */

/** Where a shift can be let go: a day, or a person (null is nobody: an open shift). */
export type Drop = { kind: "day"; day: string } | { kind: "person"; staffId: string | null };
export interface Change {
  day?: string;
  staffId?: string | null;
}

export const dropKey = (d: Drop): string => (d.kind === "day" ? `day:${d.day}` : `person:${d.staffId ?? ""}`);
export function dropOf(key: string | null | undefined): Drop | null {
  if (!key) return null;
  if (key.startsWith("day:") && /^\d{4}-\d{2}-\d{2}$/.test(key.slice(4))) return { kind: "day", day: key.slice(4) };
  if (key.startsWith("person:")) return { kind: "person", staffId: key.slice(7) || null };
  return null;
}
/** What letting go there changes about the shift, and what puts it back. Null when it is where it already was. */
export function changeOf(shift: Pick<Shift, "day" | "staffId">, drop: Drop): { change: Change; back: Change } | null {
  if (drop.kind === "day") return drop.day === shift.day ? null : { change: { day: drop.day }, back: { day: shift.day } };
  return drop.staffId === shift.staffId ? null : { change: { staffId: drop.staffId }, back: { staffId: shift.staffId } };
}
/** The place under a point of the screen, if it is one a shift can go to. */
export function dropAt(x: number, y: number): string | null {
  // Not every browser (or test) can say what is under a point: then there is no place, and nothing moves.
  if (typeof document.elementFromPoint !== "function") return null;
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;
}

/** A pointer has to travel this far before it is a drag and not a shaky tap. */
const SLOP = 8;
/** Near the top or bottom edge the page scrolls under a dragged shift. */
const EDGE = 72;
const STEP = 14;

export interface DragEvents {
  /** The pointer left its place: the shift is being dragged. */
  start: () => void;
  /** The place under the pointer now, or null. */
  over: (key: string | null) => void;
  /** Let go over a place, or over none. */
  drop: (key: string | null) => void;
}

/**
 * The grip next to a shift. `onPick` is the tap, click or key press; `drag` is told about a drag. The button keeps the
 * pointer while it is down, so a finger that starts on it moves the shift and not the page.
 */
export function MoveHandle({
  id,
  who,
  times,
  picked,
  onPick,
  drag,
}: {
  id: string;
  /** Who has the shift, as the roster names them. */
  who: string;
  times: string;
  picked: boolean;
  onPick: () => void;
  drag: DragEvents;
}) {
  const down = useRef<{ x: number; y: number; pointer: number; dragging: boolean } | null>(null);
  const last = useRef({ x: 0, y: 0 });
  const timer = useRef<number | null>(null);
  // The click that a browser sends after a drag is not a pick-up.
  const swallow = useRef(false);
  const events = useRef(drag);
  events.current = drag;

  function stopScrolling() {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    document.documentElement.classList.remove("sh-dragging");
  }
  useEffect(() => stopScrolling, []);

  function begin() {
    document.documentElement.classList.add("sh-dragging");
    timer.current = window.setInterval(() => {
      const { x, y } = last.current;
      const by = y < EDGE ? -STEP : y > window.innerHeight - EDGE ? STEP : 0;
      if (by === 0) return;
      window.scrollBy(0, by);
      // What is under a still finger changes while the page moves.
      events.current.over(dropAt(x, y));
    }, 16);
    events.current.start();
  }

  return (
    <button
      type="button"
      className={picked ? "sh-grip sh-grip--picked sh-noprint" : "sh-grip sh-noprint"}
      aria-label={t("move.move", { shift: t("move.shiftOf", { times, who }) })}
      aria-pressed={picked}
      data-move={id}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        down.current = { x: e.clientX, y: e.clientY, pointer: e.pointerId, dragging: false };
        swallow.current = false;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Without capture a slow drag still works; a fast one may lose the pointer and is then dropped nowhere.
        }
      }}
      onPointerMove={(e) => {
        const at = down.current;
        if (!at || e.pointerId !== at.pointer) return;
        last.current = { x: e.clientX, y: e.clientY };
        if (!at.dragging) {
          if (Math.hypot(e.clientX - at.x, e.clientY - at.y) < SLOP) return;
          at.dragging = true;
          begin();
        }
        drag.over(dropAt(e.clientX, e.clientY));
      }}
      onPointerUp={(e) => {
        const at = down.current;
        down.current = null;
        if (!at?.dragging) return;
        stopScrolling();
        swallow.current = true;
        drag.drop(dropAt(e.clientX, e.clientY));
      }}
      onPointerCancel={() => {
        const at = down.current;
        down.current = null;
        if (!at?.dragging) return;
        stopScrolling();
        drag.drop(null);
      }}
      onClick={() => {
        if (swallow.current) {
          swallow.current = false;
          return;
        }
        onPick();
      }}
    >
      <span className="sh-grip__dots" aria-hidden="true" />
    </button>
  );
}

/** The shift that is held, and whether it is being dragged. */
export interface Moving {
  shift: Shift;
  dragged: boolean;
}
type Who = (staffId: string | null) => string;
const timesOf = (s: Shift) => `${s.start}–${s.end}`;
const nameOf = (s: Shift, who: Who) => t("move.shiftOf", { times: timesOf(s), who: who(s.staffId) });

/** A place a shift can go, as a button: pressed when the shift was picked up, let go over when it is dragged. */
function Place({
  drop,
  label,
  name,
  over,
  busy,
  onDrop,
}: {
  drop: Drop;
  label: string;
  name?: string;
  over: string | null;
  busy: boolean;
  onDrop: (drop: Drop) => void;
}) {
  const key = dropKey(drop);
  return (
    <button
      type="button"
      className={over === key ? "sh-place sh-place--over" : "sh-place"}
      data-drop={key}
      aria-label={name}
      disabled={busy}
      onClick={() => onDrop(drop)}
    >
      {label}
    </button>
  );
}
interface Places {
  moving: Moving;
  over: string | null;
  busy: boolean;
  onDrop: (drop: Drop) => void;
  onCancel: () => void;
}

/** What a day shows in the place of "Add a shift" while a shift is held, so nothing on the screen jumps. */
export function DayPlace({ day, moving, over, busy, onDrop, onCancel }: Places & { day: string }) {
  return day === moving.shift.day ? (
    <button type="button" className="sh-place sh-place--stay" onClick={onCancel}>
      {t("move.leaveItHere")}
    </button>
  ) : (
    <Place
      drop={{ kind: "day", day }}
      label={t("move.moveHere")}
      name={t("move.moveToDay", { day: dayName(day) })}
      over={over}
      busy={busy}
      onDrop={onDrop}
    />
  );
}

/** The bar that stays in sight while a shift is held: who can take it, and the way out. */
export function MoveBar({
  moving,
  over,
  busy,
  onDrop,
  onCancel,
  view,
  role,
  people,
  who,
}: Places & { view: View; role: string; people: Person[]; who: Who }) {
  const { shift } = moving;
  // The people this planner plans, without whoever has it now; the server checks again.
  const takers = people
    .filter((p) => !p.archived && p.id !== shift.staffId && plansForPositions(role, p.positionIds ?? []))
    .sort((a, b) => a.name.localeCompare(b.name));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);
  const place = { over, busy, onDrop };
  return (
    <section className="sh-movebar sh-noprint" aria-label={t("move.movingAShift")}>
      <p className="sh-movebar__what" role="status">
        {t(moving.dragged ? "move.movingDragged" : view === "day" ? "move.movingDay" : "move.moving", { shift: nameOf(shift, who) })}
      </p>
      <div className="sh-movebar__places">
        {view === "day"
          ? [-1, 1].map((by) => {
              const d = addDays(shift.day, by);
              return (
                <Place
                  key={d}
                  drop={{ kind: "day", day: d }}
                  label={dayName(d)}
                  name={t("move.moveToDay", { day: dayName(d) })}
                  {...place}
                />
              );
            })
          : null}
        {takers.map((p) => (
          <Place key={p.id} drop={{ kind: "person", staffId: p.id }} label={p.name} name={t("move.giveTo", { name: p.name })} {...place} />
        ))}
        {shift.staffId !== null ? <Place drop={{ kind: "person", staffId: null }} label={t("move.nobodyYet")} {...place} /> : null}
        <button type="button" className="sh-place sh-place--stay" onClick={onCancel}>
          {t("move.cancelMove")}
        </button>
      </div>
    </section>
  );
}

export function UndoMove({ busy, onUndo }: { busy: boolean; onUndo: () => void }) {
  return (
    <Actions>
      <Button variant="secondary" disabled={busy} onClick={onUndo}>
        {t("move.undoMove")}
      </Button>
    </Actions>
  );
}

/**
 * Puts a shift on another day or gives it to someone else: the shift form's own save for this one shift, so two
 * shifts at once and approved days off refuse it there. Answers what to tell the planner: where it went, and what
 * the checks say about it now. The publish still stops on a block.
 */
export async function sendMove(shift: Shift, change: Change, who: Who): Promise<string> {
  await api(`/kitchen/shifts/${shift.id}`, { method: "PUT", body: change });
  const { day: toDay, staffId: toStaff } = { day: shift.day, staffId: shift.staffId, ...change };
  const lines = [
    change.day !== undefined
      ? t("move.movedToDay", { shift: nameOf(shift, who), day: dayName(toDay) })
      : toStaff === null
        ? t("move.madeOpen", { shift: nameOf(shift, who) })
        : t("move.givenTo", { times: timesOf(shift), day: dayName(toDay), name: who(toStaff) }),
  ];
  if (shift.seriesId) lines.push(t("move.leftRepeat"));
  if (toStaff !== null) {
    // A check that can't be asked changes nothing about the move: the publish asks again.
    const found = await api<{ findings: Finding[] }>(
      `/kitchen/roster/checks?from=${toDay}&to=${toDay}&siteId=${encodeURIComponent(shift.siteId)}`,
    ).then(
      (r) => r.findings.filter((f) => f.shiftId === shift.id && !f.overridden),
      () => [],
    );
    for (const f of found)
      lines.push(t(f.level === "block" ? "move.moveBlocked" : "move.moveWarned", { message: serverText(f.message, f.say) }));
  }
  return lines.join(" ");
}
/** Sends the old day or person again. */
export async function sendBack(id: string, back: Change): Promise<string> {
  await api(`/kitchen/shifts/${id}`, { method: "PUT", body: back });
  return t("move.moveUndone");
}
