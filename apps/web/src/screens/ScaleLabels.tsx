import { useEffect, useState, type FormEvent } from "react";
import { Actions, Button, Notice, SelectField, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/barcodes.json";

const t = textsOf("web", en);
const errorText = (e: unknown) => (e instanceof Error ? e.message : t("barcodes.somethingWentWrong"));

/** How the business's label scale writes its codes (ADR 0041): on or off, and how many digits the weight takes. */
export function ScaleLabelsForm() {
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
