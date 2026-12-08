import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Notice } from "@foodcost/ui";

/**
 * Reading barcodes: a hand scanner types the code and presses Enter, so a
 * plain field works for it; the camera uses the phone's own barcode reader
 * where there is one, and otherwise a reader loaded only when needed.
 */
interface Detector { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
declare global { interface Window { BarcodeDetector?: new (o?: { formats?: string[] }) => Detector } }
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"];

function CameraScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);
  const callback = useRef(onCode);
  callback.current = onCode;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopZxing: (() => void) | null = null;
    const found = (code: string) => {
      if (done.current || !code) return;
      done.current = true;
      callback.current(code.trim());
    };
    (async () => {
      try {
        if (window.BarcodeDetector) {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
          const v = video.current!;
          v.srcObject = stream;
          await v.play();
          const detector = new window.BarcodeDetector({ formats: FORMATS });
          timer = setInterval(() => { void detector.detect(v).then((r) => { if (r[0]) found(r[0].rawValue); }, () => {}); }, 250);
        } else {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import("@zxing/browser"), import("@zxing/library")]);
          // Only the formats on food packs and labels: faster, and the other readers stay quiet.
          const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.QR_CODE]]]);
          const controls = await new BrowserMultiFormatReader(hints).decodeFromConstraints({ video: { facingMode: "environment" }, audio: false }, video.current!, (result) => { if (result) found(result.getText()); });
          stopZxing = () => controls.stop();
        }
      } catch (e) {
        const name = (e as Error).name;
        setError(name === "NotAllowedError" ? "The camera is blocked for this app. Allow it in the browser's site settings, or type the code."
          : name === "NotFoundError" ? "No camera was found. Type the code instead."
          : "The camera couldn't start. Type the code instead.");
      }
    })();
    return () => {
      if (timer) clearInterval(timer);
      stopZxing?.();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="fc-camera">
      {error ? <Notice tone="error">{error}</Notice> : <video ref={video} className="fc-camera__video" muted playsInline aria-label="Camera view: point it at the barcode" />}
      <Button variant="secondary" onClick={onClose}>Stop the camera</Button>
    </div>
  );
}

/** A barcode field with a camera button. `onCode` gets the code once per scan or Enter. */
export function BarcodeInput({ label = "Barcode", onCode, busy, autoFocus }: { label?: string; onCode: (code: string) => void; busy?: boolean; autoFocus?: boolean }) {
  const [code, setCode] = useState("");
  const [camera, setCamera] = useState(false);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const c = code.trim();
    if (c) onCode(c);
  };
  return (
    <div className="fc-scan">
      <div className="fc-field">
        <label htmlFor="barcode-code">{label}</label>
        <input id="barcode-code" value={code} inputMode="numeric" autoComplete="off" autoFocus={autoFocus} onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(e); }} />
        <span className="fc-field__hint">Type it, use a hand scanner, or scan it with the camera.</span>
      </div>
      <div className="fc-row">
        <Button variant="secondary" onClick={() => submit()} disabled={busy || !code.trim()}>{busy ? "Looking…" : "Find"}</Button>
        <Button variant="secondary" onClick={() => setCamera((x) => !x)}>{camera ? "Stop the camera" : "Scan with camera"}</Button>
      </div>
      {camera ? <CameraScanner onCode={(c) => { setCode(c); setCamera(false); onCode(c); }} onClose={() => setCamera(false)} /> : null}
    </div>
  );
}

/* EAN-13 drawn as SVG, so an in-store code can be printed and stuck on a box. */
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const G = L.map((p) => [...p].reverse().map((b) => (b === "0" ? "1" : "0")).join(""));
const R = L.map((p) => [...p].map((b) => (b === "0" ? "1" : "0")).join(""));
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

export function ean13Bits(code: string): string | null {
  if (!/^\d{13}$/.test(code)) return null;
  const d = [...code].map(Number);
  const par = PARITY[d[0]!]!;
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (par[i - 1] === "L" ? L : G)[d[i]!];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += R[d[i]!];
  return `${bits}101`;
}

export function Ean13({ code }: { code: string }) {
  const bits = ean13Bits(code);
  if (!bits) return null;
  const w = 2;
  const width = (bits.length + 18) * w;
  return (
    <svg className="fc-ean" viewBox={`0 0 ${width} 80`} role="img" aria-label={`Barcode ${code}`} xmlns="http://www.w3.org/2000/svg">
      <rect width={width} height="80" fill="#fff" />
      {[...bits].map((b, i) => (b === "1" ? <rect key={i} x={(i + 9) * w} y="4" width={w} height={i < 3 || (i >= 45 && i < 50) || i >= 92 ? 64 : 58} fill="#000" /> : null))}
      <text x={width / 2} y="77" textAnchor="middle" fontSize="11" fontFamily="monospace" fill="#000">{code}</text>
    </svg>
  );
}
