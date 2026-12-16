import { useEffect, useState } from "react";
import { Actions, Body, Button, ButtonLink, Notice, ScreenHeader, textsOf, dateLocale } from "@foodcost/ui";
import { api, editsPrices, errorText, runsBusiness } from "../api.ts";
import en from "../locales/en/changes.json";

const t = textsOf("web", en);

const PAGE = 50;

interface Save {
  batchId: string;
  /** Where the save sits in the history: the next page starts before the last one shown. */
  seq: number;
  at: number;
  by: string | null;
  source: string;
  op: string;
  labels: string[];
  entities: string[];
  changes: number;
  undone: boolean;
  isUndo: boolean;
}

const when = (ms: number) =>
  new Date(ms).toLocaleString(dateLocale(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "Recipe Bread", "Recipe Bread line" … : the labels say what kind of thing it is and its name. */
function what(s: Save): string {
  const first = s.labels[0] ?? t("changes.something");
  const others = s.labels.length - 1;
  const more = others > 0;
  if (s.isUndo) return more ? t("changes.undidAChangeToAndMore", { first, others }) : t("changes.undidAChangeTo", { first });
  if (s.op === "create") return more ? t("changes.addedAndMore", { first, others }) : t("changes.added", { first });
  if (s.op === "delete") return more ? t("changes.deletedAndMore", { first, others }) : t("changes.deleted", { first });
  return more ? t("changes.changedAndMore", { first, others }) : t("changes.changed", { first });
}

const HOW = (): Record<string, string> => ({
  import: t("changes.fromAnImport"),
  device: t("changes.fromADevice"),
  system: t("changes.byTheApp"),
});

/** You > Changes: every save, newest first, with who made it, and undo for roles that may. */
export function ChangesScreen({ role }: { role: string }) {
  const [saves, setSaves] = useState<Save[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // False once a page comes back short: there is nothing older.
  const [more, setMore] = useState(false);
  const page = (before?: number) => api<Save[]>(`/kitchen/history/saves?limit=${PAGE}${before ? `&before=${before}` : ""}`);
  /** The newest saves again (after an undo), as many as are on screen now. */
  const load = async () => {
    try {
      const shown = Math.max(PAGE, saves?.length ?? 0);
      let all: Save[] = [];
      let last: Save[] = [];
      do {
        last = await page(all.at(-1)?.seq);
        all = [...all, ...last];
      } while (last.length === PAGE && all.length < shown);
      setSaves(all);
      setMore(last.length === PAGE);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const older = async () => {
    try {
      const next = await page(saves?.at(-1)?.seq);
      setSaves([...(saves ?? []), ...next]);
      setMore(next.length === PAGE);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once when the screen opens
  }, []);

  const undo = async (s: Save) => {
    setBusy(s.batchId);
    setError(null);
    setStatus(null);
    try {
      await api(`/kitchen/history/${s.batchId}/undo`, { method: "POST" });
      setStatus(t("changes.undoneWhat", { what: what(s).replace(/^\w+ /, "") }));
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <ScreenHeader kicker={runsBusiness(role) ? t("changes.admin") : t("changes.you")} title={t("changes.changes")} />
      <Body>
        <ButtonLink href="#account" variant="secondary">
          {t("changes.backToYou")}
        </ButtonLink>
        <p className="fc-lead">{t("changes.everySaveToRecipesPricesDishes")}</p>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {status ? <Notice toast>{status}</Notice> : null}
        {saves === null && !error ? <p>{t("changes.loading")}</p> : null}
        {saves?.length === 0 ? <p>{t("changes.nothingSavedYet")}</p> : null}
        <ul className="fc-changes">
          {saves?.map((s) => (
            <li key={s.batchId} className={s.undone ? "fc-changes__undone" : undefined}>
              <div>
                <span className="fc-line__label">{what(s)}</span>
                <span className="fc-line__sub">
                  {[
                    when(s.at),
                    s.by ? t("changes.by", { name: s.by }) : null,
                    HOW()[s.source] ?? null,
                    s.undone ? t("changes.undone") : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {editsPrices(role) && !s.undone && !s.isUndo ? (
                <Button variant="secondary" disabled={busy !== null} onClick={() => void undo(s)}>
                  {busy === s.batchId ? t("changes.undoing") : t("changes.undo")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {saves && more ? (
          <Actions>
            <Button variant="secondary" onClick={() => void older()}>
              {t("changes.showOlder")}
            </Button>
          </Actions>
        ) : null}
      </Body>
    </>
  );
}
