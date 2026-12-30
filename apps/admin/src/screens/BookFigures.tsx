import { EmptyState, Line, RecordGate, textsOf, useRecord } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/bookFigures.json";

const t = textsOf("admin", en);
const euros = (cents: number) => (cents / 100).toFixed(2);
const percent = (part: number, whole: number) => (whole > 0 ? String(Math.round((part * 100) / whole)) : "-");

interface Month {
  month: string;
  revenueCents: number;
  foodCents: number;
  staffCents: number;
  otherCostsCents: number;
  resultCents: number;
}
interface TillMonth {
  month: string;
  tillCents: number;
  bookedCents: number;
  differenceCents: number;
}

/** Income, food cost and staff cost per month from the books, and the till against the takings booked (ADR 0035, phase 8). */
export function Figures({ yearId, tillOn }: { yearId: string; tillOn: boolean }) {
  const books = useRecord<{ months: Month[] }>(() => api(`/kitchen/books/figures?yearId=${yearId}`), `figures-${yearId}`);
  return (
    <>
      <p className="fc-line__sub">{t("bookFigures.hint")}</p>
      <RecordGate record={books}>
        {(r) => (
          <>
            {r!.months.length === 0 ? <EmptyState>{t("bookFigures.none")}</EmptyState> : null}
            {r!.months.map((m) => (
              <Line
                key={m.month}
                label={t("bookFigures.month", { month: m.month, income: euros(m.revenueCents) })}
                sub={t("bookFigures.shares", {
                  food: percent(m.foodCents, m.revenueCents),
                  staff: percent(m.staffCents, m.revenueCents),
                  foodAmount: euros(m.foodCents),
                  staffAmount: euros(m.staffCents),
                })}
                value={euros(m.resultCents)}
              />
            ))}
          </>
        )}
      </RecordGate>
      {tillOn ? <TillAgainstBooks yearId={yearId} /> : null}
    </>
  );
}

function TillAgainstBooks({ yearId }: { yearId: string }) {
  const till = useRecord<{ months: TillMonth[]; unbookedDays: string[] }>(
    () => api(`/kitchen/books/figures/till?yearId=${yearId}`),
    `figures-till-${yearId}`,
  );
  return (
    <RecordGate record={till}>
      {(r) => (
        <>
          <h2>{t("bookFigures.tillTitle")}</h2>
          <p className="fc-line__sub">{t("bookFigures.tillHint")}</p>
          {r!.months.length === 0 ? <EmptyState>{t("bookFigures.tillNone")}</EmptyState> : null}
          {r!.months.map((m) => (
            <Line
              key={m.month}
              label={t("bookFigures.tillMonth", { month: m.month })}
              sub={t("bookFigures.tillSub", { till: euros(m.tillCents), booked: euros(m.bookedCents) })}
              value={euros(m.differenceCents)}
            />
          ))}
          {r!.unbookedDays.length > 0 ? <p>{t("bookFigures.unbooked", { days: r!.unbookedDays.join(", ") })}</p> : null}
        </>
      )}
    </RecordGate>
  );
}
