import { useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  Line,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  couldNotTellIfSaved,
  textsOf,
  useAttemptId,
  useToast,
  unitShort,
  wasteName,
} from "@foodcost/ui";
import { api, ApiError, countsStock, editsPrices, setsUpStock } from "../api.ts";
import { parseNumber, qty as fmtQty, unitOptions } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";
import { BarcodeInput, Ean13 } from "./Scanner.tsx";
import en from "../locales/en/barcodes.json";

const t = textsOf("web", en);

/** Barcodes on ingredients, scanning in the stock room, and the barcode services (ported from the old app). */
interface Barcode {
  id: string;
  code: string;
  ingredientId: string;
  ingredient: string;
  label: string | null;
  internal: boolean;
  packId?: string | null;
  packQty?: number | null;
  packUnit?: string | null;
  vendorId?: string | null;
  vendor?: string | null;
}
interface Product {
  name: string;
  brand: string;
  category: string;
  packSize: number | null;
  unit: string | null;
  sizeText: string;
}
type Lookup =
  | { code: string; known: true; barcode: Barcode }
  | {
      code: string;
      known: false;
      found: boolean;
      source: string | null;
      product: Product | null;
      tried: { service: string; result: string; error?: string }[];
    };
interface StockView {
  locations: { id: string; name: string }[];
  items: { id: string; ingredientId: string; name: string; unit: string; levels: Record<string, number>; total: number }[];
}
const SERVICE_NAMES = (): Record<string, string> => ({
  off: t("barcodes.openFoodFacts"),
  upcitemdb: "UPCitemdb",
  goupc: "Go-UPC",
  barcodelookup: t("barcodes.barcodeLookup"),
  custom: t("barcodes.yourCustomService"),
});
const errorText = (e: unknown) => (e instanceof Error ? e.message : t("barcodes.somethingWentWrong"));

/** The codes on one ingredient, under its form. */
export function IngredientBarcodes({ ingredientId }: { ingredientId: string }) {
  const [codes, setCodes] = useState<Barcode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [packs, setPacks] = useState<{ id: string; qty: number; unit: string }[]>([]);
  const [vendors, setVendors] = useState<{ id: string; name: string; archived?: boolean }[]>([]);
  // What a code that is added next is on: left empty, it is the ingredient's first pack and no supplier.
  const [newPack, setNewPack] = useState("");
  const [newVendor, setNewVendor] = useState("");
  const load = () =>
    api<Barcode[]>(`/kitchen/barcodes?ingredientId=${encodeURIComponent(ingredientId)}`).then(setCodes, (e) => setError(errorText(e)));
  useEffect(() => {
    api<{ id: string; qty: number; unit: string }[]>(`/kitchen/packs?ingredientId=${encodeURIComponent(ingredientId)}`).then(
      setPacks,
      () => {},
    );
    api<{ id: string; name: string; archived?: boolean }[]>("/kitchen/vendors").then(setVendors, () => {});
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the ingredient changes
  }, [ingredientId]);
  async function add(code: string | null) {
    setBusy(true);
    setError(null);
    try {
      await api("/kitchen/barcodes", {
        method: "POST",
        body: { ingredientId, code, packId: newPack || null, vendorId: newVendor || null },
      });
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function change(id: string, patch: { packId?: string | null; vendorId?: string | null }) {
    setBusy(true);
    setError(null);
    try {
      await api(`/kitchen/barcodes/${id}`, { method: "PUT", body: patch });
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const packOptions = [
    { value: "", label: t("barcodes.firstPack") },
    ...packs.map((p) => ({ value: p.id, label: `${fmtQty(p.qty)} ${unitShort(p.unit)}` })),
  ];
  const vendorOptions = [
    { value: "", label: t("barcodes.noSupplier") },
    ...vendors.filter((v) => !v.archived).map((v) => ({ value: v.id, label: v.name })),
  ];
  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`/kitchen/barcodes/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="fc-barcodes">
      <h2 className="fc-h2">{t("barcodes.barcodes")}</h2>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {codes?.length === 0 ? <p className="fc-muted">{t("barcodes.noBarcodesYetAddTheOne")}</p> : null}
      <ul className="fc-barcodes__list">
        {codes?.map((b) => (
          <li key={b.id}>
            <div>
              <strong>{b.code}</strong>
              <span className="fc-muted">{[b.internal ? t("barcodes.inStoreCode") : "", b.label ?? ""].filter(Boolean).join(" · ")}</span>
              {b.internal ? <Ean13 code={b.code} /> : null}
              {packs.length > 0 ? (
                <SelectField
                  label={t("barcodes.packOfCode", { code: b.code })}
                  value={b.packId ?? ""}
                  onChange={(v) => void change(b.id, { packId: v || null })}
                  options={packOptions}
                />
              ) : null}
              {vendors.length > 0 ? (
                <SelectField
                  label={t("barcodes.supplierOfCode", { code: b.code })}
                  value={b.vendorId ?? ""}
                  onChange={(v) => void change(b.id, { vendorId: v || null })}
                  options={vendorOptions}
                />
              ) : null}
            </div>
            <button
              type="button"
              className="fc-photos__btn"
              onClick={() => void remove(b.id)}
              disabled={busy}
              aria-label={t("barcodes.removeBarcode", { code: b.code })}
            >
              {t("barcodes.remove")}
            </button>
          </li>
        ))}
      </ul>
      {packs.length > 0 ? (
        <SelectField label={t("barcodes.newCodeIsOn")} value={newPack} onChange={setNewPack} options={packOptions} />
      ) : null}
      {vendors.length > 0 ? (
        <SelectField label={t("barcodes.newCodeIsFrom")} value={newVendor} onChange={setNewVendor} options={vendorOptions} />
      ) : null}
      <BarcodeInput label={t("barcodes.addABarcode")} onCode={(c) => void add(c)} busy={busy} />
      <Button variant="secondary" onClick={() => void add(null)} disabled={busy}>
        {t("barcodes.makeAnInStoreCode")}
      </Button>
    </section>
  );
}

/** Scan a pack: a known code shows its stock and what can be done; an unknown one can be added to the price list. */
export function ScanScreen({ role, currency, go }: { role: string; currency: string; go: (path: string) => void }) {
  const [result, setResult] = useState<Lookup | null>(null);
  const [stock, setStock] = useState<StockView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  async function find(code: string) {
    setBusy(true);
    setError(null);
    setResult(null);
    setDone(null);
    try {
      const [r, s] = await Promise.all([
        api<Lookup>(`/kitchen/barcodes/lookup?code=${encodeURIComponent(code)}`),
        api<StockView>("/kitchen/stock").catch(() => null),
      ]);
      setResult(r);
      setStock(s);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("barcodes.stock")} title={t("barcodes.scanABarcode")} />
      <Body>
        <BarcodeInput onCode={(c) => void find(c)} busy={busy} autoFocus />
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {done ? <Notice toast>{done}</Notice> : null}
        {result?.known ? (
          <KnownCode
            key={result.code}
            barcode={result.barcode}
            stock={stock}
            role={role}
            onDone={(msg) => {
              setDone(msg);
              setResult(null);
            }}
            go={go}
          />
        ) : null}
        {result && !result.known ? (
          <UnknownCode
            key={result.code}
            lookup={result}
            role={role}
            currency={currency}
            onLinked={(b) => setResult({ code: b.code, known: true, barcode: b })}
          />
        ) : null}
        <Actions>
          {setsUpStock(role) ? (
            <Button variant="secondary" onClick={() => go("stock/barcode-services")}>
              {t("barcodes.barcodeServices")}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => go("stock")}>
            {t("barcodes.backToStock")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

function KnownCode({
  barcode,
  stock,
  role,
  onDone,
  go,
}: {
  barcode: Barcode;
  stock: StockView | null;
  role: string;
  onDone: (msg: string) => void;
  go: (path: string) => void;
}) {
  const item = stock?.items.find((i) => i.ingredientId === barcode.ingredientId);
  const [what, setWhat] = useState<"received" | "wasted" | "count">("received");
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState(item?.unit ?? "each");
  const [location, setLocation] = useState(stock?.locations.find((l) => item?.levels[l.id] != null)?.id ?? stock?.locations[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (what === "wasted") api<string[]>("/kitchen/stock/waste-reasons").then(setReasons, () => {});
  }, [what]);
  const attempt = useAttemptId();
  const where = (id: string) => stock?.locations.find((l) => l.id === id)?.name ?? "";

  async function save(e: FormEvent) {
    e.preventDefault();
    const n = parseNumber(amount);
    if (n == null || n < 0 || (what !== "count" && n === 0))
      return setError(what === "count" ? t("barcodes.enterHowMuchThereIs0") : t("barcodes.enterAnAmountAbove0"));
    if (what === "wasted" && !reason) return setError(t("barcodes.chooseWhyItWasThrownAway"));
    setBusy(true);
    setError(null);
    try {
      if (what === "count") {
        await api("/kitchen/stock/count", { method: "PUT", body: { itemId: item!.id, locationId: location, qty: n } });
        onDone(
          t("barcodes.countedOfIn", {
            n: fmtQty(n),
            unit: unitShort(item!.unit),
            ingredient: barcode.ingredient,
            location: where(location),
          }),
        );
      } else {
        const sent = {
          kind: what,
          ingredientId: barcode.ingredientId,
          qty: n,
          unit,
          ...(what === "received" ? { locationId: location } : {}),
          ...(what === "wasted" ? { reason } : {}),
        };
        const r = await api<{ moves: { qty: number; unit: string }[]; short: { qty: number; unit: string }[] }>("/kitchen/stock/used", {
          method: "POST",
          body: { ...sent, eventId: attempt.idFor(sent) },
        });
        attempt.settled();
        const moved = r.moves.reduce((a, m) => a + m.qty, 0);
        onDone(
          what === "received"
            ? t("barcodes.addedOfTo", {
                moved: fmtQty(moved),
                unit: unitShort(item!.unit),
                ingredient: barcode.ingredient,
                location: where(location),
              })
            : [
                t("barcodes.tookOfOffStockAsThrown", { moved: fmtQty(moved), unit: item!.unit, ingredient: barcode.ingredient }),
                r.short.length
                  ? t("barcodes.moreThanTheStockSaidCount", { qty: fmtQty(r.short[0]!.qty), unit: unitShort(r.short[0]!.unit) })
                  : "",
              ]
                .filter(Boolean)
                .join(" "),
        );
      }
    } catch (err) {
      // No answer: it may have been saved, and trying again is safe. Any answer ends this attempt's id.
      if (err instanceof ApiError && err.status === 0) setError(couldNotTellIfSaved());
      else {
        attempt.settled();
        setError(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="fc-scanresult">
      <h2 className="fc-h2">{barcode.ingredient}</h2>
      {barcode.label ? <p className="fc-muted">{barcode.label}</p> : null}
      {!item ? (
        <>
          <Notice>{t("barcodes.thisIngredientIsnTKeptTrack")}</Notice>
          {setsUpStock(role) ? (
            <Button variant="secondary" onClick={() => go("stock/items")}>
              {t("barcodes.keepTrackOfIt")}
            </Button>
          ) : null}
        </>
      ) : (
        <>
          {stock!.locations
            .filter((l) => item.levels[l.id] != null)
            .map((l) => (
              <Line key={l.id} label={l.name} value={`${fmtQty(item.levels[l.id]!)} ${unitShort(item.unit)}`} />
            ))}
          {countsStock(role) ? (
            <form onSubmit={save} noValidate>
              {error ? (
                <Notice tone="error" toast>
                  {error}
                </Notice>
              ) : null}
              <SelectField
                label={t("barcodes.whatHappened")}
                value={what}
                onChange={setWhat}
                options={[
                  { value: "received", label: t("barcodes.itCameIn") },
                  { value: "wasted", label: t("barcodes.itWasThrownAway") },
                  { value: "count", label: t("barcodes.iCountedIt") },
                ]}
              />
              <div className="fc-row">
                <TextField
                  label={what === "count" ? t("barcodes.howMuchIsThere", { unit: unitShort(item.unit) }) : t("barcodes.amount")}
                  value={amount}
                  onChange={setAmount}
                  inputMode="decimal"
                />
                {what === "count" ? null : (
                  <SelectField label={t("barcodes.unit")} value={unit} onChange={setUnit} options={unitOptions()} />
                )}
              </div>
              {what === "wasted" ? (
                <SelectField
                  label={t("barcodes.why")}
                  value={reason}
                  onChange={setReason}
                  options={[{ value: "", label: "" }, ...reasons.map((r) => ({ value: r, label: wasteName(r) }))]}
                />
              ) : (
                <SelectField
                  label={t("barcodes.where")}
                  value={location}
                  onChange={setLocation}
                  options={stock!.locations.map((l) => ({ value: l.id, label: l.name }))}
                />
              )}
              <Actions>
                <Button type="submit" disabled={busy}>
                  {busy ? t("barcodes.saving") : t("barcodes.save")}
                </Button>
              </Actions>
            </form>
          ) : null}
        </>
      )}
    </section>
  );
}

function UnknownCode({
  lookup,
  role,
  currency,
  onLinked,
}: {
  lookup: Extract<Lookup, { known: false }>;
  role: string;
  currency: string;
  onLinked: (b: Barcode) => void;
}) {
  const p = lookup.product;
  const [mode, setMode] = useState<"new" | "link">("new");
  const [name, setName] = useState(
    p ? [p.brand && !p.name.toLowerCase().includes(p.brand.toLowerCase()) ? p.brand : "", p.name].filter(Boolean).join(" ") : "",
  );
  const [price, setPrice] = useState("");
  const [packQty, setPackQty] = useState(p?.packSize ? String(p.packSize) : "");
  const [unit, setUnit] = useState(p?.unit ?? "each");
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [pick, setPick] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
  }, []);
  const failed = lookup.tried.filter((tried) => tried.result === "error");

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      let body: unknown;
      if (mode === "link") {
        if (!pick) {
          setErrors({ pick: t("barcodes.chooseAnIngredient") });
          return;
        }
        body = { ingredientId: pick, code: lookup.code };
      } else {
        const cents = price.trim() ? Math.round((parseNumber(price) ?? NaN) * 100) : null;
        const q = parseNumber(packQty);
        if (cents != null && !(cents >= 0)) {
          setErrors({ price: t("barcodes.enterThePriceAsANumber") });
          return;
        }
        body = {
          code: lookup.code,
          create: { name, category: p?.category || null, ...(cents != null && q ? { pack: { priceCents: cents, qty: q, unit } } : {}) },
        };
      }
      onLinked(await api<Barcode>("/kitchen/barcodes", { method: "POST", body }));
    } catch (err) {
      setErrors({ [err instanceof ApiError && err.field === "name" ? "name" : "form"]: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="fc-scanresult">
      <h2 className="fc-h2">{p ? p.name : t("barcodes.unknownBarcode")}</h2>
      {p ? (
        <p className="fc-muted">
          {[p.brand, p.sizeText, t("barcodes.foundIn", { value: SERVICE_NAMES()[lookup.source ?? ""] ?? lookup.source })]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : (
        <p className="fc-lead">
          {lookup.tried.length
            ? t("barcodes.andTheBarcodeServicesDonT", { code: lookup.code })
            : t("barcodes.isnTOnAnyIngredient", { code: lookup.code })}
        </p>
      )}
      {failed.length ? (
        <Notice>{failed.map((tried) => `${SERVICE_NAMES()[tried.service] ?? tried.service}: ${tried.error}`).join(" ")}</Notice>
      ) : null}
      {editsPrices(role) ? (
        <form onSubmit={save} noValidate>
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
          <SelectField
            label={t("barcodes.addThisBarcodeTo")}
            value={mode}
            onChange={setMode}
            options={[
              { value: "new", label: t("barcodes.aNewIngredient") },
              { value: "link", label: t("barcodes.anIngredientInThePriceList") },
            ]}
          />
          {mode === "link" ? (
            <SelectField
              label={t("barcodes.ingredient")}
              value={pick}
              onChange={setPick}
              error={errors.pick}
              options={[{ value: "", label: t("barcodes.choose") }, ...ingredients.map((i) => ({ value: i.id, label: i.name }))]}
            />
          ) : (
            <>
              <TextField label={t("barcodes.name")} value={name} onChange={setName} error={errors.name} />
              <TextField
                label={t("barcodes.priceOfOnePackOptional", { currency })}
                value={price}
                onChange={setPrice}
                inputMode="decimal"
                error={errors.price}
              />
              <div className="fc-row">
                <TextField label={t("barcodes.howMuchIsInThePack")} value={packQty} onChange={setPackQty} inputMode="decimal" />
                <SelectField label={t("barcodes.unit")} value={unit} onChange={setUnit} options={unitOptions()} />
              </div>
            </>
          )}
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("barcodes.saving") : t("barcodes.save")}
            </Button>
          </Actions>
        </form>
      ) : (
        <p className="fc-muted">{t("barcodes.askAManagerToAddThis")}</p>
      )}
    </section>
  );
}

/** Which barcode services to ask, in which order, with their keys (stored sealed; never shown again). */
interface ServiceView {
  id: string;
  name: string;
  needsKey: boolean;
  site: string;
  note: string;
  enabled: boolean;
  keySet?: boolean;
  url?: string;
  headerName?: string;
  headerValueSet?: boolean;
  map?: Record<string, string>;
}
interface Draft extends ServiceView {
  key: string;
  headerValue: string;
}
const MAP_LABELS = (): [string, string][] => [
  ["name", t("barcodes.pathOfTheProductName")],
  ["brand", t("barcodes.pathOfTheBrand")],
  ["size", t("barcodes.pathOfThePackSize")],
  ["category", t("barcodes.pathOfTheCategory")],
  ["image", t("barcodes.pathOfThePictureAddress")],
];

export function BarcodeServicesForm({ go }: { go: (path: string) => void }) {
  const [list, setList] = useState<Draft[] | null>(null);
  const [editable, setEditable] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // What the last Test of each service said, shown beside its own button.
  const [tests, setTests] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const toast = useToast();
  const show = (r: { services: ServiceView[]; editable: boolean }) => {
    setList(r.services.map((s) => ({ ...s, key: "", headerValue: "" })));
    setEditable(r.editable);
  };
  useEffect(() => {
    api<{ services: ServiceView[]; editable: boolean }>("/kitchen/barcodes/services").then(show, (e) => setErrors({ form: errorText(e) }));
  }, []);
  const set = (id: string, patch: Partial<Draft>) => setList((l) => l!.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const move = (i: number, by: number) =>
    setList((l) => {
      const n = [...l!];
      [n[i], n[i + by]] = [n[i + by]!, n[i]!];
      return n;
    });
  const payload = (s: Draft) => ({
    id: s.id,
    enabled: s.enabled,
    ...(s.key ? { key: s.key } : {}),
    ...(s.id === "custom"
      ? { url: s.url ?? "", headerName: s.headerName ?? "", ...(s.headerValue ? { headerValue: s.headerValue } : {}), map: s.map }
      : {}),
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setSaved(null);
    try {
      show(await api("/kitchen/barcodes/services", { method: "PUT", body: { services: list!.map(payload) } }));
      setSaved(t("barcodes.saved"));
      toast.show(t("barcodes.saved"));
    } catch (err) {
      setErrors({ form: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  async function test(s: Draft) {
    setTesting(s.id);
    setTests((r) => Object.fromEntries(Object.entries(r).filter(([id]) => id !== s.id)));
    setErrors({});
    const done = (ok: boolean, text: string) => {
      setTests((r) => ({ ...r, [s.id]: { ok, text } }));
      if (ok) toast.show(text);
      else toast.error(text);
    };
    try {
      const answer = await api<{ ok: boolean; ms: number; found?: boolean; product?: string; error?: string }>(
        `/kitchen/barcodes/services/${s.id}/test`,
        { method: "POST", body: payload(s) },
      );
      done(
        answer.ok,
        answer.ok
          ? answer.found
            ? t("barcodes.andKnowsTheTestCode", { name: s.name, ms: answer.ms, product: answer.product })
            : t("barcodes.butDoesnTKnowTheTest", { name: s.name, ms: answer.ms })
          : t("barcodes.didnTWork", { name: s.name, error: answer.error ?? t("barcodes.somethingWentWrong") }),
      );
    } catch (err) {
      done(false, t("barcodes.didnTWork", { name: s.name, error: errorText(err) }));
    } finally {
      setTesting(null);
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("barcodes.stock")} title={t("barcodes.barcodeServices")} />
      <Body>
        <p className="fc-lead">{t("barcodes.whenAScannedBarcodeIsnT")}</p>
        {!list ? (
          errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : (
            <p>{t("barcodes.loading")}</p>
          )
        ) : !editable ? (
          <>
            {list.length ? (
              list.map((s) => <Line key={s.id} label={s.name} value={t("barcodes.used")} />)
            ) : (
              <p>{t("barcodes.noServicesAreSwitchedOn")}</p>
            )}
            <p className="fc-muted">{t("barcodes.onlyOwnersAndAdminsCanChange")}</p>
          </>
        ) : (
          <form onSubmit={save} noValidate>
            {errors.form ? (
              <Notice tone="error" toast>
                {errors.form}
              </Notice>
            ) : null}
            <p className="fc-muted">{t("barcodes.orderHelp")}</p>
            {list.map((s, i) => (
              <fieldset key={s.id} className="fc-lineedit">
                <legend>
                  {i + 1}. {s.name}
                </legend>
                <p className="fc-muted">{s.note}</p>
                <SelectField
                  label={t("barcodes.useIt")}
                  value={s.enabled ? "yes" : "no"}
                  onChange={(v) => set(s.id, { enabled: v === "yes" })}
                  options={[
                    { value: "yes", label: t("barcodes.yes") },
                    { value: "no", label: t("barcodes.no") },
                  ]}
                />
                {"keySet" in s ? (
                  <TextField
                    label={s.needsKey ? t("barcodes.apiKey") : t("barcodes.optional")}
                    type="password"
                    value={s.key}
                    onChange={(v) => set(s.id, { key: v })}
                    hint={
                      s.keySet
                        ? t("barcodes.aKeyIsSavedTypeA")
                        : s.needsKey
                          ? t("barcodes.neededForThisService")
                          : t("barcodes.raisesTheDailyLimit")
                    }
                  />
                ) : null}
                {s.id === "custom" ? (
                  <>
                    <TextField
                      label={t("barcodes.addressWithCode")}
                      value={s.url ?? ""}
                      onChange={(v) => set(s.id, { url: v })}
                      hint={t("barcodes.forExampleHttpsProductsExampleCom")}
                    />
                    <TextField
                      label={t("barcodes.headerNameOptional")}
                      value={s.headerName ?? ""}
                      onChange={(v) => set(s.id, { headerName: v })}
                    />
                    <TextField
                      label={t("barcodes.headerValueOptional")}
                      type="password"
                      value={s.headerValue}
                      onChange={(v) => set(s.id, { headerValue: v })}
                      hint={s.headerValueSet ? t("barcodes.savedTypeANewOneOnly") : t("barcodes.oftenAnApiKey")}
                    />
                    {MAP_LABELS().map(([k, label]) => (
                      <TextField
                        key={k}
                        label={label}
                        value={s.map?.[k] ?? ""}
                        onChange={(v) => set(s.id, { map: { ...s.map, [k]: v } })}
                        {...(k === "name" ? { hint: t("barcodes.dotsBetweenNamesLikeDataProduct") } : {})}
                      />
                    ))}
                  </>
                ) : null}
                <div className="fc-steps__tools">
                  <button
                    type="button"
                    className="fc-photos__btn"
                    onClick={() => move(i, -1)}
                    disabled={i === 0}
                    aria-label={t("barcodes.askEarlier", { name: s.name })}
                  >
                    {t("barcodes.up")}
                  </button>
                  <button
                    type="button"
                    className="fc-photos__btn"
                    onClick={() => move(i, 1)}
                    disabled={i === list.length - 1}
                    aria-label={t("barcodes.askLater", { name: s.name })}
                  >
                    {t("barcodes.down")}
                  </button>
                  <button
                    type="button"
                    className="fc-photos__btn"
                    onClick={() => void test(s)}
                    disabled={busy || testing !== null}
                    aria-label={t("barcodes.testService", { name: s.name })}
                  >
                    {testing === s.id ? t("barcodes.testing") : t("barcodes.test")}
                  </button>
                </div>
                {testing === s.id ? <p className="fc-muted">{t("barcodes.testingWait", { name: s.name })}</p> : null}
                {tests[s.id] ? <Notice tone={tests[s.id]!.ok ? "info" : "error"}>{tests[s.id]!.text}</Notice> : null}
              </fieldset>
            ))}
            {saved ? <Notice toast>{saved}</Notice> : null}
            <Actions>
              <Button type="submit" disabled={busy}>
                {busy ? t("barcodes.saving") : t("barcodes.save")}
              </Button>
            </Actions>
          </form>
        )}
        {editable ? <ScaleLabelsForm /> : null}
        <Actions>
          <Button variant="secondary" onClick={() => go("stock/scan")}>
            {t("barcodes.backToScanning")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** How the business's label scale writes its codes (ADR 0041): on or off, and how many digits the weight takes. */
function ScaleLabelsForm() {
  const [on, setOn] = useState<boolean | null>(null);
  const [digits, setDigits] = useState("5");
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ enabled: boolean; valueDigits: number }>("/kitchen/barcodes/scale-labels").then(
      (r) => {
        setOn(r.enabled);
        setDigits(String(r.valueDigits));
      },
      (e) => setError(errorText(e)),
    );
  }, []);
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    try {
      await api("/kitchen/barcodes/scale-labels", { method: "PUT", body: { enabled: on === true, valueDigits: Number(digits) } });
      setSaved(t("barcodes.labelScaleSaved"));
    } catch (err) {
      setError(errorText(err));
    }
  }
  if (on === null) return error ? <Notice tone="error">{error}</Notice> : null;
  return (
    <form onSubmit={save} noValidate>
      <fieldset className="fc-lineedit">
        <legend>{t("barcodes.labelScale")}</legend>
        <p className="fc-muted">{t("barcodes.labelScaleHelp")}</p>
        <SelectField
          label={t("barcodes.readLabelCodes")}
          value={on ? "yes" : "no"}
          onChange={(v) => setOn(v === "yes")}
          options={[
            { value: "yes", label: t("barcodes.yes") },
            { value: "no", label: t("barcodes.no") },
          ]}
        />
        <SelectField
          label={t("barcodes.weightDigits")}
          value={digits}
          onChange={setDigits}
          options={[
            { value: "5", label: t("barcodes.digitsOfGrams", { count: 5 }) },
            { value: "4", label: t("barcodes.digitsOfGrams", { count: 4 }) },
          ]}
        />
        {error ? <Notice tone="error">{error}</Notice> : null}
        {saved ? <Notice toast>{saved}</Notice> : null}
        <Actions>
          <Button type="submit" variant="secondary">
            {t("barcodes.saveLabelScale")}
          </Button>
        </Actions>
      </fieldset>
    </form>
  );
}
