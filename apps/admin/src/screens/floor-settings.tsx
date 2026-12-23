import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Button, textsOf } from "@foodcost/ui";
import en from "../locales/en/floor.json";
import { hexToHsl, hslToHex, isHex, wheelAt, wheelPlace, type Hsl } from "./colour-wheel.ts";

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

/**
 * A colour wheel (the angle is the hue, the distance from the middle how strong it is) with a lightness slider and the colour as
 * `#rrggbb` to type, and a way back to the look's own colour; saves by itself when it rests.
 */
export function ColourField({ label, value, onCommit }: { label: string; value: string | null; onCommit: (v: string | null) => void }) {
  const [now, setNow] = useState(value);
  const [typed, setTyped] = useState(value ?? "");
  const [hsl, setHsl] = useState<Hsl>(() => (value ? hexToHsl(value) : { h: 0, s: 0, l: 80 }));
  const later = useLater(onCommit);
  const wheel = useRef<HTMLDivElement>(null);
  const holding = useRef(false);
  function choose(next: Hsl) {
    const hex = hslToHex(next);
    setHsl(next);
    setNow(hex);
    setTyped(hex);
    later(hex);
  }
  function at(e: PointerEvent<HTMLDivElement>) {
    const box = wheel.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const r = box.width / 2;
    const { h, s } = wheelAt((e.clientX - (box.left + r)) / r, (e.clientY - (box.top + r)) / r);
    choose({ ...hsl, h, s });
  }
  const knob = wheelPlace(hsl.h, hsl.s);
  return (
    <div className="bo-colour">
      <span>{label}</span>
      <div
        ref={wheel}
        className="bo-wheel"
        role="presentation"
        onPointerDown={(e) => {
          holding.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          at(e);
        }}
        onPointerMove={(e) => holding.current && at(e)}
        onPointerUp={() => (holding.current = false)}
        onPointerCancel={() => (holding.current = false)}
      >
        <span className="bo-wheel__knob" style={{ left: `${50 + knob.x * 50}%`, top: `${50 + knob.y * 50}%` }} />
      </div>
      <label className="bo-slider">
        <span>{t("floor.colourLight")}</span>
        <input type="range" min={5} max={95} value={hsl.l} onChange={(e) => choose({ ...hsl, l: Number(e.target.value) })} />
      </label>
      <label className="bo-colour__hex">
        <span>{t("floor.colourCode")}</span>
        <input
          type="text"
          value={typed}
          maxLength={7}
          spellCheck={false}
          aria-label={label}
          onChange={(e) => {
            const v = e.target.value.trim();
            setTyped(v);
            if (isHex(v)) {
              setHsl(hexToHsl(v));
              setNow(v);
              later(v);
            }
          }}
        />
      </label>
      {now ? (
        <Button
          variant="secondary"
          onClick={() => {
            setNow(null);
            setTyped("");
            onCommit(null);
          }}
        >
          {t("floor.colourDefault")}
        </Button>
      ) : null}
    </div>
  );
}
