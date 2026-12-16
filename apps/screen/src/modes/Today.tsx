import { textsOf, dateLocale } from "@foodcost/ui";
import type { Config } from "../api.ts";
import { hhmm, useAnswer, useClock } from "./poll.ts";
import en from "../locales/en/today.json";

const t = textsOf("screen", en);

interface Answer {
  people: { name: string; position: string | null; startMin: number; endMin: number | null }[];
}

/** "Other": who is working today (first names, from what staff were told), or a notice. */
export function Today({ config }: { config: Config }) {
  const o = config.config as { page?: string; notice?: string };
  const { data } = useAnswer<Answer>("/today", 60_000);
  const now = useClock();
  return (
    <main className="sc">
      <header className="sc-head">
        <h1>{config.siteName || config.name}</h1>
        <span className="sc-time">{now.toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" })}</span>
      </header>
      {o.page === "notice" ? (
        <p className="sc-big">{o.notice}</p>
      ) : (
        <>
          <h2>{t("today.whoWorks")}</h2>
          {data && data.people.length === 0 ? <p className="sc-small">{t("today.nobody")}</p> : null}
          <ul className="sc-list">
            {data?.people.map((p) => (
              <li key={`${p.name}-${p.startMin}`}>
                <span>
                  {p.name}
                  {p.position ? ` · ${p.position}` : ""}
                </span>
                <span className="sc-small">{p.endMin == null ? `${hhmm(p.startMin)}` : `${hhmm(p.startMin)}–${hhmm(p.endMin)}`}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
