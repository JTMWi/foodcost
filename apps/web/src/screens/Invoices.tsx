import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  Line,
  LinkLine,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  numberFormatter,
  textsOf,
  unitShort,
  dateLocale,
} from "@foodcost/ui";
import { unitPrice } from "@foodcost/costing";
import { api, ApiError, countsStock, editsPrices } from "../api.ts";
import { money, parseNumber, qty, shortDate, signedPercent, unitOptions, UNITS } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";
import en from "../locales/en/invoices.json";

const t = textsOf("web", en);

type RowSize = "comfortable" | "compact";
const ROW_SIZE_KEY = "foodcost.invoiceRows";
function readRowSize(): RowSize {
  try {
    return localStorage.getItem(ROW_SIZE_KEY) === "comfortable" ? "comfortable" : "compact";
  } catch {
    return "compact";
  }
}

/**
 * Invoice and delivery-note import: read a supplier's file, check each line
 * against the price list, see what the new prices do to recipes and dishes,
 * then update the prices in one step (undoable from here or the history).
 */
type ReaderId = "builtin" | "tesseract" | "ai";
interface Reader {
  id: ReaderId;
  name: string;
  available: boolean;
  note: string;
}
interface Settings {
  ocr: { enabled: boolean; fromEnvironment: boolean };
  ai: {
    provider: "" | "anthropic" | "openai";
    model: string;
    keySet: boolean;
    keyHint: string;
    providers: { id: "anthropic" | "openai"; name: string; defaultModel: string; pdf: boolean }[];
  };
  readers: Reader[];
  editable: boolean;
}
interface PackView {
  priceCents: number;
  packQty: number;
  packUnit: string;
  unitPrice: { cents: number; per: string } | null;
}
interface Line {
  i: number;
  raw: string;
  description: string;
  sku: string;
  quantity: number | null;
  quantityUnit: string;
  invoiceUnitPriceCents: number;
  invoiceListPriceCents?: number | null;
  invoiceTotalCents: number | null;
  match: {
    via: "sku" | "memory" | "name" | "none";
    ingredientId: string | null;
    ingredient: string;
    score: number;
    candidates: { id: string; name: string; score: number }[];
  };
  suggestedName: string;
  create: boolean;
  old: PackView | null;
  new: { priceCents: number; packQty: number; packUnit: string; from: string; assumed: boolean };
}
interface Preview {
  id: string;
  file: { name: string; size: number };
  reader: ReaderId;
  vendor: { id: string | null; name: string };
  date: string;
  number: string;
  lines: Line[];
  warnings: string[];
  duplicates: string[];
  earlier: { id: string; appliedAt: number } | null;
}
interface Delta {
  old: number | null;
  new: number | null;
  change: number | null;
  percent: number | null;
}
interface Impact {
  summary: {
    ingredients: number;
    newIngredients: number;
    recipes: number;
    menuItems: number;
    recipesCostUp: number;
    recipesCostDown: number;
    menuItemsMarginDown: number;
    menuItemsMarginUp: number;
  };
  ingredients: {
    name: string;
    created: boolean;
    after: { priceCents: number; packQty: number; packUnit: string };
    unitChange: (Delta & { per: string }) | null;
  }[];
  recipes: { id: string; name: string; ingredients: string[]; costPerServing: Delta }[];
  menuItems: { id: string; name: string; ingredients: string[]; cost: Delta; margin: Delta; marginPercent: Delta }[];
  dryRun: boolean;
  batchId: string | null;
  stock?: {
    received: { ingredientId: string; name: string; qty: number; unit: string }[];
    skipped: { ingredientId: string; name: string; reason: string }[];
  };
}
/** What the person decided for one line. */
interface Choice {
  /** Update this ingredient's price. */
  updatePrice: boolean;
  /** Put what came in into stock (only offered to someone who counts stock). */
  addStock: boolean;
  target: string;
  name: string;
  price: string;
  packQty: string;
  packUnit: string;
  inQty: string;
  inUnit: string;
}

const NEW = "__new__";
/** What one kg, litre or piece costs at the price and pack size typed on a line; nothing when that is the pack itself. */
function eachText(c: Choice, currency: string): string {
  const price = parseNumber(c.price);
  const packQty = parseNumber(c.packQty);
  if (price == null || packQty == null || price <= 0 || packQty <= 0) return "";
  const priceCents = Math.round(price * 100);
  const u = unitPrice({ priceCents, packQty, packUnit: c.packUnit });
  if (!u || Math.round(u.cents) === priceCents) return "";
  return t("invoices.each", { price: money(u.cents, currency), per: unitShort(u.per) });
}
const errorText = (e: unknown) => (e instanceof Error ? e.message : t("invoices.somethingWentWrong"));
const decimal = (cents: number) =>
  numberFormatter({ minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }).format(cents / 100);
const VIA = (): Record<Line["match"]["via"], string> => ({
  sku: t("invoices.matchedByArticleNumber"),
  memory: t("invoices.matchedLikeLastTime"),
  name: "matched by name",
  none: t("invoices.notInThePriceList"),
});

async function sendFile(path: string, file: File) {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
  } catch {
    throw new ApiError(0, t("invoices.canTReachTheServerCheck"));
  }
  const data = (await res.json().catch(() => ({}))) as Preview & { error?: string; field?: string };
  if (!res.ok)
    throw new ApiError(
      res.status,
      data.error ?? (res.status === 413 ? t("invoices.thatFileIsTooLarge12") : t("invoices.theFileCouldnTBeRead")),
      data.field ?? null,
    );
  return data;
}

function Links({ go, settings }: { go: (p: string) => void; settings?: boolean }) {
  const link = (path: string, label: string) => (
    <a
      href={`#${path}`}
      onClick={(e) => {
        e.preventDefault();
        go(path);
      }}
    >
      {label}
    </a>
  );
  return (
    <p className="fc-muted fc-links">
      {link("prices/invoices/history", t("invoices.earlierInvoices"))} · {link("prices/suppliers", t("invoices.compareSuppliers"))}
      {settings ? <> · {link("prices/invoice-readers", t("invoices.readerSettings"))}</> : null}
    </p>
  );
}

/** What came in for one line: packs times pack size when the invoice counts packs, else the invoice quantity. */
function delivered(l: Line): { inQty: string; inUnit: string } {
  const u = l.quantityUnit.trim().toLowerCase();
  if (l.quantity == null || l.quantity <= 0) return { inQty: "", inUnit: l.new.packUnit };
  if (UNITS.includes(u as never) && u !== "each") return { inQty: String(l.quantity), inUnit: u };
  return { inQty: String(Math.round(l.quantity * l.new.packQty * 10_000) / 10_000), inUnit: l.new.packUnit };
}

export function InvoiceImport({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [reader, setReader] = useState<ReaderId>("builtin");
  const [vendorId, setVendorId] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [impact, setImpact] = useState<Impact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [undone, setUndone] = useState(false);
  const [again, setAgain] = useState(false);
  const [showList, setShowList] = useState(false);
  // How much of each line is drawn: kept on this device, so a long invoice stays compact next time too.
  const [rowSize, setRowSizeNow] = useState<RowSize>(readRowSize);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [navHeight, setNavHeight] = useState(0);
  const setRowSize = (v: RowSize) => {
    setRowSizeNow(v);
    try {
      localStorage.setItem(ROW_SIZE_KEY, v);
    } catch {
      /* private mode: it just isn't remembered */
    }
  };
  // The bar with the main button sticks above the bottom navigation, whatever height that has (it is slimmer on a phone on its side).
  useEffect(() => {
    const measure = () => setNavHeight(document.querySelector<HTMLElement>(".fc-sidebar")?.offsetHeight ?? 0);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    api<Settings>("/kitchen/invoices/settings").then(setSettings, (e) => setError(errorText(e)));
    api<{ id: string; name: string; archived: boolean }[]>("/kitchen/vendors").then(
      (v) => setVendors(v.filter((x) => !x.archived)),
      () => {},
    );
    api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
  }, []);

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    setError(null);
    // A photo can't be read by the built-in reader: suggest one that can.
    if (f && f.type.startsWith("image/") && reader === "builtin" && settings) {
      const next = settings.readers.find((r) => r.id !== "builtin" && r.available);
      if (next) setReader(next.id);
    }
  }

  async function read(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError(t("invoices.chooseTheInvoiceFileFirst"));
    setBusy("read");
    setError(null);
    setImpact(null);
    try {
      const q = new URLSearchParams({
        reader,
        filename: file.name,
        ...(vendorId && vendorId !== NEW ? { vendorId } : {}),
        ...(vendorId === NEW && vendorName.trim() ? { vendorName: vendorName.trim() } : {}),
      });
      const p = await sendFile(`/kitchen/invoices/preview?${q}`, file);
      setAgain(false);
      setPreview(p);
      setChoices(
        p.lines.map((l) => ({
          updatePrice: true,
          addStock: false,
          target: l.match.ingredientId ?? NEW,
          name: l.suggestedName,
          price: decimal(l.new.priceCents),
          packQty: String(l.new.packQty),
          packUnit: l.new.packUnit,
          ...delivered(l),
        })),
      );
      if (!p.vendor.id && p.vendor.name) {
        setVendorId(NEW);
        setVendorName(p.vendor.name);
      } else if (p.vendor.id) setVendorId(p.vendor.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const setChoice = (i: number, patch: Partial<Choice>) => {
    setChoices((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
    setImpact(null);
  };

  /** What a line is selected for: its price, what came in (only with the stock switch on), or nothing. */
  const pricesOn = (c: Choice) => c.updatePrice;
  const mayStock = countsStock(role);
  const stockOn = (c: Choice) => mayStock && c.addStock;
  const selected = (c: Choice) => pricesOn(c) || stockOn(c);
  /** A master tickbox: every line gets, or loses, that one tick. */
  const tickAll = (patch: Partial<Choice>) => {
    setChoices((cs) => cs.map((c) => ({ ...c, ...patch })));
    setImpact(null);
  };

  function linesToSend(): { lines: unknown[] } | { problem: string } {
    const lines: unknown[] = [];
    for (const [i, c] of choices.entries()) {
      const l = preview!.lines[i]!;
      const n = i + 1;
      const inQty = stockOn(c) && c.inQty.trim() ? parseNumber(c.inQty) : null;
      if (stockOn(c) && c.inQty.trim() && (inQty == null || inQty <= 0)) return { problem: t("invoices.lineEnterHowMuchCameIn", { n }) };
      const received = inQty != null ? { received: { qty: inQty, unit: c.inUnit } } : {};
      if (!pricesOn(c)) {
        // Only into stock: the price stays as it is, so the ingredient has to be one from the list.
        if (inQty == null) lines.push({ skip: true });
        else if (c.target === NEW) return { problem: t("invoices.lineNewNeedsPrice", { n }) };
        else lines.push({ ingredientId: c.target, keepPrice: true, sku: l.sku, description: l.description, ...received });
        continue;
      }
      const price = parseNumber(c.price);
      const pq = parseNumber(c.packQty);
      if (price == null || price <= 0) return { problem: t("invoices.lineEnterAPriceAbove0", { n }) };
      if (pq == null || pq <= 0) return { problem: t("invoices.lineEnterHowMuchIsIn", { n }) };
      if (c.target === NEW && !c.name.trim()) return { problem: t("invoices.lineNameTheNewIngredientOr", { n }) };
      lines.push({
        ...(c.target === NEW ? { name: c.name.trim(), create: true } : { ingredientId: c.target }),
        priceCents: Math.round(price * 100),
        packQty: pq,
        packUnit: c.packUnit,
        sku: l.sku,
        description: l.description,
        ...received,
      });
    }
    return { lines };
  }

  async function apply(dryRun: boolean) {
    const out = linesToSend();
    if ("problem" in out) return setError(out.problem);
    setBusy(dryRun ? "check" : "apply");
    setError(null);
    try {
      const vendor = vendorId === NEW ? { vendorName: vendorName.trim() } : vendorId ? { vendorId } : {};
      setImpact(
        await api<Impact>("/kitchen/invoices/apply", {
          method: "POST",
          body: { id: preview!.id, ...vendor, lines: out.lines, dryRun, toStock: !dryRun && choices.some(stockOn), again },
        }),
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function undo() {
    if (!impact?.batchId) return;
    setBusy("undo");
    try {
      await api(`/kitchen/history/${impact.batchId}/undo`, { method: "POST" });
      setUndone(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  const byName = useMemo(() => [...ingredients].sort((a, b) => a.name.localeCompare(b.name)), [ingredients]);
  const vendorSelect = (
    <>
      <SelectField
        label={t("invoices.supplier")}
        value={vendorId}
        onChange={setVendorId}
        options={[
          { value: "", label: preview ? t("invoices.noSupplier") : t("invoices.readItFromTheInvoice") },
          ...vendors.map((v) => ({ value: v.id, label: v.name })),
          { value: NEW, label: t("invoices.anotherSupplier") },
        ]}
      />
      {vendorId === NEW ? (
        <TextField
          label={t("invoices.supplierName")}
          value={vendorName}
          onChange={setVendorName}
          hint={t("invoices.addedToYourVendorsWhenYou")}
        />
      ) : null}
    </>
  );

  if (impact && !impact.dryRun) {
    // Nothing but a delivery into stock: there are no price changes to show or undo.
    const stockOnly = impact.summary.ingredients === 0 && !!impact.stock;
    return (
      <>
        <ScreenHeader kicker={t("invoices.invoice")} title={stockOnly ? t("invoices.addedToStock") : t("invoices.pricesUpdated")} />
        <Body>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : null}
          {undone ? (
            <Notice>
              {impact.stock?.received.length
                ? `${t("invoices.thePriceChangesWereUndoneThe")} ${t("invoices.theDeliveryStaysInStockTake")}`
                : t("invoices.thePriceChangesWereUndoneThe")}
            </Notice>
          ) : stockOnly ? null : (
            <Notice>{summaryText(impact)}</Notice>
          )}
          {impact.stock ? <StockResult stock={impact.stock} /> : null}
          {stockOnly ? null : <ImpactView impact={impact} currency={currency} />}
          <Actions>
            <Button onClick={() => go("prices")}>{t("invoices.backToPrices")}</Button>
            {!undone && impact.batchId && !stockOnly ? (
              <Button variant="secondary" onClick={() => void undo()} disabled={busy != null}>
                {busy === "undo" ? t("invoices.undoing") : t("invoices.undoThesePriceChanges")}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              onClick={() => {
                setPreview(null);
                setImpact(null);
                setFile(null);
                setUndone(false);
              }}
            >
              {t("invoices.importAnotherInvoice")}
            </Button>
          </Actions>
        </Body>
      </>
    );
  }

  if (preview) {
    const priced = choices.filter(pricesOn).length;
    const stocked = choices.filter((c) => stockOn(c) && c.inQty.trim()).length;
    const allPrices = choices.every((c) => c.updatePrice);
    const allStock = choices.every((c) => c.addStock);
    return (
      <>
        <ScreenHeader kicker={t("invoices.invoice2", { value: preview.number || preview.file.name })} title={t("invoices.checkTheLines")} />
        <Body>
          <p className="fc-lead">
            {preview.date
              ? t("invoices.invoiceDate", { count: preview.lines.length, date: preview.date })
              : t("invoices.linesWereRead", { count: preview.lines.length })}{" "}
            {t("invoices.checkThatEachOnePointsAt")}
          </p>
          {preview.warnings.map((w) => (
            <Notice key={w} tone="error">
              {w}
            </Notice>
          ))}
          {preview.earlier ? (
            <Notice tone="error">
              {t("invoices.alreadyApplied", { date: new Date(preview.earlier.appliedAt).toLocaleDateString(dateLocale()) })}{" "}
              <label className="fc-check">
                <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} /> {t("invoices.differentDelivery")}
              </label>
            </Notice>
          ) : null}
          {preview.duplicates.length ? (
            <Notice>{t("invoices.moreThanOneLineMatched", { names: preview.duplicates.join(", ") })}</Notice>
          ) : null}
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : null}
          {vendorSelect}
          {preview.lines.some((l) => l.invoiceListPriceCents) ? (
            <label className="fc-check">
              <input type="checkbox" checked={showList} onChange={(e) => setShowList(e.target.checked)} /> {t("invoices.showListPrices")}
            </label>
          ) : null}
          <div className="fc-invoice__tools">
            <div role="group" aria-label={t("invoices.rowSize")} className="fc-segment">
              {(["comfortable", "compact"] as const).map((size) => (
                <button key={size} type="button" aria-pressed={rowSize === size} onClick={() => setRowSize(size)}>
                  {size === "compact" ? t("invoices.compact") : t("invoices.comfortable")}
                </button>
              ))}
            </div>
            <label className="fc-check">
              <input type="checkbox" checked={allPrices} onChange={(e) => tickAll({ updatePrice: e.target.checked })} />{" "}
              {allPrices ? t("invoices.pricesDeselectAll") : t("invoices.pricesSelectAll")}
            </label>
            {mayStock ? (
              <label className="fc-check">
                <input type="checkbox" checked={allStock} onChange={(e) => tickAll({ addStock: e.target.checked })} />{" "}
                {allStock ? t("invoices.stockDeselectAll") : t("invoices.stockSelectAll")}
              </label>
            ) : null}
          </div>
          <ol className={`fc-invoice${rowSize === "compact" ? " fc-invoice--compact" : ""}`}>
            {preview.lines.map((l, i) => {
              const c = choices[i]!;
              const expanded = rowSize === "comfortable" || open.has(i);
              const on = selected(c);
              const each = eachText(c, currency);
              const ingredientName = () =>
                c.target === NEW ? c.name || t("invoices.newIngredient") : (options.find((o) => o.value === c.target)?.label ?? "");
              const options = [
                ...l.match.candidates.map((x) => ({ value: x.id, label: x.name })),
                ...byName.filter((x) => !l.match.candidates.some((y) => y.id === x.id)).map((x) => ({ value: x.id, label: x.name })),
                { value: NEW, label: t("invoices.newIngredient") },
              ];
              return (
                <li key={l.i} className={`fc-invoice__line${on ? "" : " fc-invoice__line--skip"}`}>
                  <div className="fc-invoice__head">
                    <strong>{l.description}</strong>
                    <span className="fc-muted">
                      {[
                        l.sku ? t("invoices.article", { sku: l.sku }) : "",
                        l.quantity != null
                          ? `${qty(l.quantity)}${l.quantityUnit ? ` ${unitShort(l.quantityUnit)}` : ""} × ${money(l.invoiceUnitPriceCents, currency)}`
                          : money(l.invoiceUnitPriceCents, currency),
                        showList && l.invoiceListPriceCents
                          ? t("invoices.listPrice", { price: money(l.invoiceListPriceCents, currency) })
                          : "",
                        VIA()[l.match.via],
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <div className="fc-invoice__picks">
                    <label className="fc-check">
                      <input type="checkbox" checked={c.updatePrice} onChange={(e) => setChoice(i, { updatePrice: e.target.checked })} />{" "}
                      {t("invoices.updatePrice")}
                    </label>
                    {mayStock ? (
                      <label className="fc-check">
                        <input type="checkbox" checked={c.addStock} onChange={(e) => setChoice(i, { addStock: e.target.checked })} />{" "}
                        {t("invoices.addToStock")}
                      </label>
                    ) : null}
                  </div>
                  {!on ? null : rowSize === "compact" ? (
                    <div className="fc-invoice__summary">
                      <span>
                        {!c.updatePrice
                          ? t("invoices.lineSummaryPriceStays", { ingredient: ingredientName() })
                          : each
                            ? t("invoices.lineSummaryEach", {
                                ingredient: ingredientName(),
                                price: c.price,
                                size: `${c.packQty} ${unitShort(c.packUnit)}`,
                                each,
                              })
                            : t("invoices.lineSummary", {
                                ingredient: ingredientName(),
                                price: c.price,
                                size: `${c.packQty} ${unitShort(c.packUnit)}`,
                              })}
                        {stockOn(c) && c.inQty.trim() ? (
                          <span className="fc-muted"> · {t("invoices.intoStockQty", { qty: c.inQty, unit: unitShort(c.inUnit) })}</span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        className="fc-invoice__edit"
                        aria-expanded={expanded}
                        aria-label={t(expanded ? "invoices.closeLine" : "invoices.editLine", { description: l.description })}
                        onClick={() =>
                          setOpen((o) => {
                            const next = new Set(o);
                            if (next.has(i)) next.delete(i);
                            else next.add(i);
                            return next;
                          })
                        }
                      >
                        {expanded ? t("invoices.done") : t("invoices.edit")}
                      </button>
                    </div>
                  ) : null}
                  {!on || !expanded ? null : (
                    <>
                      <SelectField
                        label={t("invoices.ingredient")}
                        value={c.target}
                        onChange={(v) => setChoice(i, { target: v })}
                        options={options}
                      />
                      {c.target === NEW ? (
                        <TextField
                          label={t("invoices.nameOfTheNewIngredient")}
                          value={c.name}
                          onChange={(v) => setChoice(i, { name: v })}
                        />
                      ) : null}
                      {c.updatePrice ? (
                        <>
                          <div className="fc-row">
                            <TextField
                              label={t("invoices.pricePerPack")}
                              value={c.price}
                              onChange={(v) => setChoice(i, { price: v })}
                              inputMode="decimal"
                            />
                            <TextField
                              label={t("invoices.packSize")}
                              value={c.packQty}
                              onChange={(v) => setChoice(i, { packQty: v })}
                              inputMode="decimal"
                            />
                            <SelectField
                              label={t("invoices.unit")}
                              value={c.packUnit}
                              onChange={(v) => setChoice(i, { packUnit: v })}
                              options={unitOptions()}
                            />
                          </div>
                          <p className="fc-muted">
                            {[
                              each ? t("invoices.thatIsEach", { each }) : "",
                              l.new.assumed
                                ? t("invoices.thePackSizeIsnTOn")
                                : l.new.from === "description"
                                  ? t("invoices.packSizeReadFromTheDescription")
                                  : "",
                              l.old && c.target === l.match.ingredientId
                                ? l.old.unitPrice
                                  ? t("invoices.nowForEach", {
                                      priceCents: money(l.old.priceCents, currency),
                                      packQty: qty(l.old.packQty),
                                      packUnit: l.old.packUnit,
                                      unitPrice: money(l.old.unitPrice.cents, currency),
                                      per: unitShort(l.old.unitPrice.per),
                                    })
                                  : t("invoices.nowFor", {
                                      priceCents: money(l.old.priceCents, currency),
                                      packQty: qty(l.old.packQty),
                                      packUnit: l.old.packUnit,
                                    })
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                          </p>
                        </>
                      ) : null}
                      {stockOn(c) ? (
                        <div className="fc-row">
                          <TextField
                            label={t("invoices.cameIn")}
                            value={c.inQty}
                            onChange={(v) => setChoice(i, { inQty: v })}
                            inputMode="decimal"
                            hint={t("invoices.emptyKeepsItOutOfStock")}
                          />
                          <SelectField
                            label={t("invoices.unit")}
                            value={c.inUnit}
                            onChange={(v) => setChoice(i, { inUnit: v })}
                            options={unitOptions()}
                          />
                        </div>
                      ) : null}
                    </>
                  )}
                </li>
              );
            })}
          </ol>
          {impact ? (
            <>
              <h2 className="fc-h2">{t("invoices.ifYouUpdateThePrices")}</h2>
              <Notice>{summaryText(impact)}</Notice>
              <ImpactView impact={impact} currency={currency} />
            </>
          ) : null}
          <div className="fc-invoice__bar" style={{ bottom: navHeight }}>
            <Button onClick={() => void apply(false)} disabled={busy != null || (!priced && !stocked)}>
              {busy === "apply"
                ? t("invoices.updating")
                : !priced && stocked
                  ? t("invoices.addItemsToStock", { count: stocked })
                  : t("invoices.updatePrices", { count: priced })}
            </Button>
          </div>
          <Actions>
            <Button variant="secondary" onClick={() => void apply(true)} disabled={busy != null || !priced}>
              {busy === "check" ? t("invoices.workingItOut") : t("invoices.showTheEffectFirst")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setPreview(null);
                setImpact(null);
              }}
            >
              {t("invoices.readAnotherFile")}
            </Button>
          </Actions>
        </Body>
      </>
    );
  }

  return (
    <>
      <ScreenHeader kicker={t("invoices.ingredients")} title={t("invoices.importAnInvoice")} />
      <Body>
        <p className="fc-lead">{t("invoices.readASupplierSInvoiceOr")}</p>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {!settings ? (
          <p>{t("invoices.loading")}</p>
        ) : (
          <form onSubmit={read} noValidate>
            <label className="fc-button fc-button--secondary fc-file">
              {file ? t("invoices.file", { name: file.name }) : t("invoices.chooseAFileOrTakeA")}
              <input
                type="file"
                accept=".pdf,.csv,.xlsx,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/*"
                onChange={pick}
              />
            </label>
            <p className="fc-muted">{t("invoices.pdfExcelXlsxCsvOrA")}</p>
            <SelectField
              label={t("invoices.readItWith")}
              value={reader}
              onChange={setReader}
              options={settings.readers.filter((r) => r.available).map((r) => ({ value: r.id, label: r.name }))}
            />
            <p className="fc-muted">{settings.readers.find((r) => r.id === reader)?.note}</p>
            {vendorSelect}
            <Actions>
              <Button type="submit" disabled={busy != null || !file}>
                {busy === "read"
                  ? reader === "builtin"
                    ? t("invoices.reading")
                    : t("invoices.readingThisCanTakeAMinute")
                  : t("invoices.readTheInvoice")}
              </Button>
              <Button variant="secondary" onClick={() => go("prices")}>
                {t("invoices.cancel")}
              </Button>
            </Actions>
          </form>
        )}
        <Links go={go} settings />
      </Body>
    </>
  );
}

function StockResult({ stock }: { stock: NonNullable<Impact["stock"]> }) {
  const why = (r: string) => (r === "not counted in stock" ? t("invoices.notCountedInStock") : t("invoices.itsUnitDoesnTFitThe"));
  return (
    <>
      <h2 className="fc-h2">{t("invoices.intoStock")}</h2>
      {stock.received.map((r, i) => (
        <Line key={`${r.ingredientId}-${i}`} label={<strong>{r.name}</strong>} value={`+${qty(r.qty)} ${unitShort(r.unit)}`} />
      ))}
      {stock.received.length === 0 ? <p className="fc-muted">{t("invoices.nothingWentIntoStock")}</p> : null}
      {stock.skipped.length ? (
        <p className="fc-muted">{t("invoices.leftOut", { names: stock.skipped.map((s) => `${s.name} (${why(s.reason)})`).join(", ") })}</p>
      ) : null}
    </>
  );
}

function summaryText(i: Impact) {
  const s = i.summary;
  const parts = [
    `${t("invoices.nPrices", { count: s.ingredients })}${s.newIngredients ? ` (${t("invoices.nNewIngredients", { count: s.newIngredients })})` : ""}`,
  ];
  if (s.recipes)
    parts.push(
      t(
        s.recipesCostUp && !s.recipesCostDown
          ? "invoices.recipesCostMore"
          : s.recipesCostDown && !s.recipesCostUp
            ? "invoices.recipesCostLess"
            : "invoices.recipesCostDifferently",
        { count: s.recipes },
      ),
    );
  if (s.menuItems)
    parts.push(
      t(
        s.menuItemsMarginDown && !s.menuItemsMarginUp
          ? "invoices.dishesSmallerMargin"
          : s.menuItemsMarginUp && !s.menuItemsMarginDown
            ? "invoices.dishesBiggerMargin"
            : "invoices.dishesDifferentMargin",
        { count: s.menuItems },
      ),
    );
  const changed = i.dryRun
    ? t("invoices.thisWouldChange", { parts: parts.join(", ") })
    : t("invoices.changed", { parts: parts.join(", ") });
  return !s.recipes && !s.menuItems ? `${changed} ${t("invoices.noRecipeOrDishUsesThese")}` : changed;
}

function ImpactView({ impact, currency }: { impact: Impact; currency: string }) {
  const arrow = (d: Delta, fmt: (n: number) => string) =>
    d.old != null && d.new != null ? `${fmt(d.old)} → ${fmt(d.new)}` : d.new != null ? fmt(d.new) : "–";
  const m = (n: number) => money(n, currency);
  return (
    <>
      {impact.ingredients.length ? <h2 className="fc-h2">{t("invoices.prices")}</h2> : null}
      {impact.ingredients.map((x) => (
        <Line
          key={x.name}
          status={x.unitChange?.change != null && x.unitChange.change > 0 ? "bad" : "good"}
          label={<strong>{x.name}</strong>}
          sub={
            x.created
              ? t("invoices.newIngredient3")
              : x.unitChange
                ? `${arrow(x.unitChange, m)} / ${unitShort(x.unitChange.per)}`
                : t("invoices.for", {
                    priceCents: m(x.after.priceCents),
                    packQty: qty(x.after.packQty),
                    packUnit: unitShort(x.after.packUnit),
                  })
          }
          value={x.unitChange?.percent != null ? signedPercent(x.unitChange.percent) : ""}
        />
      ))}
      {impact.recipes.length ? <h2 className="fc-h2">{t("invoices.recipesCostPerServing")}</h2> : null}
      {impact.recipes.map((r) => (
        <Line
          key={r.id}
          status={(r.costPerServing.change ?? 0) > 0 ? "bad" : "good"}
          label={<strong>{r.name}</strong>}
          sub={t("invoices.becauseOf", { costPerServing: arrow(r.costPerServing, m), join: r.ingredients.join(", ") })}
          value={r.costPerServing.percent != null ? signedPercent(r.costPerServing.percent) : ""}
        />
      ))}
      {impact.menuItems.length ? <h2 className="fc-h2">{t("invoices.dishesMargin")}</h2> : null}
      {impact.menuItems.map((d) => (
        <Line
          key={d.id}
          status={(d.margin.change ?? 0) < 0 ? "bad" : "good"}
          label={<strong>{d.name}</strong>}
          sub={
            d.margin.new != null
              ? t("invoices.margin", { cost: arrow(d.cost, m), margin: arrow(d.margin, m) })
              : t("invoices.noPriceSet", { cost: arrow(d.cost, m) })
          }
          value={
            d.marginPercent.old != null && d.marginPercent.new != null
              ? `${Math.round(d.marginPercent.old * 10) / 10}% → ${Math.round(d.marginPercent.new * 10) / 10}%`
              : ""
          }
        />
      ))}
    </>
  );
}

interface Applied {
  id: string;
  appliedAt: number;
  vendorName: string;
  filename: string;
  size: number;
  reader: string;
  number: string;
  date: string;
  lines: number;
  summary: Impact["summary"] | null;
}

export function InvoiceHistory({ go }: { go: (path: string) => void }) {
  const [list, setList] = useState<Applied[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Applied[]>("/kitchen/invoices").then(setList, (e) => setError(errorText(e)));
  }, []);
  return (
    <>
      <ScreenHeader kicker={t("invoices.ingredients")} title={t("invoices.earlierInvoices")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {list && !list.length ? <p>{t("invoices.noInvoicesWereImportedYet")}</p> : null}
        {(list ?? []).map((x) => (
          <Line
            key={x.id}
            label={
              <strong>
                {x.vendorName || t("invoices.noSupplier")}
                {x.number ? `, ${x.number}` : ""}
              </strong>
            }
            sub={[
              shortDate(x.appliedAt),
              t("invoices.nLines", { count: x.lines }),
              x.summary
                ? t("invoices.andAffected", {
                    recipes: t("invoices.nRecipes", { count: x.summary.recipes }),
                    menuItems: t("invoices.nDishes", { count: x.summary.menuItems }),
                  })
                : "",
            ]
              .filter(Boolean)
              .join(" · ")}
            value={
              <a href={`/api/kitchen/invoices/${x.id}/file`} download>
                {x.filename}
              </a>
            }
          />
        ))}
        <Actions>
          <Button onClick={() => go("prices/invoices")}>{t("invoices.importAnInvoice")}</Button>
          <Button variant="secondary" onClick={() => go("prices/suppliers")}>
            {t("invoices.compareSuppliers")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

interface SupplierRow {
  ingredientId: string;
  ingredient: string;
  per: string;
  spreadPercent: number;
  suppliers: {
    vendorName: string;
    unitCents: number;
    priceCents: number;
    packQty: number;
    packUnit: string;
    at: number;
    cheapest: boolean;
  }[];
  current: { vendorName: string } | null;
}

interface GroupRow {
  groupId: string;
  group: string;
  per: string;
  spreadPercent: number;
  leftOut: number;
  saving?: { spentCents: number; savingCents: number; vendorName: string } | null;
  offers: {
    vendorId: string;
    vendorName: string;
    ingredientId: string;
    ingredient: string;
    unitCents: number;
    priceCents: number;
    packQty: number;
    packUnit: string;
    cheapest: boolean;
    used: boolean;
  }[];
}
interface Comparison {
  groups: GroupRow[];
  invoices: number;
  data: SupplierRow[];
}

/** Says that two ingredients are the same product from different suppliers: they are then compared from the price list. */
function SameProductForm({ onSaved }: { onSaved: () => void }) {
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [name, setName] = useState("");
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
  }, [round]);
  const free = ingredients.filter((i) => !i.groupId);
  const options = [{ value: "", label: t("invoices.chooseAnIngredient") }, ...free.map((i) => ({ value: i.id, label: i.name }))];
  if (free.length < 2 && !saved) return null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = t("invoices.giveTheProductAName");
    if (!first) errs.first = t("invoices.chooseAnIngredient");
    if (!second || second === first) errs.second = t("invoices.chooseAnotherIngredient");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setSaved(null);
    try {
      await api("/kitchen/groups", { method: "POST", body: { name, ingredientIds: [first, second] } });
      setSaved(name.trim());
      setName("");
      setFirst("");
      setSecond("");
      setRound((n) => n + 1);
      onSaved();
    } catch (err) {
      const text = errorText(err);
      setErrors(err instanceof ApiError && err.field === "name" ? { name: text } : { second: text });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} noValidate aria-label={t("invoices.compareTwoIngredients")}>
      <h2 className="fc-h2">{t("invoices.compareTwoIngredients")}</h2>
      <p className="fc-line__sub">{t("invoices.compareTwoIngredientsHint")}</p>
      {saved ? <Notice tone="info">{t("invoices.nowCompared", { name: saved })}</Notice> : null}
      <TextField
        label={t("invoices.productName")}
        value={name}
        onChange={setName}
        error={errors.name}
        hint={t("invoices.productNameHint")}
        required
      />
      <SelectField
        label={t("invoices.firstIngredient")}
        value={first}
        onChange={setFirst}
        options={options}
        error={errors.first}
        required
      />
      <SelectField
        label={t("invoices.secondIngredient")}
        value={second}
        onChange={setSecond}
        options={options}
        error={errors.second}
        required
      />
      <Actions>
        <Button type="submit" variant="secondary" disabled={busy}>
          {t("invoices.compareThese")}
        </Button>
      </Actions>
    </form>
  );
}

/**
 * The same product at two or more suppliers (supplier statistics, phase 2): interchangeable ingredients of a group from the
 * price list, then what each supplier last charged for one ingredient on the invoices.
 */
export function SupplierComparison({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [all, setAll] = useState(false);
  const [data, setData] = useState<Comparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    api<Comparison>(`/kitchen/reports/suppliers/compare${all ? "?all=1" : ""}`).then(setData, (e) => setError(errorText(e)));
  }, [all, round]);
  const groups = data?.groups ?? [];
  const yearSaving = groups.reduce((sum, g) => sum + (g.saving?.savingCents ?? 0), 0);
  const spread = (percent: number) =>
    percent ? (
      <span className="fc-muted">{` · ${t("invoices.betweenCheapestAndDearest", { spreadPercent: Math.round(percent) })}`}</span>
    ) : null;
  return (
    <>
      <ScreenHeader kicker={t("invoices.ingredients")} title={t("invoices.compareSuppliers")} />
      <Body>
        <p className="fc-lead">{t("invoices.compareLead")}</p>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {data && !groups.length && !data.data.length ? <p>{t("invoices.nothingToCompareYet")}</p> : null}
        {groups.length ? <h2 className="fc-h2">{t("invoices.fromYourPriceList")}</h2> : null}
        {yearSaving > 0 ? <Notice>{t("invoices.savingAll", { saving: money(yearSaving, currency) })}</Notice> : null}
        {groups.map((g) => (
          <section key={g.groupId} className="fc-compare" aria-label={g.group}>
            <h3 className="fc-h2">
              {g.group}
              {spread(g.spreadPercent)}
            </h3>
            {g.offers.map((o) => (
              <LinkLine
                key={o.vendorId}
                href={`#prices/${o.ingredientId}`}
                onOpen={() => go(`prices/${o.ingredientId}`)}
                status={o.cheapest ? "good" : undefined}
                label={[
                  o.cheapest ? t("invoices.cheapest", { name: o.vendorName }) : o.vendorName,
                  o.used ? t("invoices.usedInRecipes") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                sub={t("invoices.offerOf", {
                  ingredient: o.ingredient,
                  priceCents: money(o.priceCents, currency),
                  packQty: qty(o.packQty),
                  packUnit: o.packUnit,
                })}
                value={`${money(o.unitCents, currency)} / ${unitShort(g.per)}`}
              />
            ))}
            <p className="fc-line__sub">
              {!g.saving
                ? t("invoices.savingUnknown")
                : g.saving.savingCents > 0
                  ? t("invoices.savingBySwitching", {
                      name: g.saving.vendorName,
                      saving: money(g.saving.savingCents, currency),
                      spent: money(g.saving.spentCents, currency),
                    })
                  : t("invoices.savingNone", { spent: money(g.saving.spentCents, currency) })}
            </p>
            {g.leftOut ? <p className="fc-line__sub">{t("invoices.leftOut", { count: g.leftOut })}</p> : null}
          </section>
        ))}
        {data?.data.length ? <h2 className="fc-h2">{t("invoices.fromYourInvoices")}</h2> : null}
        {data?.data.length ? <p className="fc-line__sub">{t("invoices.theLatestPriceEachSupplierCharged")}</p> : null}
        {(data?.data ?? []).map((r) => (
          <section key={r.ingredientId} className="fc-compare" aria-label={r.ingredient}>
            <h3 className="fc-h2">
              {r.ingredient}
              {spread(r.spreadPercent)}
            </h3>
            {r.suppliers.map((s) => (
              <Line
                key={s.vendorName}
                status={s.cheapest ? "good" : undefined}
                label={[
                  s.cheapest ? t("invoices.cheapest", { name: s.vendorName }) : s.vendorName,
                  r.current?.vendorName === s.vendorName ? t("invoices.inYourPriceList") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                sub={t("invoices.for2", {
                  priceCents: money(s.priceCents, currency),
                  packQty: qty(s.packQty),
                  packUnit: s.packUnit,
                  at: shortDate(s.at),
                })}
                value={`${money(s.unitCents, currency)} / ${unitShort(r.per)}`}
              />
            ))}
          </section>
        ))}
        {editsPrices(role) ? <SameProductForm onSaved={() => setRound((n) => n + 1)} /> : null}
        <Actions>
          {data && (groups.length || data.data.length) ? (
            <ButtonLink
              href={`/api/kitchen/reports/suppliers/compare?format=csv${all ? "&all=1" : ""}${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`}
              download
            >
              {t("invoices.downloadComparison")}
            </ButtonLink>
          ) : null}
          <Button variant="secondary" onClick={() => setAll((x) => !x)}>
            {all ? t("invoices.onlyIngredientsWithTwoOrMore") : t("invoices.alsoShowIngredientsFromOneSupplier")}
          </Button>
          <Button variant="secondary" onClick={() => go("prices/supplier-prices")}>
            {t("invoices.supplierPriceChanges")}
          </Button>
          <Button variant="secondary" onClick={() => go("prices")}>
            {t("invoices.backToPrices")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** Which readers may be used; the AI key is stored sealed and never shown again. */
export function InvoiceReaderSettings({ go }: { go: (path: string) => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [ocr, setOcr] = useState<"on" | "off">("off");
  const [provider, setProvider] = useState<"" | "anthropic" | "openai">("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const show = (x: Settings) => {
    setS(x);
    setOcr(x.ocr.enabled ? "on" : "off");
    setProvider(x.ai.provider);
    setModel(x.ai.model);
  };
  useEffect(() => {
    api<Settings>("/kitchen/invoices/settings").then(show, (e) => setErrors({ form: errorText(e) }));
  }, []);

  async function save(body: unknown, done: string) {
    setBusy(true);
    setErrors({});
    setStatus(null);
    try {
      show(await api<Settings>("/kitchen/invoices/settings", { method: "PUT", body }));
      setKey("");
      setStatus(done);
    } catch (err) {
      setErrors({ [err instanceof ApiError && err.field ? err.field : "form"]: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  /** Tries the key in the form, or the saved one when none is typed. Nothing is saved. */
  async function test() {
    setBusy(true);
    setTesting(true);
    setErrors({});
    setStatus(null);
    try {
      const answer = await api<{ ok: boolean; ms: number; model: string; error?: string }>("/kitchen/invoices/settings/test", {
        method: "POST",
        body: { provider, model, ...(key ? { key } : {}) },
      });
      const values = { name: chosen?.name ?? provider, model: answer.model, seconds: (answer.ms / 1000).toFixed(1) };
      if (!answer.ok) setErrors({ form: t("invoices.theTestDidnTWork", { error: answer.error ?? "" }) });
      else setStatus(key ? t("invoices.theKeyWorksSaveIt", values) : t("invoices.theKeyWorks", values));
    } catch (err) {
      setErrors({ [err instanceof ApiError && err.field ? err.field : "form"]: errorText(err) });
    } finally {
      setBusy(false);
      setTesting(false);
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(
      { ...(s?.ocr.fromEnvironment ? {} : { ocr: ocr === "on" }), ai: { provider, model, ...(key ? { key } : {}) } },
      t("invoices.saved"),
    );
  };
  const chosen = s?.ai.providers.find((p) => p.id === provider);
  return (
    <>
      <ScreenHeader kicker={t("invoices.invoices")} title={t("invoices.readerSettings")} />
      <Body>
        <p className="fc-lead">{t("invoices.theBuiltInReaderHandlesCsv")}</p>
        {!s ? (
          errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : (
            <p>{t("invoices.loading")}</p>
          )
        ) : (
          <form onSubmit={submit} noValidate>
            {errors.form ? (
              <Notice tone="error" toast>
                {errors.form}
              </Notice>
            ) : null}
            {status ? <Notice toast>{status}</Notice> : null}
            <SelectField
              label={t("invoices.tesseractPhotosAndScansOnThis")}
              value={ocr}
              onChange={setOcr}
              options={[
                { value: "on", label: t("invoices.useIt") },
                { value: "off", label: t("invoices.donTUseIt") },
              ]}
            />
            {s.ocr.fromEnvironment ? <p className="fc-muted">{t("invoices.switchedOnForTheWholeServer")}</p> : null}
            <SelectField
              label={t("invoices.aiReader")}
              value={provider}
              onChange={setProvider}
              options={[{ value: "", label: t("invoices.none") }, ...s.ai.providers.map((p) => ({ value: p.id, label: p.name }))]}
            />
            {provider ? (
              <>
                <TextField
                  label={t("invoices.apiKey")}
                  type="password"
                  value={key}
                  onChange={setKey}
                  error={errors["ai.key"]}
                  hint={
                    s.ai.keySet && s.ai.provider === provider
                      ? t("invoices.aKeyEndingInIsSaved", { replaceValue: s.ai.keyHint.replace(/•/g, "") })
                      : t("invoices.yourCompanySOwnKeyFrom")
                  }
                />
                <TextField
                  label={t("invoices.modelOptional")}
                  value={model}
                  onChange={setModel}
                  error={errors["ai.model"]}
                  hint={[
                    chosen?.defaultModel
                      ? t("invoices.leaveEmptyFor", { model: chosen.defaultModel })
                      : t("invoices.leaveEmptyForTheDefault"),
                    chosen && !chosen.pdf ? t("invoices.thisProviderReadsPhotosOnlyNot") : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                />
                {s.editable ? <p className="fc-muted">{t("invoices.testingAsksOneShortQuestion")}</p> : null}
              </>
            ) : null}
            <Actions>
              {s.editable ? (
                <Button type="submit" disabled={busy}>
                  {busy && !testing ? t("invoices.saving") : t("invoices.save")}
                </Button>
              ) : null}
              {s.editable && provider ? (
                <Button variant="secondary" onClick={() => void test()} disabled={busy}>
                  {testing ? t("invoices.testing") : t("invoices.testTheKey")}
                </Button>
              ) : null}
              {s.editable && s.ai.keySet ? (
                <Button
                  variant="secondary"
                  onClick={() => void save({ ai: { clear: true } }, t("invoices.theAiReaderKeyWasRemoved"))}
                  disabled={busy}
                >
                  {t("invoices.removeTheAiKey")}
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => go("prices/invoices")}>
                {t("invoices.backToTheInvoiceImport")}
              </Button>
            </Actions>
            {s.editable ? null : <p className="fc-muted">{t("invoices.onlyOwnersAndAdminsCanChange")}</p>}
          </form>
        )}
      </Body>
    </>
  );
}
