import { useEffect, useState, type FormEvent } from "react";
import { Button, Notice, SelectField, TextField, textsOf, unitShort } from "@foodcost/ui";
import { api } from "../api.ts";
import { money, parseNumber, qty as fmtQty, unitOptions } from "../format.ts";
import en from "../locales/en/packs.json";

const t = textsOf("web", en);

interface Pack {
  id: string;
  qty: number;
  unit: string;
  /** Only for people who see costs. */
  priceCents?: number | null;
}

/** The other sizes an ingredient is sold in (ADR 0030), under its form: ordering picks among them and the first pack. */
export function OtherPacks({
  ingredientId,
  first,
  currency,
  canEdit,
}: {
  ingredientId: string;
  first: { qty: number | null; unit: string | null };
  currency: string;
  canEdit: boolean;
}) {
  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState("");
  const [unit, setUnit] = useState(first.unit ?? "kg");
  const [price, setPrice] = useState("");
  const load = () =>
    api<Pack[]>(`/kitchen/packs?ingredientId=${encodeURIComponent(ingredientId)}`).then(setPacks, (e) =>
      setError(e instanceof Error ? e.message : t("packs.wentWrong")),
    );
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the ingredient changes
  }, [ingredientId]);

  async function add(e: FormEvent) {
    e.preventDefault();
    const q = parseNumber(size);
    if (q == null || q <= 0) return setError(t("packs.enterSize"));
    const p = price.trim() ? parseNumber(price) : null;
    if (price.trim() && (p == null || p < 0)) return setError(t("packs.enterPrice"));
    await save(() =>
      api("/kitchen/packs", { method: "POST", body: { ingredientId, qty: q, unit, priceCents: p == null ? null : Math.round(p * 100) } }),
    );
    setSize("");
    setPrice("");
  }
  async function save(go: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await go();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("packs.wentWrong"));
    } finally {
      setBusy(false);
    }
  }
  const text = (p: { qty: number; unit: string }) => `${fmtQty(p.qty)} ${unitShort(p.unit)}`;
  return (
    <section className="fc-barcodes">
      <h2 className="fc-h2">{t("packs.title")}</h2>
      <p className="fc-muted">{t("packs.intro")}</p>
      {first.qty && first.unit ? <p>{t("packs.firstPack", { size: text({ qty: first.qty, unit: first.unit }) })}</p> : null}
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {packs?.length === 0 ? <p className="fc-muted">{t("packs.none")}</p> : null}
      <ul className="fc-barcodes__list">
        {packs?.map((p) => (
          <li key={p.id}>
            <div>
              <strong>{text(p)}</strong>
              {p.priceCents != null ? <span className="fc-muted">{money(p.priceCents, currency)}</span> : null}
            </div>
            {canEdit ? (
              <button
                type="button"
                className="fc-photos__btn"
                onClick={() => void save(() => api(`/kitchen/packs/${p.id}`, { method: "DELETE" }))}
                disabled={busy}
                aria-label={t("packs.removePack", { size: text(p) })}
              >
                {t("packs.remove")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {canEdit ? (
        <form onSubmit={(e) => void add(e)} noValidate>
          <TextField label={t("packs.size")} value={size} onChange={setSize} inputMode="decimal" required />
          <SelectField label={t("packs.unit")} value={unit} onChange={setUnit} options={unitOptions()} />
          <TextField label={t("packs.price")} value={price} onChange={setPrice} inputMode="decimal" />
          <Button type="submit" variant="secondary" disabled={busy}>
            {busy ? t("packs.adding") : t("packs.add")}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
