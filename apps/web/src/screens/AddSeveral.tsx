import { useEffect, useMemo, useState } from "react";
import { Actions, Body, Button, Line, Missing, Notice, ScreenHeader, TextAreaField, textsOf, unitShort } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import { checkRows, readPasted, type PastedRow, type Problem } from "../add-several.ts";
import { money, qty as showQty } from "../format.ts";
import { offerUndo } from "../undo.tsx";
import type { Ingredient } from "./Prices.tsx";
import en from "../locales/en/addSeveral.json";

const t = textsOf("web", en);

/** The words for each thing that can be wrong with a line (written out so each text is found by `pnpm texts`). */
function problemText(p: Problem): string {
  switch (p) {
    case "noName":
      return t("addSeveral.problem.noName");
    case "unit":
      return t("addSeveral.problem.unit");
    case "price":
      return t("addSeveral.problem.price");
    case "pack":
      return t("addSeveral.problem.pack");
    case "supplier":
      return t("addSeveral.problem.supplier");
    case "duplicate":
      return t("addSeveral.problem.duplicate");
    case "repeated":
      return t("addSeveral.problem.repeated");
  }
}

/** The most ingredients one save takes (the server refuses more). */
const MAX = 200;

/** Paste a list of ingredients, look at what was understood, then add them all in one save (one Undo takes them back). */
export function AddSeveral({ currency, go }: { currency: string; go: (path: string) => void }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<PastedRow[] | null>(null);
  const [existing, setExisting] = useState<string[]>([]);
  const [vendors, setVendors] = useState<{ id: string; name: string; archived?: boolean }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(
      (list) => setExisting(list.map((i) => i.name)),
      (e: Error) => setError(e.message),
    );
    api<{ id: string; name: string; archived?: boolean }[]>("/kitchen/vendors").then(setVendors, () => {});
  }, []);

  const suppliers = useMemo(() => vendors.filter((v) => !v.archived).map((v) => v.name), [vendors]);
  const checked = useMemo(() => (rows ? checkRows(rows, { names: existing, suppliers }) : null), [rows, existing, suppliers]);
  const bad = checked?.filter((r) => r.problems.length > 0).length ?? 0;

  function check() {
    setError(null);
    const read = readPasted(text);
    if (read.length === 0) return setError(t("addSeveral.nothingFound"));
    if (read.length > MAX) return setError(t("addSeveral.tooMany", { max: MAX }));
    setRows(read);
  }

  async function save() {
    if (!checked || bad > 0 || checked.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const items = checked.map((r) => ({
        name: r.name.trim(),
        ...(r.qty != null || r.priceCents != null ? { pack: { priceCents: r.priceCents, qty: r.qty, unit: r.unit } } : {}),
        ...(r.supplier
          ? { vendorId: vendors.find((v) => !v.archived && v.name.toLowerCase() === r.supplier!.toLowerCase())?.id ?? null }
          : {}),
      }));
      const done = await api<{ ids: string[]; batchId: string }>("/kitchen/ingredients/bulk", { method: "POST", body: { items } });
      offerUndo(t("addSeveral.added", { count: done.ids.length }), done.batchId);
      go("prices");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader
        kicker={t("addSeveral.prices")}
        title={t("addSeveral.addSeveral")}
        tools={
          <Button variant="secondary" onClick={() => go("prices")}>
            {t("addSeveral.back")}
          </Button>
        }
      />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {checked ? (
          <>
            <p>{bad > 0 ? t("addSeveral.fixFirst", { count: bad }) : t("addSeveral.summary", { count: checked.length })}</p>
            <div className="fc-list--tight">
              {checked.map((r) => (
                <Line
                  key={r.line}
                  label={<strong>{r.name || t("addSeveral.noName")}</strong>}
                  sub={
                    <>
                      {[r.qty != null && r.unit ? `${showQty(r.qty)} ${unitShort(r.unit)}` : null, r.supplier].filter(Boolean).join(", ")}
                      {r.problems.length ? <Missing>{r.problems.map((p) => problemText(p)).join(" ")}</Missing> : null}
                    </>
                  }
                  value={
                    <>
                      {r.priceCents != null ? money(r.priceCents, currency) : ""}
                      <Button
                        variant="secondary"
                        label={t("addSeveral.remove", { line: r.line })}
                        onClick={() => setRows((all) => (all ?? []).filter((x) => x.line !== r.line))}
                      >
                        ×
                      </Button>
                    </>
                  }
                />
              ))}
            </div>
            <Actions>
              <Button onClick={() => void save()} disabled={busy || bad > 0 || checked.length === 0}>
                {t("addSeveral.add", { count: checked.length })}
              </Button>
              <Button variant="secondary" onClick={() => setRows(null)} disabled={busy}>
                {t("addSeveral.edit")}
              </Button>
            </Actions>
          </>
        ) : (
          <>
            <p>{t("addSeveral.explain")}</p>
            <p className="fc-muted">{t("addSeveral.example")}</p>
            <TextAreaField label={t("addSeveral.pasteHere")} value={text} onChange={setText} rows={10} hint={t("addSeveral.separators")} />
            <Actions>
              <Button onClick={check} disabled={!text.trim()}>
                {t("addSeveral.check")}
              </Button>
            </Actions>
          </>
        )}
      </Body>
    </>
  );
}
