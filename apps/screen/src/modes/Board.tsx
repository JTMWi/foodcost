import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BOARD_REGIONS, layPlaces, textsOf, useLiveTemplate, type GridWidth } from "@foodcost/ui";
import type { Config } from "../api.ts";
import { alarm, soundReady, unlockSound } from "./alarm.ts";
import { useAnswer } from "./poll.ts";
import en from "../locales/en/board.json";

const t = textsOf("screen", en);

type State = "received" | "preparing" | "ready";
interface BoardOrder {
  id: string;
  number: number | null;
  name: string | null;
  state: State;
  since: number;
  extraMinutes: number;
}
const COLUMNS: State[] = [...BOARD_REGIONS];
/** The device width the template's places are for: a TV or a big tablet is the desk, a tablet the middle, else a phone (as `Arranged` reads it). */
function widthNow(): GridWidth {
  if (typeof window === "undefined") return "desk";
  return window.innerWidth >= 1100 ? "desk" : window.innerWidth >= 700 ? "tablet" : "phone";
}
function useGridWidth(): GridWidth {
  const [width, setWidth] = useState<GridWidth>(widthNow);
  useEffect(() => {
    const on = () => setWidth(widthNow());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return width;
}
const heading = (state: State): string =>
  state === "received" ? t("board.received") : state === "preparing" ? t("board.preparing") : t("board.ready");

/**
 * The wait time screen (John, 1 Jan 2027, mode `board`): for guests, in three columns: order received, being prepared, ready for pickup. Only the
 * orders put on it are here, each as a first name or a number and nothing else: no dish, price or table. A sound plays when an order turns
 * ready (once a browser has had a tap). Nothing to touch.
 */
export function Board({ config }: { config: Config }) {
  const { data } = useAnswer<{ orders: BoardOrder[] }>("/board", 5_000);
  const orders = data?.orders ?? [];
  const showReceived = config.config.showReceived !== false;
  const sound = config.config.sound !== false;
  const volume = typeof config.config.volume === "number" ? config.config.volume : 60;
  const size = typeof config.config.textSize === "number" ? Math.min(3, Math.max(1, config.config.textSize)) : 2;
  const [ready, setReady] = useState(soundReady());

  useEffect(() => {
    if (!sound) return;
    const unlock = () => setReady(unlockSound());
    window.addEventListener("click", unlock);
    return () => window.removeEventListener("click", unlock);
  }, [sound]);

  // An order that was not ready and now is sounds once; what is ready when the page opens is not news.
  const readyBefore = useRef<Set<string> | null>(null);
  const readyNow = orders.filter((o) => o.state === "ready").map((o) => o.id);
  const key = readyNow.join(",");
  useEffect(() => {
    if (!data) return;
    const before = readyBefore.current;
    readyBefore.current = new Set(readyNow);
    if (before && sound && readyNow.some((id) => !before.has(id))) alarm(volume);
    // `key` stands for the list of ready orders.
  }, [data, key, sound, volume]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = COLUMNS.filter((c) => c !== "received" || showReceived);
  // Where the business's template puts the three columns at this width (ADR 0050, eighth step); none saved = the screen's own layout.
  const template = useLiveTemplate("customer");
  const width = useGridWidth();
  const places = template?.pages.board?.columns?.[width] ?? null;
  const grid = useRef<HTMLDivElement | null>(null);
  const columnEls = useRef<Partial<Record<State, HTMLElement | null>>>({});
  useLayoutEffect(() => {
    layPlaces(grid.current, columnEls.current, width, places, BOARD_REGIONS, "ready");
  }, [places, width, shown.length]);
  return (
    <main className={`sc sc-board sc-board--size-${size}`} aria-label={config.name}>
      <div ref={grid} className={`sc-board__columns sc-board__columns--${shown.length}${places ? " sc-board__columns--placed" : ""}`}>
        {shown.map((state) => {
          const here = orders.filter((o) => o.state === state).sort((a, b) => a.since - b.since);
          return (
            <section
              key={state}
              ref={(el) => {
                columnEls.current[state] = el;
              }}
              className={`sc-board__column sc-board__column--${state}${places ? " sc-board__column--placed" : ""}`}
              aria-labelledby={`board-${state}`}
            >
              <h2 id={`board-${state}`}>{heading(state)}</h2>
              {here.length ? (
                <ul className="sc-board__list">
                  {here.map((o) => (
                    <li key={o.id} className="sc-board__order">
                      <span className="sc-board__who">{o.name ?? (o.number != null ? t("board.number", { number: o.number }) : "")}</span>
                      {o.name && o.number != null ? (
                        <span className="sc-board__number">{t("board.number", { number: o.number })}</span>
                      ) : null}
                      {state !== "ready" && o.extraMinutes > 0 ? (
                        <span className="sc-board__note">{t("board.longer", { count: o.extraMinutes })}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="sc-small">{t("board.nothing")}</p>
              )}
            </section>
          );
        })}
      </div>
      {sound && !ready ? <p className="sc-small">{t("board.tapForSound")}</p> : null}
    </main>
  );
}
