import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { textsOf, dateLocale } from "@foodcost/ui";
import type { Config } from "../api.ts";
import { alarm, soundReady, unlockSound } from "./alarm.ts";
import { useAnswer, useClock } from "./poll.ts";
import { ModeToggle } from "./ModeToggle.tsx";
import en from "../locales/en/kitchen.json";

const t = textsOf("screen", en);

// The tasks page (list, one task opened, ticking) is fetched when a screen shows tasks; an orders-only screen never loads it.
const Tasks = lazy(() => import("./Tasks.tsx").then((m) => ({ default: m.Tasks })));

// So is the orders page (open orders, accept and done, the history behind a button).
const lookOf = (config: Record<string, unknown>) => ({
  othersLine: config.othersLine !== false,
  timerNumbers: config.timerNumbers !== false,
});
const Orders = lazy(() => import("./Orders.tsx").then((m) => ({ default: m.Orders })));

type Page = "orders" | "tasks";
const showsOf = (config: Config): Page | "both" =>
  config.config.shows === "orders" || config.config.shows === "tasks" ? config.config.shows : "both";

/**
 * While the tasks are open on a screen that shows both: asks for the orders now and then and says how many came in since it started
 * looking. The first answer is what was already there, so it counts nothing.
 */
function useNewOrders(watching: boolean): number {
  const tickets = useAnswer<{ orders: { id: string; lines: { id: string }[] }[] }>(watching ? "/tickets" : "", 10_000).data;
  const sold = useAnswer<{ orders: { id: string }[] }>(watching ? "/orders" : "", 10_000).data;
  const known = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    if (!watching) {
      known.current = null;
      setFresh(0);
    }
  }, [watching]);
  useEffect(() => {
    if (!watching || !tickets || !sold) return;
    // A dish that is marked done joins the sold list under the id of its line: that is no new order, so the lines are known too.
    const news = [...tickets.orders.map((o) => o.id), ...sold.orders.map((o) => o.id)];
    const ids = [...news, ...tickets.orders.flatMap((o) => o.lines.map((l) => l.id))];
    if (known.current) {
      const seen = known.current;
      const added = news.filter((id) => !seen.has(id)).length;
      if (added > 0) setFresh((n) => n + added);
    }
    known.current = new Set([...(known.current ?? []), ...ids]);
  }, [tickets, sold, watching]);
  return fresh;
}

/**
 * The kitchen display (ADR 0013): no prices, no totals, no payment. It shows orders, tasks, or both. With both, one page shows at a
 * time and a switch changes it; an order that comes in while the tasks are open flashes the screen and sounds an alarm, each of
 * which the back office can switch off.
 */
export function Kitchen({ config }: { config: Config }) {
  const shows = showsOf(config);
  const [chosen, setChosen] = useState<Page>("tasks");
  const page: Page = shows === "both" ? chosen : shows;
  const now = useClock();
  const flash = config.config.flash !== false;
  const sound = config.config.sound !== false;
  const volume = typeof config.config.volume === "number" ? config.config.volume : 60;
  const fresh = useNewOrders(shows === "both" && page === "tasks");
  const [ready, setReady] = useState(soundReady());

  // The first tap anywhere on the page is what lets a browser play the alarm later. It is taken at the click, not when the finger
  // goes down: the line that asks for the tap then leaves the page after the tap has reached what was tapped, not under it.
  useEffect(() => {
    if (shows !== "both" || !sound) return;
    const unlock = () => setReady(unlockSound());
    window.addEventListener("click", unlock);
    return () => window.removeEventListener("click", unlock);
  }, [shows, sound]);

  useEffect(() => {
    if (fresh > 0 && sound) alarm(volume);
  }, [fresh, sound, volume]);

  return (
    <main className={fresh > 0 && flash ? "sc sc--flash" : "sc"}>
      <header className="sc-head">
        <h1>{config.siteName || config.name}</h1>
        <ModeToggle />
        <span className="sc-time">{now.toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" })}</span>
      </header>
      {shows === "both" ? (
        <nav className="sc-tabs" aria-label={t("kitchen.switch")}>
          <button type="button" className="sc-button" aria-pressed={page === "orders"} onClick={() => setChosen("orders")}>
            {t("kitchen.orders")}
          </button>
          <button type="button" className="sc-button" aria-pressed={page === "tasks"} onClick={() => setChosen("tasks")}>
            {t("kitchen.tasks")}
          </button>
        </nav>
      ) : null}
      {fresh > 0 ? (
        <p className="sc-alert" role="alert">
          <span>{t("kitchen.newOrders", { count: fresh })}</span>
          <button type="button" className="sc-button" onClick={() => setChosen("orders")}>
            {t("kitchen.showOrders")}
          </button>
        </p>
      ) : null}
      {shows === "both" && sound && !ready ? <p className="sc-small">{t("kitchen.tapForSound")}</p> : null}
      <Suspense fallback={<p className="sc-small">{t("kitchen.loading")}</p>}>
        {page === "orders" ? <Orders look={lookOf(config.config)} /> : <Tasks />}
      </Suspense>
    </main>
  );
}
