import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import { api, ApiError, countsStock } from "../api.ts";
import { money, parseNumber, qty, shortDate, signedPercent, UNITS } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";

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
  skip: boolean;
  target: string;
  name: string;
  price: string;
  packQty: string;
  packUnit: string;
  inQty: string;
  inUnit: string;
}

const NEW = "__new__";
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const decimal = (cents: number) =>
  new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }).format(cents / 100);
const VIA: Record<Line["match"]["via"], string> = {
  sku: "matched by article number",
  memory: "matched like last time",
  name: "matched by name",
  none: "not in the price list",
};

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
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => ({}))) as Preview & { error?: string; field?: string };
  if (!res.ok)
    throw new ApiError(
      res.status,
      data.error ?? (res.status === 413 ? "That file is too large (12 MB at most)." : "The file couldn't be read. Try again."),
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
      {link("prices/invoices/history", "Earlier invoices")} · {link("prices/suppliers", "Compare suppliers")}
      {settings ? <> · {link("prices/invoice-readers", "Reader settings")}</> : null}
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
  const [toStock, setToStock] = useState(false);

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
    if (!file) return setError("Choose the invoice file first.");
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
      setPreview(p);
      setChoices(
        p.lines.map((l) => ({
          skip: false,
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

  function linesToSend(): { lines: unknown[] } | { problem: string } {
    const lines: unknown[] = [];
    for (const [i, c] of choices.entries()) {
      const l = preview!.lines[i]!;
      if (c.skip) {
        lines.push({ skip: true });
        continue;
      }
      const price = parseNumber(c.price);
      const pq = parseNumber(c.packQty);
      const n = i + 1;
      if (price == null || price <= 0) return { problem: `Line ${n}: enter a price above 0.` };
      if (pq == null || pq <= 0) return { problem: `Line ${n}: enter how much is in the pack.` };
      if (c.target === NEW && !c.name.trim()) return { problem: `Line ${n}: name the new ingredient, or pick one from the list.` };
      const inQty = toStock && c.inQty.trim() ? parseNumber(c.inQty) : null;
      if (toStock && c.inQty.trim() && (inQty == null || inQty <= 0))
        return { problem: `Line ${n}: enter how much came in, or leave it empty to keep it out of stock.` };
      lines.push({
        ...(c.target === NEW ? { name: c.name.trim(), create: true } : { ingredientId: c.target }),
        priceCents: Math.round(price * 100),
        packQty: pq,
        packUnit: c.packUnit,
        sku: l.sku,
        description: l.description,
        ...(inQty != null ? { received: { qty: inQty, unit: c.inUnit } } : {}),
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
          body: { id: preview!.id, ...vendor, lines: out.lines, dryRun, toStock: toStock && !dryRun },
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
        label="Supplier"
        value={vendorId}
        onChange={setVendorId}
        options={[
          { value: "", label: preview ? "No supplier" : "Read it from the invoice" },
          ...vendors.map((v) => ({ value: v.id, label: v.name })),
          { value: NEW, label: "Another supplier…" },
        ]}
      />
      {vendorId === NEW ? (
        <TextField
          label="Supplier name"
          value={vendorName}
          onChange={setVendorName}
          hint="Added to your vendors when you update the prices"
        />
      ) : null}
    </>
  );

  if (impact && !impact.dryRun) {
    return (
      <>
        <ScreenHeader kicker="Invoice" title="Prices updated" />
        <Body>
          {error ? <Notice tone="error">{error}</Notice> : null}
          {undone ? (
            <Notice>
              The price changes were undone. The invoice stays in the list of earlier invoices.
              {impact.stock?.received.length ? " The delivery stays in stock: take it off by counting again if it was wrong." : ""}
            </Notice>
          ) : (
            <Notice>{summaryText(impact)}</Notice>
          )}
          {impact.stock ? <StockResult stock={impact.stock} /> : null}
          <ImpactView impact={impact} currency={currency} />
          <Actions>
            <Button onClick={() => go("prices")}>Back to prices</Button>
            {!undone && impact.batchId ? (
              <Button variant="secondary" onClick={() => void undo()} disabled={busy != null}>
                {busy === "undo" ? "Undoing…" : "Undo these price changes"}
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
              Import another invoice
            </Button>
          </Actions>
        </Body>
      </>
    );
  }

  if (preview) {
    const active = choices.filter((c) => !c.skip).length;
    return (
      <>
        <ScreenHeader kicker={`Invoice ${preview.number || preview.file.name}`} title="Check the lines" />
        <Body>
          <p className="fc-lead">
            {plural(preview.lines.length, "line was", "lines were")} read{preview.date ? ` (invoice date ${preview.date})` : ""}. Check that
            each one points at the right ingredient and pack, then update the prices. Nothing has changed yet.
          </p>
          {preview.warnings.map((w) => (
            <Notice key={w} tone="error">
              {w}
            </Notice>
          ))}
          {preview.duplicates.length ? (
            <Notice>
              More than one line matched {preview.duplicates.join(", ")}. The last of those lines sets the price; skip the others if they
              are not the same product.
            </Notice>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
          {vendorSelect}
          <ol className="fc-invoice">
            {preview.lines.map((l, i) => {
              const c = choices[i]!;
              const options = [
                ...l.match.candidates.map((x) => ({ value: x.id, label: x.name })),
                ...byName.filter((x) => !l.match.candidates.some((y) => y.id === x.id)).map((x) => ({ value: x.id, label: x.name })),
                { value: NEW, label: "New ingredient…" },
              ];
              return (
                <li key={l.i} className={`fc-invoice__line${c.skip ? " fc-invoice__line--skip" : ""}`}>
                  <div className="fc-invoice__head">
                    <strong>{l.description}</strong>
                    <span className="fc-muted">
                      {[
                        l.sku ? `Article ${l.sku}` : "",
                        l.quantity != null
                          ? `${qty(l.quantity)}${l.quantityUnit ? ` ${l.quantityUnit}` : ""} × ${money(l.invoiceUnitPriceCents, currency)}`
                          : money(l.invoiceUnitPriceCents, currency),
                        VIA[l.match.via],
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <label className="fc-check">
                    <input type="checkbox" checked={c.skip} onChange={(e) => setChoice(i, { skip: e.target.checked })} /> Skip this line
                  </label>
                  {c.skip ? null : (
                    <>
                      <SelectField label="Ingredient" value={c.target} onChange={(v) => setChoice(i, { target: v })} options={options} />
                      {c.target === NEW ? (
                        <TextField label="Name of the new ingredient" value={c.name} onChange={(v) => setChoice(i, { name: v })} />
                      ) : null}
                      <div className="fc-row">
                        <TextField
                          label="Price per pack"
                          value={c.price}
                          onChange={(v) => setChoice(i, { price: v })}
                          inputMode="decimal"
                        />
                        <TextField label="Pack size" value={c.packQty} onChange={(v) => setChoice(i, { packQty: v })} inputMode="decimal" />
                        <SelectField
                          label="Unit"
                          value={c.packUnit}
                          onChange={(v) => setChoice(i, { packUnit: v })}
                          options={UNITS.map((u) => ({ value: u, label: u }))}
                        />
                      </div>
                      <p className="fc-muted">
                        {l.new.assumed
                          ? "The pack size isn't on the invoice, so it was taken from the price list. Check it. "
                          : l.new.from === "description"
                            ? "Pack size read from the description. "
                            : ""}
                        {l.old && c.target === l.match.ingredientId
                          ? `Now ${money(l.old.priceCents, currency)} for ${qty(l.old.packQty)} ${l.old.packUnit}${l.old.unitPrice ? ` (${money(l.old.unitPrice.cents, currency)} / ${l.old.unitPrice.per})` : ""}.`
                          : ""}
                      </p>
                      {toStock ? (
                        <div className="fc-row">
                          <TextField
                            label="Came in"
                            value={c.inQty}
                            onChange={(v) => setChoice(i, { inQty: v })}
                            inputMode="decimal"
                            hint="Empty keeps it out of stock"
                          />
                          <SelectField
                            label="Unit"
                            value={c.inUnit}
                            onChange={(v) => setChoice(i, { inUnit: v })}
                            options={UNITS.map((u) => ({ value: u, label: u }))}
                          />
                        </div>
                      ) : null}
                    </>
                  )}
                </li>
              );
            })}
          </ol>
          {countsStock(role) ? (
            <label className="fc-check">
              <input
                type="checkbox"
                checked={toStock}
                onChange={(e) => {
                  setToStock(e.target.checked);
                  setImpact(null);
                }}
              />{" "}
              Also put what came in into stock
            </label>
          ) : null}
          {impact ? (
            <>
              <h2 className="fc-h2">If you update the prices</h2>
              <Notice>{summaryText(impact)}</Notice>
              <ImpactView impact={impact} currency={currency} />
            </>
          ) : null}
          <Actions>
            <Button onClick={() => void apply(false)} disabled={busy != null || !active}>
              {busy === "apply" ? "Updating…" : `Update ${plural(active, "price", "prices")}`}
            </Button>
            <Button variant="secondary" onClick={() => void apply(true)} disabled={busy != null || !active}>
              {busy === "check" ? "Working it out…" : "Show the effect first"}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setPreview(null);
                setImpact(null);
              }}
            >
              Read another file
            </Button>
          </Actions>
        </Body>
      </>
    );
  }

  return (
    <>
      <ScreenHeader kicker="Prices" title="Import an invoice" />
      <Body>
        <p className="fc-lead">
          Read a supplier's invoice or delivery note, check the lines, and update your prices in one go. You see what it does to your
          recipes and dishes before anything changes.
        </p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {!settings ? (
          <p>Loading…</p>
        ) : (
          <form onSubmit={read} noValidate>
            <label className="fc-button fc-button--secondary fc-file">
              {file ? `File: ${file.name}` : "Choose a file or take a photo"}
              <input
                type="file"
                accept=".pdf,.csv,.xlsx,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/*"
                onChange={pick}
              />
            </label>
            <p className="fc-muted">PDF, Excel (.xlsx), CSV, or a photo (JPG, PNG, WebP). Up to 12 MB.</p>
            <SelectField
              label="Read it with"
              value={reader}
              onChange={setReader}
              options={settings.readers.filter((r) => r.available).map((r) => ({ value: r.id, label: r.name }))}
            />
            <p className="fc-muted">{settings.readers.find((r) => r.id === reader)?.note}</p>
            {vendorSelect}
            <Actions>
              <Button type="submit" disabled={busy != null || !file}>
                {busy === "read" ? (reader === "builtin" ? "Reading…" : "Reading, this can take a minute…") : "Read the invoice"}
              </Button>
              <Button variant="secondary" onClick={() => go("prices")}>
                Cancel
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
  const why = (r: string) => (r === "not counted in stock" ? "not counted in stock" : "its unit doesn't fit the stock unit");
  return (
    <>
      <h2 className="fc-h2">Into stock</h2>
      {stock.received.map((r, i) => (
        <Line key={`${r.ingredientId}-${i}`} label={<strong>{r.name}</strong>} value={`+${qty(r.qty)} ${r.unit}`} />
      ))}
      {stock.received.length === 0 ? <p className="fc-muted">Nothing went into stock.</p> : null}
      {stock.skipped.length ? (
        <p className="fc-muted">Left out: {stock.skipped.map((s) => `${s.name} (${why(s.reason)})`).join(", ")}.</p>
      ) : null}
    </>
  );
}

function summaryText(i: Impact) {
  const s = i.summary;
  const parts = [
    `${plural(s.ingredients, "price", "prices")}${s.newIngredients ? ` (${plural(s.newIngredients, "new ingredient", "new ingredients")})` : ""}`,
  ];
  if (s.recipes)
    parts.push(
      `${plural(s.recipes, "recipe costs", "recipes cost")} ${s.recipesCostUp && !s.recipesCostDown ? "more" : s.recipesCostDown && !s.recipesCostUp ? "less" : "differently"}`,
    );
  if (s.menuItems)
    parts.push(
      `${plural(s.menuItems, "dish has", "dishes have")} ${s.menuItemsMarginDown && !s.menuItemsMarginUp ? "a smaller margin" : s.menuItemsMarginUp && !s.menuItemsMarginDown ? "a bigger margin" : "a different margin"}`,
    );
  return `${i.dryRun ? "This would change" : "Changed"} ${parts.join(", ")}.${!s.recipes && !s.menuItems ? " No recipe or dish uses these ingredients yet." : ""}`;
}

function ImpactView({ impact, currency }: { impact: Impact; currency: string }) {
  const arrow = (d: Delta, fmt: (n: number) => string) =>
    d.old != null && d.new != null ? `${fmt(d.old)} → ${fmt(d.new)}` : d.new != null ? fmt(d.new) : "–";
  const m = (n: number) => money(n, currency);
  return (
    <>
      {impact.ingredients.length ? <h2 className="fc-h2">Prices</h2> : null}
      {impact.ingredients.map((x) => (
        <Line
          key={x.name}
          status={x.unitChange?.change != null && x.unitChange.change > 0 ? "bad" : "good"}
          label={<strong>{x.name}</strong>}
          sub={
            x.created
              ? "New ingredient"
              : x.unitChange
                ? `${arrow(x.unitChange, m)} / ${x.unitChange.per}`
                : `${m(x.after.priceCents)} for ${qty(x.after.packQty)} ${x.after.packUnit}`
          }
          value={x.unitChange?.percent != null ? signedPercent(x.unitChange.percent) : ""}
        />
      ))}
      {impact.recipes.length ? <h2 className="fc-h2">Recipes, cost per serving</h2> : null}
      {impact.recipes.map((r) => (
        <Line
          key={r.id}
          status={(r.costPerServing.change ?? 0) > 0 ? "bad" : "good"}
          label={<strong>{r.name}</strong>}
          sub={`${arrow(r.costPerServing, m)} · because of ${r.ingredients.join(", ")}`}
          value={r.costPerServing.percent != null ? signedPercent(r.costPerServing.percent) : ""}
        />
      ))}
      {impact.menuItems.length ? <h2 className="fc-h2">Dishes, margin</h2> : null}
      {impact.menuItems.map((d) => (
        <Line
          key={d.id}
          status={(d.margin.change ?? 0) < 0 ? "bad" : "good"}
          label={<strong>{d.name}</strong>}
          sub={`Cost ${arrow(d.cost, m)}${d.margin.new != null ? ` · margin ${arrow(d.margin, m)}` : " · no price set"}`}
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
      <ScreenHeader kicker="Prices" title="Earlier invoices" />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {list && !list.length ? <p>No invoices were imported yet.</p> : null}
        {(list ?? []).map((x) => (
          <Line
            key={x.id}
            label={
              <strong>
                {x.vendorName || "No supplier"}
                {x.number ? `, ${x.number}` : ""}
              </strong>
            }
            sub={`${shortDate(x.appliedAt)} · ${plural(x.lines, "line", "lines")}${x.summary ? ` · ${plural(x.summary.recipes, "recipe", "recipes")} and ${plural(x.summary.menuItems, "dish", "dishes")} affected` : ""}`}
            value={
              <a href={`/api/kitchen/invoices/${x.id}/file`} download>
                {x.filename}
              </a>
            }
          />
        ))}
        <Actions>
          <Button onClick={() => go("prices/invoices")}>Import an invoice</Button>
          <Button variant="secondary" onClick={() => go("prices/suppliers")}>
            Compare suppliers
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

export function SupplierComparison({ currency, go }: { currency: string; go: (path: string) => void }) {
  const [all, setAll] = useState(false);
  const [data, setData] = useState<{ invoices: number; data: SupplierRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ invoices: number; data: SupplierRow[] }>(`/kitchen/invoices/suppliers${all ? "?all=1" : ""}`).then(setData, (e) =>
      setError(errorText(e)),
    );
  }, [all]);
  return (
    <>
      <ScreenHeader kicker="Prices" title="Compare suppliers" />
      <Body>
        <p className="fc-lead">
          The latest price each supplier charged per kg, litre or piece, from the invoices you imported with a supplier name.
        </p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {data && !data.data.length ? (
          <p>
            {data.invoices
              ? "No ingredient was bought from two suppliers yet."
              : "Import invoices with a supplier name to compare prices here."}
          </p>
        ) : null}
        {(data?.data ?? []).map((r) => (
          <div key={r.ingredientId} className="fc-compare">
            <h2 className="fc-h2">
              {r.ingredient}
              {r.spreadPercent ? <span className="fc-muted"> · {Math.round(r.spreadPercent)}% between cheapest and dearest</span> : null}
            </h2>
            {r.suppliers.map((s) => (
              <Line
                key={s.vendorName}
                status={s.cheapest ? "good" : undefined}
                label={
                  <>
                    {s.vendorName}
                    {s.cheapest ? " (cheapest)" : ""}
                    {r.current?.vendorName === s.vendorName ? " · in your price list" : ""}
                  </>
                }
                sub={`${money(s.priceCents, currency)} for ${qty(s.packQty)} ${s.packUnit} · ${shortDate(s.at)}`}
                value={`${money(s.unitCents, currency)} / ${r.per}`}
              />
            ))}
          </div>
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => setAll((x) => !x)}>
            {all ? "Only ingredients with two or more suppliers" : "Also show ingredients from one supplier"}
          </Button>
          <Button variant="secondary" onClick={() => go("prices/invoices")}>
            Import an invoice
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
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save({ ...(s?.ocr.fromEnvironment ? {} : { ocr: ocr === "on" }), ai: { provider, model, ...(key ? { key } : {}) } }, "Saved.");
  };
  const chosen = s?.ai.providers.find((p) => p.id === provider);
  return (
    <>
      <ScreenHeader kicker="Invoices" title="Reader settings" />
      <Body>
        <p className="fc-lead">
          The built-in reader handles CSV, Excel and PDFs with text. For photos and scans, switch on Tesseract (reads on this server) or add
          a key for an AI reader (the file is sent to that company).
        </p>
        {!s ? (
          errors.form ? (
            <Notice tone="error">{errors.form}</Notice>
          ) : (
            <p>Loading…</p>
          )
        ) : (
          <form onSubmit={submit} noValidate>
            {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
            {status ? <Notice>{status}</Notice> : null}
            <SelectField
              label="Tesseract (photos and scans, on this server)"
              value={ocr}
              onChange={setOcr}
              options={[
                { value: "on", label: "Use it" },
                { value: "off", label: "Don't use it" },
              ]}
            />
            {s.ocr.fromEnvironment ? <p className="fc-muted">Switched on for the whole server (FOODCOST_OCR=tesseract).</p> : null}
            <SelectField
              label="AI reader"
              value={provider}
              onChange={setProvider}
              options={[{ value: "", label: "None" }, ...s.ai.providers.map((p) => ({ value: p.id, label: p.name }))]}
            />
            {provider ? (
              <>
                <TextField
                  label="API key"
                  type="password"
                  value={key}
                  onChange={setKey}
                  error={errors["ai.key"]}
                  hint={
                    s.ai.keySet && s.ai.provider === provider
                      ? `A key ending in ${s.ai.keyHint.replace(/•/g, "")} is saved. Type a new one only to replace it.`
                      : "Your company's own key from that provider. It is stored encrypted."
                  }
                />
                <TextField
                  label="Model (optional)"
                  value={model}
                  onChange={setModel}
                  error={errors["ai.model"]}
                  hint={`Leave empty for ${chosen?.defaultModel ?? "the default"}.${chosen && !chosen.pdf ? " This provider reads photos only, not PDFs." : ""}`}
                />
              </>
            ) : null}
            <Actions>
              {s.editable ? (
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving…" : "Save"}
                </Button>
              ) : null}
              {s.editable && s.ai.keySet ? (
                <Button
                  variant="secondary"
                  onClick={() => void save({ ai: { clear: true } }, "The AI reader key was removed.")}
                  disabled={busy}
                >
                  Remove the AI key
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => go("prices/invoices")}>
                Back to the invoice import
              </Button>
            </Actions>
            {s.editable ? null : <p className="fc-muted">Only owners and admins can change these settings.</p>}
          </form>
        )}
      </Body>
    </>
  );
}
