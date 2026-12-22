import { useEffect, useRef, useState } from "react";
import { Button, textsOf } from "@foodcost/ui";
import en from "../locales/en/floor.json";

const t = textsOf("admin", en);

/** Black or white writing, whichever reads better on this `#rrggbb` background. */
export function inkOn(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return lum > 0.4 ? "#000000" : "#ffffff";
}

/** Calls `commit` a moment after the last change, so dragging a slider or a colour picker sends one save, not hundreds. */
function useLater<T>(commit: (v: T) => void, wait = 400) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = useRef(commit);
  last.current = commit;
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return (v: T) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => last.current(v), wait);
  };
}

/** A slider that saves by itself when it rests. */
export function SizeSlider({
  label,
  value,
  min,
  max,
  unit,
  note,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  /** What the value comes to in real life, shown beside it. */
  note?: (v: number) => string;
  onCommit: (v: number) => void;
}) {
  const [now, setNow] = useState(value);
  const later = useLater(onCommit);
  return (
    <label className="bo-slider">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={now}
        onChange={(e) => {
          const v = Number(e.target.value);
          setNow(v);
          later(v);
        }}
      />
      <output>{`${now}${unit}`}</output>
      {note ? <span className="fc-line__sub">{note(now)}</span> : null}
    </label>
  );
}

/** The colour picker of the browser, with a way back to the look's own colour; saves by itself when it rests. */
export function ColourField({ label, value, onCommit }: { label: string; value: string | null; onCommit: (v: string | null) => void }) {
  const [now, setNow] = useState(value);
  const later = useLater(onCommit);
  return (
    <div className="bo-colour">
      <label>
        <span>{label}</span>
        <input
          type="color"
          value={now ?? "#cccccc"}
          onChange={(e) => {
            setNow(e.target.value);
            later(e.target.value);
          }}
        />
      </label>
      {now ? (
        <Button
          variant="secondary"
          onClick={() => {
            setNow(null);
            onCommit(null);
          }}
        >
          {t("floor.colourDefault")}
        </Button>
      ) : null}
    </div>
  );
}
