import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Actions, Button, Notice, SelectField, TextField, textsOf, dateLocale } from "@foodcost/ui";
import { api } from "../api.ts";
import { parseNumber, qty } from "../format.ts";
import en from "../locales/en/asks.json";
import { offerUndo } from "../undo.tsx";

const t = textsOf("web", en);

interface Ask {
  id: string;
  recipeId: string;
  recipeName: string;
  siteId: string;
  siteName: string;
  fromSiteId: string;
  fromSiteName: string;
  day: string;
  servings: number;
  note: string | null;
  status: "asked" | "accepted" | "refused" | "withdrawn";
  planDay: string | null;
  answerNote: string | null;
}

const dayText = (iso: string) =>
  new Intl.DateTimeFormat(dateLocale(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

/** One ask as a sentence: who asks whom for how much, for which day, and what was answered. */
function askText(a: Ask): string {
  const v = { site: a.siteName, from: a.fromSiteName, servings: qty(a.servings), day: dayText(a.day), recipe: a.recipeName };
  if (a.status === "accepted")
    return a.planDay && a.planDay !== a.day ? t("asks.acceptedOtherDay", { ...v, planDay: dayText(a.planDay) }) : t("asks.accepted", v);
  if (a.status === "refused") return t("asks.refused", v);
  if (a.status === "withdrawn") return t("asks.withdrawn", v);
  return t("asks.waiting", v);
}

/**
 * Asking another site to make a batch of this recipe (the central kitchen), and the answers. Shown on the recipe, under its plans, for a
 * business with more than one site. An ask is only a question; a yes makes it part of a production plan at the site that was asked.
 */
export function BatchAsks({
  recipeId,
  servings,
  sites,
  canAsk,
  canAnswer,
  onChanged,
}: {
  recipeId: string;
  servings: number;
  sites: { id: string; name: string }[];
  /** May ask (whoever counts stock). */
  canAsk: boolean;
  /** May say yes or no (whoever plans production). */
  canAnswer: boolean;
  /** Called after a yes, which changes the plans. */
  onChanged: () => void;
}) {
  const [asks, setAsks] = useState<Ask[]>([]);
  const [open, setOpen] = useState(false);
  const [site, setSite] = useState("");
  const [from, setFrom] = useState("");
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () => api<Ask[]>(`/kitchen/stock/production-asks?recipeId=${encodeURIComponent(recipeId)}`).then(setAsks, () => setAsks([])),
    [recipeId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function act(a: Ask, what: "accept" | "refuse" | "withdraw") {
    setError(null);
    try {
      const out = await api<{ batchId: string }>(`/kitchen/stock/production-asks/${a.id}/${what}`, { method: "POST", body: {} });
      const v = { site: a.siteName, servings: qty(a.servings) };
      offerUndo(what === "accept" ? t("asks.saidYes", v) : what === "refuse" ? t("asks.saidNo", v) : t("asks.tookBack"), out.batchId);
      await load();
      if (what === "accept") onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("asks.failed"));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = parseNumber(amount);
    if (n == null || n <= 0) return setError(t("asks.needsNumber"));
    if (!day) return setError(t("asks.needsDay"));
    const siteId = site || sites[0]?.id || "";
    const fromSiteId = from || sites.find((x) => x.id !== siteId)?.id || "";
    if (siteId === fromSiteId) return setError(t("asks.needsOtherSite"));
    setBusy(true);
    setError(null);
    try {
      const out = await api<{ batchId: string }>("/kitchen/stock/production-asks", {
        method: "POST",
        body: { recipeId, siteId, fromSiteId, day, servings: n, note: note.trim() || null },
      });
      offerUndo(t("asks.asked", { from: sites.find((x) => x.id === fromSiteId)?.name ?? "" }), out.batchId);
      setOpen(false);
      setNote("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("asks.failed"));
    } finally {
      setBusy(false);
    }
  }

  if (sites.length < 2) return null;
  return (
    <>
      {asks.length ? (
        <>
          <h2 className="fc-h2">{t("asks.title")}</h2>
          <ul className="fc-photos">
            {asks.map((a) => (
              <li key={a.id} className="fc-photos__item">
                <div className="fc-photos__text">
                  <strong>{askText(a)}</strong>
                  {a.note ? <span className="fc-muted">{a.note}</span> : null}
                  {a.answerNote ? <span className="fc-muted">{a.answerNote}</span> : null}
                </div>
                {a.status === "asked" && canAnswer ? (
                  <>
                    <button
                      type="button"
                      className="fc-photos__btn"
                      onClick={() => void act(a, "accept")}
                      aria-label={t("asks.yesLabel", { site: a.siteName, day: dayText(a.day) })}
                    >
                      {t("asks.yes")}
                    </button>
                    <button
                      type="button"
                      className="fc-photos__btn"
                      onClick={() => void act(a, "refuse")}
                      aria-label={t("asks.noLabel", { site: a.siteName, day: dayText(a.day) })}
                    >
                      {t("asks.no")}
                    </button>
                  </>
                ) : null}
                {a.status === "asked" && canAsk ? (
                  <button
                    type="button"
                    className="fc-photos__btn"
                    onClick={() => void act(a, "withdraw")}
                    aria-label={t("asks.withdrawLabel", { from: a.fromSiteName, day: dayText(a.day) })}
                  >
                    {t("asks.withdraw")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {error && !open ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {!canAsk ? null : open ? (
        <form onSubmit={submit} noValidate>
          <h2 className="fc-h2">{t("asks.formTitle")}</h2>
          <p className="fc-muted">{t("asks.intro")}</p>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : null}
          <SelectField
            label={t("asks.forSite")}
            value={site || sites[0]?.id || ""}
            onChange={setSite}
            options={sites.map((x) => ({ value: x.id, label: x.name }))}
          />
          <SelectField
            label={t("asks.fromSite")}
            value={from || sites.find((x) => x.id !== (site || sites[0]?.id))?.id || ""}
            onChange={setFrom}
            options={sites.map((x) => ({ value: x.id, label: x.name }))}
          />
          <TextField label={t("asks.servings")} value={amount} onChange={setAmount} inputMode="decimal" required />
          <TextField label={t("asks.day")} type="date" value={day} onChange={setDay} required />
          <TextField label={t("asks.note")} value={note} onChange={setNote} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("asks.sending") : t("asks.send")}
            </Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t("asks.notNow")}
            </Button>
          </Actions>
        </form>
      ) : (
        <Actions>
          <Button
            variant="secondary"
            onClick={() => {
              setAmount(qty(servings));
              setError(null);
              setOpen(true);
            }}
          >
            {t("asks.open")}
          </Button>
        </Actions>
      )}
    </>
  );
}

/** On the recipe list: what other sites asked for and nobody answered yet, each a way to the recipe where it is answered. Nothing when there is none. */
export function AsksWaiting({ go }: { go: (path: string) => void }) {
  const [asks, setAsks] = useState<Ask[]>([]);
  useEffect(() => {
    void api<Ask[]>("/kitchen/stock/production-asks?waiting=1").then(setAsks, () => setAsks([]));
  }, []);
  if (!asks.length) return null;
  return (
    <>
      <h2 className="fc-h2">{t("asks.waitingTitle")}</h2>
      <ul className="fc-photos">
        {asks.map((a) => (
          <li key={a.id} className="fc-photos__item">
            <div className="fc-photos__text">
              <strong>{askText(a)}</strong>
              {a.note ? <span className="fc-muted">{a.note}</span> : null}
            </div>
            <button type="button" className="fc-photos__btn" onClick={() => go(`recipes/${a.recipeId}`)}>
              {t("asks.openRecipe", { recipe: a.recipeName })}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
