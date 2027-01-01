import { useCallback, useEffect, useState } from "react";
import { EmptyState, Actions, Body, Button, ButtonLink, Notice, productName, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api, problemOf } from "../api.ts";
import { addDays, mondayOf } from "../days.ts";
import { day as plainDay } from "../form.tsx";
import en from "../locales/en/dimona.json";

const t = textsOf("shifts", en);

interface Fields {
  workerType: "EXT" | "STU" | "FLX" | "OTH";
  startingDate: string;
  endingDate: string | null;
  startingTime: string | null;
  endingTime: string | null;
  plannedHoursNumber: number | null;
}
export interface Line {
  key: string;
  kind: "day" | "quarter" | "hire";
  staffId: string;
  name: string;
  fields: Fields;
  due: { day: string; min: number };
  status: "todo" | "filed" | "change" | "cancel";
  draft: boolean;
  filed: { fields: Fields; at: number; number: string | null } | null;
}
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** What a line declares, in words. */
export function whatOf(kind: Line["kind"], f: Fields): string {
  const from = plainDay(f.startingDate);
  const to = f.endingDate ? plainDay(f.endingDate) : "";
  if (kind === "day") return t("dimona.day", { day: from, start: f.startingTime ?? "", end: f.endingTime ?? "" });
  if (kind === "hire") return f.endingDate ? t("dimona.hireUntil", { from, to }) : t("dimona.hire", { from });
  return f.plannedHoursNumber === null
    ? t("dimona.quarter", { from, to })
    : t("dimona.quarterHours", { from, to, hours: f.plannedHoursNumber });
}
const whenOf = (due: Line["due"]) =>
  due.min >= 1440 ? t("dimona.endOfDay", { day: plainDay(due.day) }) : t("dimona.when", { day: plainDay(due.day), time: clock(due.min) });

/**
 * The lines of a range, each with what to do and a button to mark it. Used by the Dimona page and by a
 * person's profile (`staffId`); `onLoaded` tells the page whether there is anything to download.
 */
export function DimonaLines({
  from,
  to,
  staffId,
  onLoaded,
}: {
  from: string;
  to: string;
  staffId?: string;
  onLoaded?: (n: number) => void;
}) {
  const [data, setData] = useState<{ lines: Line[]; missingNumbers: string[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The RSZ's declaration number typed for a line, by the line's key. Optional: an empty one is not sent. */
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const query = `from=${from}&to=${to}${staffId ? `&staffId=${encodeURIComponent(staffId)}` : ""}`;

  const load = useCallback(async () => {
    try {
      const got = await api<{ lines: Line[]; missingNumbers: string[] }>(`/kitchen/dimona?${query}`);
      setData(got);
      onLoaded?.(got.lines.length);
    } catch (e) {
      setProblem(problemOf(e).message);
    }
  }, [query, onLoaded]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  async function mark(line: Line) {
    setBusy(true);
    setProblem(null);
    try {
      if (line.status === "filed") await api("/kitchen/dimona/unfiled", { method: "POST", body: { key: line.key } });
      else {
        const number = (numbers[line.key] ?? "").trim();
        await api("/kitchen/dimona/filed", { method: "POST", body: { key: line.key, from, to, ...(number ? { number } : {}) } });
        setNumbers(({ [line.key]: _sent, ...rest }) => rest);
      }
      await load();
    } catch (e) {
      setProblem(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const types = { EXT: t("dimona.type.EXT"), STU: t("dimona.type.STU"), FLX: t("dimona.type.FLX"), OTH: t("dimona.type.OTH") };
  const missing = data ? [...new Set(data.lines.filter((l) => data.missingNumbers.includes(l.staffId)).map((l) => l.name))] : [];

  return (
    <>
      {problem ? (
        <Notice tone="error" toast>
          {problem}
        </Notice>
      ) : null}
      {!data ? (
        problem ? null : (
          <p>{t("dimona.loading")}</p>
        )
      ) : (
        <>
          {missing.length > 0 ? <Notice>{t("dimona.missingNumbers", { names: missing.join(", ") })}</Notice> : null}
          {data.lines.length === 0 ? <EmptyState>{t(staffId ? "dimona.nothingForPerson" : "dimona.nothing")}</EmptyState> : null}
          {data.lines.map((l) => {
            const shortKey = {
              filed: "dimona.unmarkShort",
              todo: "dimona.markFiledShort",
              change: "dimona.markChangedShort",
              cancel: "dimona.markCancelledShort",
            } as const;
            const names = { name: l.name, day: plainDay(l.fields.startingDate) };
            return (
              <section key={l.key} className="sh-finding">
                <p>
                  <strong>{t("dimona.who", { name: l.name, type: types[l.fields.workerType] })}</strong>
                </p>
                <p>{whatOf(l.kind, l.fields)}</p>
                <p>
                  {l.status === "filed"
                    ? t("dimona.filed")
                    : l.status === "todo"
                      ? t("dimona.todo", { when: whenOf(l.due) })
                      : l.status === "change"
                        ? t("dimona.change", { when: whenOf(l.due) })
                        : t("dimona.cancel", { when: whenOf(l.due) })}
                </p>
                {l.status === "change" && l.filed ? (
                  <p className="fc-muted">{t("dimona.wasFiled", { what: whatOf(l.kind, l.filed.fields) })}</p>
                ) : null}
                {l.draft ? <p className="fc-muted">{t("dimona.draft")}</p> : null}
                {l.status === "filed" ? (
                  l.filed?.number ? (
                    <p className="fc-muted">{t("dimona.numberOnRecord", { number: l.filed.number })}</p>
                  ) : null
                ) : (
                  <TextField
                    label={t("dimona.number", names)}
                    value={numbers[l.key] ?? ""}
                    onChange={(v) => setNumbers((n) => ({ ...n, [l.key]: v }))}
                    hint={t("dimona.numberHint")}
                  />
                )}
                <Actions>
                  <Button variant="secondary" disabled={busy} onClick={() => void mark(l)} label={t(shortKey[l.status], { name: l.name })}>
                    {l.status === "filed"
                      ? t("dimona.unmark", names)
                      : l.status === "todo"
                        ? t("dimona.markFiled", names)
                        : l.status === "change"
                          ? t("dimona.markChanged", names)
                          : t("dimona.markCancelled", names)}
                  </Button>
                </Actions>
              </section>
            );
          })}
        </>
      )}
    </>
  );
}

/** Two weeks of declarations: what to file, change or cancel at the RSZ, and what is on record as filed. */
export function DimonaList({ day, go }: { day: string; go: (path: string) => void }) {
  const from = mondayOf(day);
  const to = addDays(from, 13);
  const [lines, setLines] = useState(0);

  return (
    <>
      <ScreenHeader kicker={productName()} title={t("dimona.title")} />
      <Body>
        <p className="fc-lead">{t("dimona.lead", { product: productName() })}</p>
        <h2 className="fc-h2">{t("dimona.range", { from: plainDay(from), to: plainDay(to) })}</h2>
        <Actions>
          <Button variant="secondary" onClick={() => go(`dimona/${addDays(from, -14)}`)}>
            {t("dimona.earlier")}
          </Button>
          <Button variant="secondary" onClick={() => go(`dimona/${addDays(from, 14)}`)}>
            {t("dimona.later")}
          </Button>
        </Actions>
        <DimonaLines from={from} to={to} onLoaded={setLines} />
        {lines > 0 ? (
          <>
            <Actions>
              <ButtonLink href={`/api/kitchen/dimona?from=${from}&to=${to}&format=csv&sep=semicolon`} download>
                {t("dimona.download")}
              </ButtonLink>
            </Actions>
            <p className="fc-muted">{t("dimona.downloadHint")}</p>
          </>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={() => go(`roster/week/${from}`)}>
            {t("dimona.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
