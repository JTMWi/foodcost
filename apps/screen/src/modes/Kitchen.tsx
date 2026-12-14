import { textsOf } from "@foodcost/ui";
import type { Config } from "../api.ts";
import { hhmm, useAnswer, useClock } from "./poll.ts";
import { OrderHistory } from "./OrderHistory.tsx";
import en from "../locales/en/kitchen.json";

const t = textsOf("screen", en);

interface Answer {
  waitingForOrders: boolean;
  orders: unknown[];
  tasks: { id: string; title: string; minutes: number | null; startMin: number | null }[];
}

/** The kitchen display (ADR 0013): no prices, no totals, no payment. Until a till sends orders it shows today's tasks and says it waits. */
export function Kitchen({ config }: { config: Config }) {
  const { data, offline } = useAnswer<Answer>("/kitchen", 15_000);
  const now = useClock();
  return (
    <main className="sc">
      <header className="sc-head">
        <h1>{config.siteName || config.name}</h1>
        <span className="sc-time">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
      </header>
      {offline ? <p className="sc-small">{t("kitchen.offline")}</p> : null}
      <p className="sc-big">{t("kitchen.waitingForOrders")}</p>
      <h2>{t("kitchen.tasksToday")}</h2>
      {data && data.tasks.length === 0 ? <p className="sc-small">{t("kitchen.noTasks")}</p> : null}
      <ul className="sc-list">
        {data?.tasks.map((task) => (
          <li key={task.id}>
            <span>{task.title}</span>
            <span className="sc-small">
              {task.startMin != null ? hhmm(task.startMin) : ""}
              {task.minutes != null ? ` · ${t("kitchen.minutes", { count: task.minutes })}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <OrderHistory />
    </main>
  );
}
