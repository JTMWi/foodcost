import { textsOf } from "@foodcost/ui";
import en from "../../locales/en/clock.json";

const t = textsOf("screen", en);
const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

/** A large number pad for a PIN. The PIN shows as dots, never as digits. */
export function Pad({ value, onChange, onOk, max = 6 }: { value: string; onChange: (v: string) => void; onOk: () => void; max?: number }) {
  const push = (d: string) => value.length < max && onChange(value + d);
  return (
    <div className="sc-pad">
      <p className="sc-dots" role="status" aria-label={t("clock.pinEntered", { count: value.length })}>
        {Array.from({ length: max }, (_, i) => (
          <span key={i} className={i < value.length ? "sc-dot sc-dot--on" : "sc-dot"} aria-hidden="true" />
        ))}
      </p>
      <div className="sc-keys">
        {DIGITS.map((d) => (
          <button key={d} type="button" className="sc-key" aria-label={t("clock.digit", { digit: d })} onClick={() => push(d)}>
            {d}
          </button>
        ))}
        <button type="button" className="sc-key sc-key--quiet" aria-label={t("clock.delete")} onClick={() => onChange(value.slice(0, -1))}>
          ⌫
        </button>
        <button type="button" className="sc-key" aria-label={t("clock.digit", { digit: "0" })} onClick={() => push("0")}>
          0
        </button>
        <button type="button" className="sc-key sc-key--ok" disabled={value.length < 4} onClick={onOk}>
          {t("clock.ok")}
        </button>
      </div>
    </div>
  );
}
