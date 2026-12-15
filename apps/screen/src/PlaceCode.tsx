import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { textsOf } from "@foodcost/ui";
import { ask } from "./api.ts";
import en from "./locales/en/place.json";

const t = textsOf("screen", en);
interface Shown {
  code: string;
  secondsLeft: number;
}

/** The address a phone opens after scanning: the shift app on this same server, with the code in it. */
export const hereAddress = (code: string, origin = window.location.origin) => `${origin}/shifts/#here/${code}`;

/** The dark squares of a QR code as one path, so the picture needs no script or style of its own. */
export function qrPath(text: string): { size: number; d: string } {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return { size: n, d };
}

/**
 * Own-device clock-in (ADR 0029, phase 4): six digits that change every 30 seconds and a square code that carries them, shown by a clock
 * kiosk an owner set to show it (`big`: the main thing on the page, not a corner box). It says nothing about the business; the code is
 * only worth something for half a minute.
 */
export function PlaceCode({ big = false }: { big?: boolean }) {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let wait = 5000;
      try {
        const r = await ask<Shown>("/place-code");
        if (!stop) setShown(r);
        wait = Math.max(1000, Math.min(r.secondsLeft, 30) * 1000 + 200);
      } catch {
        /* no signal: the last code stays up until it is old, then it is hidden */
      }
      if (!stop) timer = setTimeout(() => void tick(), wait);
    };
    void tick();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, []);
  const qr = useMemo(() => (shown ? qrPath(hereAddress(shown.code)) : null), [shown]);
  if (!shown || !qr) return null;
  return (
    <aside className={big ? "sc-place sc-place--big" : "sc-place"} aria-label={t("place.title")}>
      <svg className="sc-place__qr" viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`} role="img" aria-label={t("place.qr")}>
        <rect x="-2" y="-2" width={qr.size + 4} height={qr.size + 4} fill="#fff" />
        <path d={qr.d} fill="#000" />
      </svg>
      <p className="sc-place__text">{t("place.how")}</p>
      <p className="sc-place__code">{shown.code.replace(/(...)(...)/, "$1 $2")}</p>
    </aside>
  );
}
