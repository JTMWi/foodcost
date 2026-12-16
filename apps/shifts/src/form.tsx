import { useState, type ReactNode } from "react";
import { Button, dateLocale } from "@foodcost/ui";

/** A yes-or-no on a form, with room for a line that says what it means. */
export function Check({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="sh-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint ? <span className="sh-check__hint">{hint}</span> : null}
      </span>
    </label>
  );
}

/** Asks once more before doing something people rarely mean by accident: the second tap does it. */
export function TwoTap({
  children,
  again,
  onConfirm,
  main,
}: {
  children: ReactNode;
  again: string;
  onConfirm: () => void;
  /** The screen's main button: drawn filled. */
  main?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <Button variant={main ? "primary" : "secondary"} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {armed ? again : children}
    </Button>
  );
}

/** "2027-01-31" as people read a date on this device; what isn't a date is shown as it is. */
export function day(iso: string): string {
  const at = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(at)) return iso;
  return new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(at);
}

/** The day before an ISO date. */
export const dayBefore = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
