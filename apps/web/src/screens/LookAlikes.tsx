import { useEffect, useMemo, useState } from "react";
import { Body, Button, ScreenHeader, textsOf } from "@foodcost/ui";
import { api, editsPrices, editsRecipes, errorText } from "../api.ts";
import { offerUndo } from "../undo.tsx";
import { lookAlikes } from "../lookalikes.ts";
import type { Ingredient } from "./Prices.tsx";
import en from "../locales/en/lookAlikes.json";

const t = textsOf("web", en);

interface Preview {
  keep: { id: string; name: string };
  remove: { id: string; name: string };
  recipeLines: number;
  dishParts: number;
  addons: number;
  stockItems: number;
  barcodes: number;
  invoiceWordings: number;
  packs: number;
  orderLines: number;
  stockClashes: string[];
}
const MOVES = ["recipeLines", "dishParts", "addons", "stockItems", "barcodes", "invoiceWordings", "packs", "orderLines"] as const;

/** Ingredients that may be the same thing written twice: open each one, or merge one into the other after a look at what moves. */
const moveText = (m: (typeof MOVES)[number], count: number) =>
  ({
    recipeLines: t("lookAlikes.move.recipeLines", { count }),
    dishParts: t("lookAlikes.move.dishParts", { count }),
    addons: t("lookAlikes.move.addons", { count }),
    stockItems: t("lookAlikes.move.stockItems", { count }),
    barcodes: t("lookAlikes.move.barcodes", { count }),
    invoiceWordings: t("lookAlikes.move.invoiceWordings", { count }),
    packs: t("lookAlikes.move.packs", { count }),
    orderLines: t("lookAlikes.move.orderLines", { count }),
  })[m];

export function LookAlikes({ go, role }: { go: (path: string) => void; role: string }) {
  const [items, setItems] = useState<Ingredient[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keepOf, setKeepOf] = useState<Record<string, string>>({});
  const [looking, setLooking] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const mayMerge = editsPrices(role) && editsRecipes(role);
  const look = async (keepId: string, removeId: string) => {
    setBusy(true);
    setError(null);
    try {
      setLooking(await api<Preview>("/kitchen/ingredients/merge", { method: "POST", body: { keepId, removeId, preview: true } }));
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  const merge = async (p: Preview) => {
    setBusy(true);
    setError(null);
    try {
      const done = await api<{ batchId: string }>("/kitchen/ingredients/merge", {
        method: "POST",
        body: { keepId: p.keep.id, removeId: p.remove.id },
      });
      setLooking(null);
      offerUndo(t("lookAlikes.merged", { remove: p.remove.name, keep: p.keep.name }), done.batchId);
      setItems(null);
      setReload((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setItems, (e: Error) => setError(e.message));
  }, [reload]);
  const groups = useMemo(() => lookAlikes(items ?? []), [items]);
  return (
    <>
      <ScreenHeader
        kicker={items ? t("lookAlikes.groups", { count: groups.length }) : t("lookAlikes.loading")}
        title={t("lookAlikes.lookAlikes")}
        tools={
          <Button variant="secondary" onClick={() => go("prices")}>
            {t("lookAlikes.back")}
          </Button>
        }
      />
      <Body>
        <p className="fc-muted">{t("lookAlikes.explain")}</p>
        {error ? <p role="alert">{error}</p> : null}
        {items && groups.length === 0 ? <p>{t("lookAlikes.none")}</p> : null}
        {groups.map((g) => {
          const keep = g.find((i) => i.id === keepOf[g[0]!.id]) ?? g[0]!;
          return (
            <div key={g[0]!.id} className="fc-card">
              {g.map((i) => (
                <div key={i.id} className="fc-linkline">
                  <a href={`#prices/${i.id}`}>{i.name}</a>
                  <span className="fc-muted">{i.vendorName ?? ""}</span>
                  {mayMerge ? (
                    i.id === keep.id ? (
                      <span className="fc-muted">{t("lookAlikes.keep", { name: i.name })}</span>
                    ) : (
                      <>
                        <Button variant="secondary" disabled={busy} onClick={() => look(keep.id, i.id)}>
                          {t("lookAlikes.mergeInto", { name: keep.name })}
                        </Button>
                        <Button variant="secondary" onClick={() => setKeepOf({ ...keepOf, [g[0]!.id]: i.id })}>
                          {t("lookAlikes.keep", { name: i.name })}
                        </Button>
                      </>
                    )
                  ) : null}
                </div>
              ))}
              {looking && g.some((i) => i.id === looking.remove.id) ? (
                <div role="group" aria-label={t("lookAlikes.confirmTitle", { remove: looking.remove.name, keep: looking.keep.name })}>
                  <h2 className="fc-h2">{t("lookAlikes.confirmTitle", { remove: looking.remove.name, keep: looking.keep.name })}</h2>
                  {looking.stockClashes.length ? (
                    <p role="alert">{t("lookAlikes.clash", { sites: looking.stockClashes.join(", ") })}</p>
                  ) : MOVES.every((m) => !looking[m]) ? (
                    <p>{t("lookAlikes.confirmNothing", { remove: looking.remove.name, keep: looking.keep.name })}</p>
                  ) : (
                    <>
                      <p>{t("lookAlikes.confirmMoves", { remove: looking.remove.name, keep: looking.keep.name })}</p>
                      <ul>
                        {MOVES.filter((m) => looking[m] > 0).map((m) => (
                          <li key={m}>{moveText(m, looking[m])}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  <p className="fc-muted">{t("lookAlikes.confirmUndo")}</p>
                  {looking.stockClashes.length ? null : (
                    <Button disabled={busy} onClick={() => merge(looking)}>
                      {t("lookAlikes.confirm")}
                    </Button>
                  )}{" "}
                  <Button variant="secondary" onClick={() => setLooking(null)}>
                    {t("lookAlikes.cancel")}
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
      </Body>
    </>
  );
}
