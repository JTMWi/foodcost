import { useState } from "react";
import { EmptyState, Actions, Body, Button, Notice, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api, type Free } from "../api.ts";
import en from "../locales/en/free.json";
import { dayOfMoment, momentOf } from "./times.ts";

const t = textsOf("rentout", en);

/** "Is it free?": every item with how many are free for the whole of a period. Reads only; a booking comes with the next phase. */
export function FreeCheck() {
  const [fromDay, setFromDay] = useState(dayOfMoment(Date.now()));
  const [fromTime, setFromTime] = useState("09:00");
  const [toDay, setToDay] = useState(dayOfMoment(Date.now()));
  const [toTime, setToTime] = useState("17:00");
  const [category, setCategory] = useState("");
  const [result, setResult] = useState<Free[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    const from = momentOf(fromDay, fromTime);
    const to = momentOf(toDay, toTime);
    setResult(null);
    if (from === null || to === null) return setError(t("free.pickTimes"));
    setError(null);
    try {
      const q = new URLSearchParams({ from: String(from), to: String(to), ...(category.trim() ? { category: category.trim() } : {}) });
      setResult(await api<Free[]>(`/rental/availability?${q}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "");
    }
  }

  return (
    <>
      <ScreenHeader title={t("free.title")} />
      <Body>
        <p>{t("free.intro")}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void check();
          }}
        >
          <TextField label={t("free.from")} type="date" value={fromDay} onChange={setFromDay} />
          <TextField label={t("free.fromTime")} type="time" value={fromTime} onChange={setFromTime} />
          <TextField label={t("free.to")} type="date" value={toDay} onChange={setToDay} />
          <TextField label={t("free.toTime")} type="time" value={toTime} onChange={setToTime} />
          <TextField label={t("free.category")} value={category} onChange={setCategory} />
          <Actions>
            <Button type="submit">{t("free.check")}</Button>
          </Actions>
        </form>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {result && result.length === 0 ? <EmptyState>{t("free.none")}</EmptyState> : null}
        {result && result.length > 0 ? (
          <ul className="fc-lines">
            {result.map((r) => (
              <li key={r.assetId}>
                {r.free > 0 ? t("free.line", { name: r.name, free: r.free, total: r.total }) : t("free.notFree", { name: r.name })}
              </li>
            ))}
          </ul>
        ) : null}
      </Body>
    </>
  );
}
