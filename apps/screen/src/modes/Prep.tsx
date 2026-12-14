import { useEffect, useState, type ReactNode } from "react";
import { textsOf } from "@foodcost/ui";
import { ask, Refused, type Config } from "../api.ts";
import { OrderHistory } from "./OrderHistory.tsx";
import { useClock } from "./poll.ts";
import { Tasks } from "./Tasks.tsx";
import en from "../locales/en/prep.json";

const t = textsOf("screen", en);

type Part = "orders" | "tasks";
const untilOf = (config: Config): number | null => (typeof config.config.ordersUntil === "number" ? config.config.ordersUntil : null);

/**
 * The prep display: today's tasks, and never orders, until someone taps "Start receiving orders". Helping with orders is a temporary
 * thing for a backlog, so a bar that stays in view says until when and stops it with one tap, and the screen is a prep display again
 * by itself when the day ends. While it helps, the orders stand next to the tasks: the one that was tapped last takes most of the
 * screen and the other stays in view beside it. No prices, no totals (ADR 0013).
 */
export function Prep({ config, reload }: { config: Config; reload: () => void }) {
  const now = useClock();
  // What the last tap here answered, until the screen's settings say the same.
  const [told, setTold] = useState<{ until: number | null } | null>(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<Part>("orders");
  const saved = untilOf(config);
  useEffect(() => setTold(null), [saved]);
  const until = told ? told.until : saved;
  const receiving = until != null && until > now.getTime();

  async function set(on: boolean) {
    setBusy(true);
    setFailed("");
    try {
      const said = await ask<{ ordersUntil: number | null }>("/prep/orders", { method: "POST", body: { on } });
      setTold({ until: said.ordersUntil });
      if (on) setFocus("orders");
      reload();
    } catch (e) {
      setFailed(e instanceof Refused && e.message ? e.message : t("prep.failed"));
    } finally {
      setBusy(false);
    }
  }

  // Both lists stay where they are in the page when the focus moves, so neither starts again: only their size changes. A tap
  // anywhere on the small one brings it into focus instead of doing what was under the finger.
  const part = (name: Part, larger: string, content: ReactNode) => (
    <div
      className={focus === name ? "sc-prep__main" : "sc-prep__side"}
      onClickCapture={
        focus === name
          ? undefined
          : (e) => {
              e.stopPropagation();
              e.preventDefault();
              setFocus(name);
            }
      }
    >
      {focus === name ? null : (
        <button type="button" className="sc-button sc-prep__larger">
          {larger}
        </button>
      )}
      {content}
    </div>
  );

  return (
    <main className="sc">
      <header className="sc-head">
        <h1>{config.siteName || config.name}</h1>
        <span className="sc-time">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
      </header>
      {receiving ? (
        <p className="sc-alert sc-prep__bar">
          <span>{t("prep.receiving", { time: new Date(until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })}</span>
          <button type="button" className="sc-button" disabled={busy} onClick={() => void set(false)}>
            {t("prep.stop")}
          </button>
        </p>
      ) : config.canOrders ? (
        <p className="sc-prep__start">
          <button type="button" className="sc-button" disabled={busy} onClick={() => void set(true)}>
            {t("prep.start")}
          </button>
        </p>
      ) : null}
      {failed ? (
        <p className="sc-small" role="alert">
          {failed}
        </p>
      ) : null}
      {receiving ? (
        <div className="sc-prep">
          {part("orders", t("prep.ordersLarger"), <OrderHistory />)}
          {part("tasks", t("prep.tasksLarger"), <Tasks />)}
        </div>
      ) : (
        <Tasks />
      )}
    </main>
  );
}
