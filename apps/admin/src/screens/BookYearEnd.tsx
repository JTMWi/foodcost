import { useState } from "react";
import { EmptyState, Actions, Button, Line, Notice, RecordGate, textsOf, useRecord } from "@foodcost/ui";
import { api, confirmPassword } from "../api.ts";
import en from "../locales/en/bookYearEnd.json";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("bookYearEnd.failed"));
const euros = (cents: number) => (cents / 100).toFixed(2);

interface Item {
  level: "block" | "warn" | "info";
  key: "drafts" | "earlierOpen" | "bankOpen" | "billsOpen" | "salesOpen" | "vatUnfiled" | "result";
  count: number;
  cents: number;
  detail: string | null;
}
interface YearEnd {
  year: { id: string; start: string; end: string; closed: boolean };
  items: Item[];
  revenueCents: number;
  costsCents: number;
  resultCents: number;
  hasNext: boolean;
  canClose: boolean;
}

/** What each check says, written out so the texts check can see every one. */
const words = (i: Item): string => {
  const v = { count: i.count, amount: euros(i.cents), detail: i.detail ?? "" };
  switch (i.key) {
    case "drafts":
      return t("bookYearEnd.drafts", v);
    case "earlierOpen":
      return t("bookYearEnd.earlierOpen", v);
    case "bankOpen":
      return t("bookYearEnd.bankOpen", v);
    case "billsOpen":
      return t("bookYearEnd.billsOpen", v);
    case "salesOpen":
      return t("bookYearEnd.salesOpen", v);
    case "vatUnfiled":
      return t("bookYearEnd.vatUnfiled", v);
    case "result":
      return t("bookYearEnd.result", v);
  }
};

/** What stands in the way of closing a financial year, and closing it with the opening entry of the next (ADR 0035, phase 7). */
export function YearEndTab({ yearId, canClose, onClosed }: { yearId: string; canClose: boolean; onClosed: () => void }) {
  const [version, setVersion] = useState(0);
  const record = useRecord<YearEnd>(() => api(`/kitchen/books/years/${yearId}/end`), `year-end-${yearId}-${version}`);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function close() {
    setError(null);
    try {
      const { recent } = await api<{ recent: boolean }>("/kitchen/confirm-password");
      if (!recent && !(await confirmPassword())) return setError(t("bookYearEnd.cancelled"));
      await api(`/kitchen/books/years/${yearId}/close-and-carry`, { method: "POST", body: {} });
      setMessage(t("bookYearEnd.closed"));
      setSure(false);
      setVersion((n) => n + 1);
      onClosed();
    } catch (err) {
      setError(said(err));
    }
  }

  return (
    <RecordGate record={record}>
      {(r) => (
        <>
          <p className="fc-line__sub">{t("bookYearEnd.hint")}</p>
          {message ? <Notice tone="info">{message}</Notice> : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
          {r!.year.closed ? <EmptyState>{t("bookYearEnd.alreadyClosed")}</EmptyState> : null}
          {r!.items.map((i) => (
            <Notice key={i.key} tone={i.level === "block" ? "error" : "info"}>
              {words(i)}
            </Notice>
          ))}
          <Line label={t("bookYearEnd.revenue")} sub="" value={euros(r!.revenueCents)} />
          <Line label={t("bookYearEnd.costs")} sub="" value={euros(r!.costsCents)} />
          <Line
            label={t("bookYearEnd.resultLine")}
            sub={r!.resultCents < 0 ? t("bookYearEnd.loss") : t("bookYearEnd.profit")}
            value={euros(r!.resultCents)}
          />
          {canClose && !r!.year.closed ? (
            <>
              <p className="fc-line__sub">{t("bookYearEnd.closeHint")}</p>
              <Actions>
                {sure ? (
                  <>
                    <Button onClick={() => void close()} disabled={!r!.canClose}>
                      {t("bookYearEnd.confirm")}
                    </Button>
                    <Button variant="secondary" onClick={() => setSure(false)}>
                      {t("bookYearEnd.keepOpen")}
                    </Button>
                  </>
                ) : (
                  <Button variant="secondary" onClick={() => setSure(true)} disabled={!r!.canClose}>
                    {t("bookYearEnd.close")}
                  </Button>
                )}
              </Actions>
            </>
          ) : null}
        </>
      )}
    </RecordGate>
  );
}
