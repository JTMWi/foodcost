import { useEffect, useRef, useState } from "react";
import { Notice } from "../components";
import { arrangedOrder, dropPlace, placeBlock, type HomeBlockId, type HomeLayout } from "../home-blocks";
import { textsOf } from "../i18n";
import en from "./locales/en/arrange.json";

// The words of arranging are a part of their own, fetched with this screen: the shared words are in the first script of
// every app, the TV screens included, and nobody arranges Home there.
const t = textsOf("ui-arrange", en);

/** What each block is called while arranging. */
export function blockName(id: HomeBlockId): string {
  switch (id) {
    case "next-shift":
      return t("arrange.blockNextShift");
    case "clock":
      return t("arrange.blockClock");
    case "hours":
      return t("arrange.blockHours");
    case "student":
      return t("arrange.blockStudent");
    case "extra-days":
      return t("arrange.blockExtraDays");
    case "tasks":
      return t("arrange.blockTasks");
    case "who-is-in":
      return t("arrange.blockWhoIsIn");
    case "answers":
      return t("arrange.blockAnswers");
    case "due":
      return t("arrange.blockDue");
    case "low-stock":
      return t("arrange.blockLowStock");
    case "orders":
      return t("arrange.blockOrders");
    case "sold":
      return t("arrange.blockSold");
    case "supplier-prices":
      return t("arrange.blockSupplierPrices");
    case "quotes":
      return t("arrange.blockQuotes");
    case "temperatures":
      return t("arrange.blockTemperatures");
  }
}

/**
 * Home while a person arranges it (ADR 0032, "Blocks a person can arrange"): every block they have, by name, with "Earlier" and
 * "Later", and a box to show or hide it. Nothing is saved until Done. A block they do not have here (another app's, or one their
 * permissions do not give) is not listed and keeps its place. Everything can be done with single taps and from the keyboard.
 *
 * The grip in front of a row moves it two more ways. Dragged with a finger or a mouse, a line shows where the block will land and
 * it moves when let go (the rows stay where they are until then, so the grip keeps the pointer). With the keyboard, Space or Enter
 * picks the block up, the arrow keys move it, Space or Enter puts it down and Escape puts it back.
 */

/** A pointer has to travel this far before it is a drag and not a shaky tap. */
const SLOP = 8;
/** Near the top or bottom edge the page scrolls under a dragged block. */
const EDGE = 72;
const STEP = 14;
export default function ArrangeHome({
  layout,
  listed,
  empty,
  save,
  onClose,
}: {
  layout: HomeLayout | null;
  /** The blocks this person has in this app. */
  listed: readonly HomeBlockId[];
  /** The ones among them with nothing to show right now. */
  empty: readonly HomeBlockId[];
  /** Saves the layout, or with null goes back to the standard order. */
  save: (layout: HomeLayout | null) => Promise<void>;
  onClose: () => void;
}) {
  const [order, setOrder] = useState(() => arrangedOrder(layout));
  const [hidden, setHidden] = useState<HomeBlockId[]>(() => layout?.hidden ?? []);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sure, setSure] = useState(false);
  // The button that was pressed keeps the focus after its block moved, so several presses in a row work.
  const focus = useRef<{ id: HomeBlockId; way: "earlier" | "later" | "grip" } | null>(null);
  // A block picked up with the keyboard, and the order to go back to on Escape.
  const [picked, setPicked] = useState<{ id: HomeBlockId; before: HomeBlockId[] } | null>(null);
  // A block being dragged, and the place it would land now.
  const [drag, setDrag] = useState<{ id: HomeBlockId; to: number } | null>(null);
  const items = useRef(new Map<HomeBlockId, HTMLLIElement>());
  const down = useRef<{ id: HomeBlockId; y: number; pointer: number; dragging: boolean } | null>(null);
  const lastY = useRef(0);
  const scrolling = useRef<number | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const rows = order.filter((id) => listed.includes(id));

  useEffect(() => {
    const want = focus.current;
    if (!want) return;
    focus.current = null;
    if (want.way === "grip") return void buttons.current.get(`${want.id}:grip`)?.focus();
    const at = rows.indexOf(want.id);
    // At the top there is no "Earlier" left to press, at the bottom no "Later": the other one takes the focus.
    const way = want.way === "earlier" && at === 0 ? "later" : want.way === "later" && at === rows.length - 1 ? "earlier" : want.way;
    buttons.current.get(`${want.id}:${way}`)?.focus();
  });

  const move = (id: HomeBlockId, way: "earlier" | "later") => {
    const to = rows.indexOf(id) + (way === "earlier" ? -1 : 1);
    if (to < 0 || to >= rows.length) return;
    focus.current = { id, way };
    setOrder(placeBlock(order, id, to, listed));
    setSaid(t("arrange.place", { name: blockName(id), place: to + 1, count: rows.length }));
  };
  const place = (id: HomeBlockId) => ({ name: blockName(id), place: rows.indexOf(id) + 1, count: rows.length });

  /** The keys of a grip: pick up, move, put down, put back. */
  const gripKey = (id: HomeBlockId, key: string): boolean => {
    if (key === " " || key === "Enter") {
      if (picked?.id === id) {
        setPicked(null);
        setSaid(t("arrange.putDown", place(id)));
      } else {
        setPicked({ id, before: order });
        setSaid(t("arrange.pickedUp", { name: blockName(id) }));
      }
      return true;
    }
    if (picked?.id !== id) return false;
    if (key === "Escape") {
      setOrder(picked.before);
      setPicked(null);
      focus.current = { id, way: "grip" };
      setSaid(t("arrange.putBack", { name: blockName(id) }));
      return true;
    }
    if (key === "ArrowUp" || key === "ArrowDown") {
      const to = rows.indexOf(id) + (key === "ArrowUp" ? -1 : 1);
      if (to >= 0 && to < rows.length) {
        focus.current = { id, way: "grip" };
        setOrder(placeBlock(order, id, to, listed));
        setSaid(t("arrange.place", { name: blockName(id), place: to + 1, count: rows.length }));
      }
      return true;
    }
    return false;
  };

  /** The place a block dragged to height `y` would land. */
  const landing = (id: HomeBlockId, y: number) => {
    const middles = rows.map((row) => {
      const box = items.current.get(row)?.getBoundingClientRect();
      return box ? box.top + box.height / 2 : 0;
    });
    return dropPlace(middles, rows.indexOf(id), y);
  };
  const stopScrolling = () => {
    if (scrolling.current !== null) window.clearInterval(scrolling.current);
    scrolling.current = null;
  };
  useEffect(() => stopScrolling, []);
  const endDrag = (id: HomeBlockId, y: number | null) => {
    stopScrolling();
    setDrag(null);
    if (y === null) return;
    const to = landing(id, y);
    if (to === rows.indexOf(id)) return;
    focus.current = { id, way: "grip" };
    setOrder(placeBlock(order, id, to, listed));
    setSaid(t("arrange.place", { name: blockName(id), place: to + 1, count: rows.length }));
  };

  const send = async (next: HomeLayout | null) => {
    setBusy(true);
    setFailed(false);
    try {
      await save(next);
      onClose();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <section className="fc-arrange" aria-label={t("arrange.title")}>
      <h2 className="fc-h2">{t("arrange.title")}</h2>
      <p className="fc-lead">{t("arrange.lead")}</p>
      <ol className="fc-arrange__list">
        {rows.map((id, at) => {
          const name = blockName(id);
          const off = hidden.includes(id);
          return (
            <li
              key={id}
              ref={(el) => void (el ? items.current.set(id, el) : items.current.delete(id))}
              className={[
                "fc-arrange__row",
                off ? "fc-arrange__row--off" : "",
                picked?.id === id || drag?.id === id ? "fc-arrange__row--lifted" : "",
                drag && drag.id !== id && drag.to !== rows.indexOf(drag.id) && drag.to === at
                  ? drag.to < rows.indexOf(drag.id)
                    ? "fc-arrange__row--before"
                    : "fc-arrange__row--after"
                  : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <button
                type="button"
                className="fc-arrange__grip"
                aria-label={t("arrange.gripNamed", { name })}
                aria-pressed={picked?.id === id}
                ref={(el) => void (el ? buttons.current.set(`${id}:grip`, el) : buttons.current.delete(`${id}:grip`))}
                onKeyDown={(e) => {
                  if (gripKey(id, e.key)) e.preventDefault();
                }}
                onBlur={() => {
                  // Focus that leaves a picked-up block puts it down where it is; a move takes the focus back at once.
                  if (picked?.id === id && !focus.current) setPicked(null);
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !e.isPrimary) return;
                  down.current = { id, y: e.clientY, pointer: e.pointerId, dragging: false };
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Without capture a slow drag still works.
                  }
                }}
                onPointerMove={(e) => {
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
                }}
                onPointerUp={(e) => {
                  const start = down.current;
                  down.current = null;
                  if (start?.dragging) endDrag(id, e.clientY);
                }}
                onPointerCancel={() => {
                  const start = down.current;
                  down.current = null;
                  if (start?.dragging) endDrag(id, null);
                }}
              >
                <span className="fc-arrange__dots" aria-hidden="true" />
              </button>
              <span className="fc-arrange__name">
                {name}
                {off ? (
                  <span className="fc-line__sub">{t("arrange.hidden")}</span>
                ) : empty.includes(id) ? (
                  <span className="fc-line__sub">{t("arrange.empty")}</span>
                ) : null}
              </span>
              <span className="fc-arrange__controls">
                <label className="fc-arrange__show">
                  <input
                    type="checkbox"
                    checked={!off}
                    aria-label={t("arrange.showNamed", { name })}
                    onChange={(e) => setHidden(e.target.checked ? hidden.filter((h) => h !== id) : [...hidden, id])}
                  />
                  <span aria-hidden="true">{t("arrange.show")}</span>
                </label>
                <button
                  type="button"
                  className="fc-arrange__move"
                  aria-label={t("arrange.earlierNamed", { name })}
                  disabled={at === 0}
                  ref={(el) => void (el ? buttons.current.set(`${id}:earlier`, el) : buttons.current.delete(`${id}:earlier`))}
                  onClick={() => move(id, "earlier")}
                >
                  {t("arrange.earlier")}
                </button>
                <button
                  type="button"
                  className="fc-arrange__move"
                  aria-label={t("arrange.laterNamed", { name })}
                  disabled={at === rows.length - 1}
                  ref={(el) => void (el ? buttons.current.set(`${id}:later`, el) : buttons.current.delete(`${id}:later`))}
                  onClick={() => move(id, "later")}
                >
                  {t("arrange.later")}
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="fc-arrange__said" role="status" aria-live="polite">
        {said}
      </p>
      {failed ? <Notice tone="error">{t("arrange.notSaved")}</Notice> : null}
      <div className="fc-arrange__actions">
        <button type="button" className="fc-button" disabled={busy} onClick={() => void send({ order, hidden })}>
          {t("arrange.done")}
        </button>
        <button type="button" className="fc-button fc-button--secondary" disabled={busy} onClick={onClose}>
          {t("arrange.cancel")}
        </button>
        <button
          type="button"
          className="fc-button fc-button--secondary"
          disabled={busy}
          onClick={() => (sure ? void send(null) : setSure(true))}
        >
          {sure ? t("arrange.resetAgain") : t("arrange.reset")}
        </button>
      </div>
    </section>
  );
}
