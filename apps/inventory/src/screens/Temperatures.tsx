import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Arranged,
  Body,
  Button,
  EmptyState,
  Notice,
  ScreenHeader,
  TextField,
  dateLocale,
  mayDo,
  textsOf,
  useAttemptId,
} from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import type { Company } from "../App.tsx";
import { parseNumber } from "../format.ts";
import { SitePicker } from "../SitePicker.tsx";
import { useSite } from "../site.ts";
import en from "../locales/en/temperatures.json";

const t = textsOf("inventory", en);

interface Point {
  id: string;
  name: string;
  minC: number | null;
  maxC: number | null;
}
interface Due {
  point: Point;
  perDay: number;
  doneToday: number;
  due: boolean;
  last: { celsius: number; at: number; outOfRange: boolean } | null;
}
interface Issue {
  id: string;
  pointId: string;
  pointName: string;
  celsius: number;
  readingAt: number;
}

const errorText = (e: unknown) =>
  e instanceof ApiError && e.status === 0
    ? t("temperatures.needsSignal")
    : e instanceof Error
      ? e.message
      : t("temperatures.somethingWentWrong");
const timeText = (ms: number) => new Intl.DateTimeFormat(dateLocale(), { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(ms);
const degrees = (n: number) => n.toLocaleString(dateLocale(), { maximumFractionDigits: 1 });

function limitText(p: Point): string {
  if (p.minC != null && p.maxC != null) return t("temperatures.limitBoth", { min: degrees(p.minC), max: degrees(p.maxC) });
  if (p.maxC != null) return t("temperatures.limitMax", { max: degrees(p.maxC) });
  if (p.minC != null) return t("temperatures.limitMin", { min: degrees(p.minC) });
  return t("temperatures.noLimit");
}

/**
 * The daily round of temperature checks (ADR 0051): what is due at the site, a big box for each figure, and what was done about a reading that
 * was outside its limit. A reading is written only with signal (it is a record with a time on it, so it is not queued for later); the id made
 * for each try makes a resend count once. It helps a business keep its records; it claims nothing about what the food safety authority asks.
 */
export function Temperatures({ company }: { company: Company }) {
  const site = useSite(company);
  const siteId = site.siteId || site.sites[0]?.id || "";
  const [rows, setRows] = useState<Due[] | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  const writes = mayDo(company.role, "foodsafety", "write", () => company.role !== "viewer");

  const load = useCallback(async () => {
    if (!siteId) return;
    try {
      const [due, open] = await Promise.all([
        api<Due[]>(`/kitchen/food-safety/due?site=${siteId}`),
        api<Issue[]>("/kitchen/food-safety/issues?open=1"),
      ]);
      setRows(due);
      const here = new Set(due.map((d) => d.point.id));
      setIssues(open.filter((i) => here.has(i.pointId)));
    } catch (e) {
      setRows((r) => r ?? []);
      setError(errorText(e));
    }
  }, [siteId]);
  useEffect(() => {
    setRows(null);
    void load();
  }, [load]);

  return (
    <>
      <ScreenHeader kicker={t("temperatures.inventory")} title={t("temperatures.temperatures")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? (
          <Notice tone={said.bad ? "error" : undefined} toast>
            {said.text}
          </Notice>
        ) : null}
        <SitePicker choice={site} />
        <Arranged kind="staff" page="list" parts={[{ block: "helpLine", node: <p className="fc-muted">{t("temperatures.help")}</p> }]}>
          {!rows ? (
            <p>{t("temperatures.loading")}</p>
          ) : rows.length === 0 ? (
            <EmptyState>{t("temperatures.nothingSetUp")}</EmptyState>
          ) : (
            rows.map((r) => (
              <PointCard
                key={r.point.id}
                row={r}
                canWrite={writes}
                onSaved={(text, bad) => {
                  setError(null);
                  setSaid({ text, bad });
                  void load();
                }}
                onError={(m) => {
                  setSaid(null);
                  setError(m);
                }}
              />
            ))
          )}
          {issues.length ? (
            <div className="inv-card">
              <p>
                <strong>{t("temperatures.toFollowUp")}</strong>
              </p>
              {issues.map((i) => (
                <IssueCard
                  key={i.id}
                  issue={i}
                  canWrite={writes}
                  onClosed={() => {
                    setError(null);
                    setSaid({ text: t("temperatures.closed"), bad: false });
                    void load();
                  }}
                  onError={(m) => {
                    setSaid(null);
                    setError(m);
                  }}
                />
              ))}
            </div>
          ) : null}
        </Arranged>
      </Body>
    </>
  );
}

function PointCard({
  row,
  canWrite,
  onSaved,
  onError,
}: {
  row: Due;
  canWrite: boolean;
  onSaved: (text: string, bad: boolean) => void;
  onError: (m: string) => void;
}) {
  const { point } = row;
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const attempt = useAttemptId();

  async function save(e: FormEvent) {
    e.preventDefault();
    const celsius = parseNumber(value);
    if (celsius == null) return onError(t("temperatures.needsNumber"));
    setBusy(true);
    try {
      const sent = { pointId: point.id, celsius, note: note.trim() || null };
      const done = await api<{ outOfRange: boolean }>("/kitchen/food-safety/readings", {
        method: "POST",
        body: { ...sent, id: attempt.idFor(sent) },
      });
      attempt.settled();
      setValue("");
      setNote("");
      onSaved(
        t(done.outOfRange ? "temperatures.savedOut" : "temperatures.saved", { value: degrees(celsius), name: point.name }),
        done.outOfRange,
      );
    } catch (err) {
      // No answer at all: the id is kept, so sending again is recorded once; a refusal is settled.
      if (!(err instanceof ApiError && err.status === 0)) attempt.settled();
      onError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="inv-card" data-testid={`point-${point.id}`}>
      <p>
        <strong>{point.name}</strong> <span className="fc-muted">{limitText(point)}</span>
      </p>
      <p className={row.last?.outOfRange ? "fc-delta--bad" : "fc-muted"}>
        {row.last ? t("temperatures.last", { value: degrees(row.last.celsius), time: timeText(row.last.at) }) : t("temperatures.lastNone")}
        {" · "}
        {row.due ? t("temperatures.dueNow") : row.perDay > 0 ? t("temperatures.doneForToday") : t("temperatures.whenYouLike")}
        {row.perDay > 0 ? ` (${t("temperatures.doneToday", { done: row.doneToday, per: row.perDay })})` : ""}
      </p>
      {canWrite ? (
        <form onSubmit={(e) => void save(e)} noValidate>
          <TextField
            label={t("temperatures.celsius")}
            value={value}
            onChange={setValue}
            inputMode="decimal"
            hint={t("temperatures.celsiusHint")}
          />
          <TextField label={t("temperatures.noteOptional")} value={note} onChange={setNote} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("temperatures.saving") : t("temperatures.saveReading")}
            </Button>
          </Actions>
        </form>
      ) : null}
    </div>
  );
}

function IssueCard({
  issue,
  canWrite,
  onClosed,
  onError,
}: {
  issue: Issue;
  canWrite: boolean;
  onClosed: () => void;
  onError: (m: string) => void;
}) {
  const [action, setAction] = useState("");
  const [busy, setBusy] = useState(false);
  async function close(e: FormEvent) {
    e.preventDefault();
    if (!action.trim()) return onError(t("temperatures.needsAction"));
    setBusy(true);
    try {
      await api(`/kitchen/food-safety/issues/${issue.id}/close`, { method: "POST", body: { action } });
      onClosed();
    } catch (err) {
      onError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void close(e)} noValidate>
      <p className="fc-delta--bad">
        {t("temperatures.issueLine", { name: issue.pointName, value: degrees(issue.celsius), time: timeText(issue.readingAt) })}
      </p>
      {canWrite ? (
        <>
          <TextField label={t("temperatures.whatDidYouDo")} value={action} onChange={setAction} />
          <Actions>
            <Button type="submit" variant="secondary" disabled={busy}>
              {t("temperatures.closeIssue")}
            </Button>
          </Actions>
        </>
      ) : null}
    </form>
  );
}
