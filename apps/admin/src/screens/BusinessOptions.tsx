import { useEffect, useState, type FormEvent } from "react";
import { Actions, Button, Notice, SelectField, TextField, setNumberFormat, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/businessOptions.json";

const t = textsOf("admin", en);

/** What the business chooses for itself (GET/PUT /kitchen/options); these used to be settings in the server's .env. */
export interface Options {
  historyKeepMonths: number;
  timeZone: string;
  /** The VAT number of the business, as people write it; empty when none was given. */
  vatNumber?: string;
  /** "" follows the app's language; "nl", "fr" or "en" is the business's own choice. */
  numberFormat?: string;
  /** The allergen display of ADR 0028: marks on recipe lines, a fold-out list, who checked. Off until the wording was reviewed. */
  allergenDisplay?: boolean;
  /** Days ahead that planned production adds its ingredients to the suggested order list. */
  lookAheadDays?: number;
}

/** The choices for how numbers are written, each with an example in its own style. */
const FORMATS = ["", "nl", "fr", "en"] as const;
const formatLabel = (f: (typeof FORMATS)[number]) =>
  f === ""
    ? t("businessOptions.likeTheAppSLanguage")
    : t("businessOptions.formatExample", {
        language: { nl: t("businessOptions.format_nl"), fr: t("businessOptions.format_fr"), en: t("businessOptions.format_en") }[f],
        example: new Intl.NumberFormat(f, { style: "currency", currency: "EUR" }).format(1234.5),
      });

/** The choices offered; 0 keeps every save. A number chosen elsewhere (the server's setting) is added to the list. */
const MONTHS = [3, 6, 12, 24, 60, 0];
const monthsLabel = (months: number) =>
  months === 0
    ? t("businessOptions.always")
    : months % 12 === 0
      ? t("businessOptions.years", { count: months / 12 })
      : t("businessOptions.months", { count: months });

/** How far ahead planned production counts for orders; a number set another way is added to the list. */
const LOOK_AHEAD = [3, 7, 14, 21, 30];

/** Every time zone this browser knows, with the business's own first in line if the browser doesn't list it. */
export function timeZones(current: string): string[] {
  let all: string[] = [];
  try {
    all = Intl.supportedValuesOf("timeZone");
  } catch {
    // An older browser: the zone in use is the only choice, which still shows what it is.
  }
  return all.includes(current) ? all : [current, ...all];
}

/** This device's time zone, or null when the browser doesn't say. */
export function deviceTimeZone(): string | null {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** Owners and admins: the business's time zone and how long its saves are kept. Part of the You screen. */
export function BusinessOptions() {
  const [saved, setSaved] = useState<Options | null>(null);
  const [zone, setZone] = useState("");
  const [months, setMonths] = useState("12");
  const [vat, setVat] = useState("");
  const [format, setFormat] = useState("");
  const [allergens, setAllergens] = useState<"off" | "on">("off");
  const [lookAhead, setLookAhead] = useState("7");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vatError, setVatError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const show = (o: Options) => {
    setSaved(o);
    setZone(o.timeZone);
    setMonths(String(o.historyKeepMonths));
    setVat(o.vatNumber ?? "");
    setFormat(o.numberFormat ?? "");
    setAllergens(o.allergenDisplay ? "on" : "off");
    setLookAhead(String(o.lookAheadDays ?? 7));
    setNumberFormat(o.numberFormat);
  };
  useEffect(() => {
    api<Options>("/kitchen/options").then(show, () => {});
  }, []);
  if (!saved) return null;

  const vatChanged = vat.trim() !== (saved.vatNumber ?? "");
  const changed =
    zone !== saved.timeZone ||
    Number(months) !== saved.historyKeepMonths ||
    vatChanged ||
    format !== (saved.numberFormat ?? "") ||
    (allergens === "on") !== !!saved.allergenDisplay ||
    Number(lookAhead) !== (saved.lookAheadDays ?? 7);
  // Fewer months than before (or an end to "always"): the older saves go for good.
  const shorter = Number(months) !== 0 && (saved.historyKeepMonths === 0 || Number(months) < saved.historyKeepMonths);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setStatus(null);
    setVatError(null);
    try {
      const body = {
        timeZone: zone,
        historyKeepMonths: Number(months),
        ...(format !== (saved?.numberFormat ?? "") ? { numberFormat: format } : {}),
        ...(vatChanged ? { vatNumber: vat.trim() } : {}),
        ...((allergens === "on") !== !!saved?.allergenDisplay ? { allergenDisplay: allergens === "on" } : {}),
        ...(Number(lookAhead) !== (saved?.lookAheadDays ?? 7) ? { lookAheadDays: Number(lookAhead) } : {}),
      };
      show(await api<Options>("/kitchen/options", { method: "PUT", body }));
      setStatus(t("businessOptions.saved"));
    } catch (err) {
      if (err instanceof ApiError && err.field === "vatNumber") setVatError(err.message);
      else setError(err instanceof Error ? err.message : t("businessOptions.couldnTSaveTryAgain"));
    } finally {
      setBusy(false);
    }
  }

  const current = saved.lookAheadDays ?? 7;
  const dayChoices = LOOK_AHEAD.includes(current) ? LOOK_AHEAD : [...LOOK_AHEAD, current].sort((a, b) => a - b);
  const monthChoices = MONTHS.includes(saved.historyKeepMonths) ? MONTHS : [saved.historyKeepMonths, ...MONTHS];
  return (
    <form onSubmit={save} noValidate>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      <TextField
        label={t("businessOptions.vatNumber")}
        value={vat}
        onChange={setVat}
        hint={t("businessOptions.vatNumberHint")}
        error={vatError}
      />
      <SelectField
        label={t("businessOptions.numberFormat")}
        value={format}
        onChange={setFormat}
        options={FORMATS.map((f) => ({ value: f, label: formatLabel(f) }))}
      />
      <p className="fc-line__sub">{t("businessOptions.howPricesAndAmountsAreWritten")}</p>
      <SelectField
        label={t("businessOptions.allergenDisplay")}
        value={allergens}
        onChange={setAllergens}
        options={[
          { value: "off", label: t("businessOptions.allergenDisplayOff") },
          { value: "on", label: t("businessOptions.allergenDisplayOn") },
        ]}
      />
      <p className="fc-line__sub">{t("businessOptions.allergenDisplayHint")}</p>
      <SelectField
        label={t("businessOptions.lookAheadDays")}
        value={lookAhead}
        onChange={setLookAhead}
        options={dayChoices.map((d) => ({ value: String(d), label: t("businessOptions.days", { count: d }) }))}
      />
      <p className="fc-line__sub">{t("businessOptions.lookAheadHint")}</p>
      <SelectField
        label={t("businessOptions.timeZone")}
        value={zone}
        onChange={setZone}
        options={timeZones(saved.timeZone).map((z) => ({ value: z, label: z.replaceAll("_", " ") }))}
      />
      <p className="fc-line__sub">{t("businessOptions.decidesWhichDayACountA")}</p>
      <SelectField
        label={t("businessOptions.keepChangesFor")}
        value={months}
        onChange={setMonths}
        options={monthChoices.map((m) => ({ value: String(m), label: monthsLabel(m) }))}
      />
      <p className="fc-line__sub">{t("businessOptions.howLongSavesStayUnderYou")}</p>
      {shorter ? <Notice>{t("businessOptions.olderChangesAreRemovedWithinThe", { keep: monthsLabel(Number(months)) })}</Notice> : null}
      {/* Next to the button that was pressed: at the top of a long page it would be out of sight. */}
      <div role="status">{status && !changed ? <Notice toast>{status}</Notice> : null}</div>
      <Actions>
        <Button type="submit" variant="secondary" disabled={busy || !changed}>
          {busy ? t("businessOptions.saving") : t("businessOptions.saveOptions")}
        </Button>
      </Actions>
    </form>
  );
}
