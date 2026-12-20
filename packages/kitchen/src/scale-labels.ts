import { readScaleLabel, SCALE_VALUE_DIGITS, type ScaleLabel, type ScaleLabelFormat } from "@foodcost/till-contract";
import type { CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * How a business's label scale writes its codes (ADR 0041). Off until switched on. Saved as the company setting `scale.labels`,
 * `{ enabled, valueDigits }`; the product's barcode is the part of the label before the weight (see `readScaleLabel`).
 */
export interface ScaleLabelSetting extends ScaleLabelFormat {
  enabled: boolean;
}
const KEY = "scale.labels";
export const SCALE_LABELS_OFF: ScaleLabelSetting = { enabled: false, valueDigits: 5 };

export async function getScaleLabels(scope: CompanyScope): Promise<ScaleLabelSetting> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  if (!row) return SCALE_LABELS_OFF;
  try {
    const v = JSON.parse(row.value) as Partial<ScaleLabelSetting>;
    const digits = SCALE_VALUE_DIGITS.find((d) => d === v.valueDigits);
    return { enabled: v.enabled === true, valueDigits: digits ?? 5 };
  } catch {
    return SCALE_LABELS_OFF;
  }
}

export async function setScaleLabels(scope: CompanyScope, input: { enabled?: unknown; valueDigits?: unknown }): Promise<ScaleLabelSetting> {
  const digits = SCALE_VALUE_DIGITS.find((d) => d === Number(input.valueDigits));
  if (!digits) throw new InputError("The weight is 4 or 5 digits long on the label.", "valueDigits");
  const next: ScaleLabelSetting = { enabled: input.enabled === true, valueDigits: digits };
  const v = JSON.stringify(next);
  const now = Date.now();
  await scope
    .insertInto("company_settings", { key: KEY, value: v, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: v, updated_at: now }))
    .execute();
  return next;
}

/** A scanned code read as a label of this business's scale, or null (switched off, or not a label). */
export function labelOf(setting: ScaleLabelSetting, code: string): ScaleLabel | null {
  return setting.enabled ? readScaleLabel(code, setting) : null;
}
