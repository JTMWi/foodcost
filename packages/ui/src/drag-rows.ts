import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { dropPlace } from "./home-blocks";

/**
 * Rows of a list that a person puts in order by hand, the way Arrange Home does it (ADR 0032): a grip in front of each row that is
 * dragged with a finger or a mouse (a line shows where the row will land and it moves when let go), or picked up with Space or Enter,
 * moved with the arrow keys, put down with Space or Enter and put back with Escape. It has no words of its own: the caller draws the
 * grip (class `fc-arrange__grip`, label from its own texts), the rows (`fc-arrange__row`) and says what happened through `announce`.
 */

/** A pointer has to travel this far before it is a drag and not a shaky tap. */
const SLOP = 8;
/** Near the top or bottom edge the page scrolls under a dragged row. */
const EDGE = 72;
const STEP = 14;

/** The list with `id` moved to place `to` (from 0). A place outside the list leaves it as it is. */
export function movedTo<T>(list: readonly T[], id: T, to: number): T[] {
  const from = list.indexOf(id);
  if (from < 0 || to < 0 || to >= list.length || from === to) return [...list];
  const next = list.filter((x) => x !== id);
  next.splice(to, 0, id);
  return next;
}

export function useDragRows(
  ids: readonly string[],
  onChange: (ids: string[]) => void,
  announce?: (kind: "moved" | "pickedUp" | "putDown" | "putBack", id: string, place: number) => void,
) {
  const [picked, setPicked] = useState<{ id: string; before: string[] } | null>(null);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  const grips = useRef(new Map<string, HTMLButtonElement>());
  const down = useRef<{ id: string; y: number; pointer: number; dragging: boolean } | null>(null);
  const lastY = useRef(0);
  const scrolling = useRef<number | null>(null);
  const refocus = useRef<string | null>(null);

  // A row that moved keeps the focus on its grip, so several presses in a row work.
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    grips.current.get(id)?.focus();
  });
  const stopScrolling = () => {
    if (scrolling.current !== null) window.clearInterval(scrolling.current);
    scrolling.current = null;
  };
  useEffect(() => stopScrolling, []);

  const landing = (id: string, y: number) =>
    dropPlace(
      ids.map((row) => {
        const box = rows.current.get(row)?.getBoundingClientRect();
        return box ? box.top + box.height / 2 : 0;
      }),
      ids.indexOf(id),
      y,
    );
  const put = (id: string, to: number) => {
    refocus.current = id;
    onChange(movedTo(ids, id, to));
    announce?.("moved", id, to + 1);
  };
  const endDrag = (id: string, y: number | null) => {
    stopScrolling();
    setDrag(null);
    if (y === null) return;
    const to = landing(id, y);
    if (to !== ids.indexOf(id)) put(id, to);
  };
  const key = (id: string, k: string): boolean => {
    if (k === " " || k === "Enter") {
      if (picked?.id === id) {
        setPicked(null);
        announce?.("putDown", id, ids.indexOf(id) + 1);
      } else {
        setPicked({ id, before: [...ids] });
        announce?.("pickedUp", id, ids.indexOf(id) + 1);
      }
      return true;
    }
    if (picked?.id !== id) return false;
    if (k === "Escape") {
      refocus.current = id;
      onChange(picked.before);
      setPicked(null);
      announce?.("putBack", id, picked.before.indexOf(id) + 1);
      return true;
    }
    if (k === "ArrowUp" || k === "ArrowDown") {
      const to = ids.indexOf(id) + (k === "ArrowUp" ? -1 : 1);
      if (to >= 0 && to < ids.length) put(id, to);
      return true;
    }
    return false;
  };

  return {
    /** What the row's element takes: its `ref` and the classes that show a lifted row and where a dragged one lands. */
    row(id: string) {
      const at = ids.indexOf(id);
      const over =
        drag && drag.id !== id && drag.to === at && drag.to !== ids.indexOf(drag.id)
          ? drag.to < ids.indexOf(drag.id)
            ? "fc-arrange__row--before"
            : "fc-arrange__row--after"
          : "";
      return {
        ref: (el: HTMLElement | null) => void (el ? rows.current.set(id, el) : rows.current.delete(id)),
        className: ["fc-arrange__row", picked?.id === id || drag?.id === id ? "fc-arrange__row--lifted" : "", over]
          .filter(Boolean)
          .join(" "),
      };
    },
    /** What the grip button takes. */
    grip(id: string) {
      return {
        ref: (el: HTMLButtonElement | null) => void (el ? grips.current.set(id, el) : grips.current.delete(id)),
        "aria-pressed": picked?.id === id,
        onKeyDown: (e: KeyboardEvent) => {
          if (key(id, e.key)) e.preventDefault();
        },
        onBlur: () => {
          // Focus that leaves a picked-up row puts it down where it is; a move takes the focus back at once.
          if (picked?.id === id && refocus.current !== id) setPicked(null);
        },
        onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
          if (e.button !== 0 || !e.isPrimary) return;
          down.current = { id, y: e.clientY, pointer: e.pointerId, dragging: false };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Without capture a slow drag still works.
          }
        },
        onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
          const start = down.current;
          if (!start || e.pointerId !== start.pointer) return;
          lastY.current = e.clientY;
          if (!start.dragging) {
            if (Math.abs(e.clientY - start.y) < SLOP) return;
            start.dragging = true;
            setPicked(null);
            scrolling.current = window.setInterval(() => {
              const y = lastY.current;
              const by = y < EDGE ? -STEP : y > window.innerHeight - EDGE ? STEP : 0;
              if (by === 0) return;
              window.scrollBy(0, by);
              setDrag({ id, to: landing(id, y) });
            }, 16);
          }
          setDrag({ id, to: landing(id, e.clientY) });
        },
        onPointerUp: (e: PointerEvent<HTMLButtonElement>) => {
          const start = down.current;
          down.current = null;
          if (start?.dragging) endDrag(id, e.clientY);
        },
        onPointerCancel: () => {
          const start = down.current;
          down.current = null;
          if (start?.dragging) endDrag(id, null);
        },
      };
    },
  };
}
