import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Notice } from "./components";
import { secureConnection } from "./ids";

/** Shown instead of the camera on plain http, where browsers give no camera. */
export const NEEDS_HTTPS =
  "The camera only works when Foodcost is opened over https. Type the code instead, or ask whoever set up Foodcost to turn on https.";

/**
 * Reading barcodes: a hand scanner types the code and presses Enter, so a
 * plain field works for it; the camera uses the phone's own barcode reader
 * where there is one, and otherwise a reader loaded only when needed.
 */
interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (o?: { formats?: string[] }) => Detector;
  }
}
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
      // On plain http (anything but localhost) the browser gives no camera at all.
      if (!secureConnection() || !navigator.mediaDevices) {
        setError(NEEDS_HTTPS);
        return;
      }
      try {
        if (window.BarcodeDetector) {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
          const v = video.current!;
          v.srcObject = stream;
          await v.play();
          const detector = new window.BarcodeDetector({ formats: FORMATS });
          timer = setInterval(() => {
            void detector.detect(v).then(
              (r) => {
                if (r[0]) found(r[0].rawValue);
              },
              () => {},
            );
          }, 250);
        } else {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
            import("@zxing/browser"),
            import("@zxing/library"),
          ]);
          // Only the formats on food packs and labels: faster, and the other readers stay quiet.
          const hints = new Map([
            [
              DecodeHintType.POSSIBLE_FORMATS,
              [
                BarcodeFormat.EAN_13,
                BarcodeFormat.EAN_8,
                BarcodeFormat.UPC_A,
                BarcodeFormat.UPC_E,
                BarcodeFormat.CODE_128,
                BarcodeFormat.CODE_39,
                BarcodeFormat.ITF,
                BarcodeFormat.QR_CODE,
              ],
            ],
          ]);
          const controls = await new BrowserMultiFormatReader(hints).decodeFromConstraints(
            { video: { facingMode: "environment" }, audio: false },
            video.current!,
            (result) => {
              if (result) found(result.getText());
            },
          );
          stopZxing = () => controls.stop();
        }
      } catch (e) {
        const name = (e as Error).name;
        setError(
          name === "NotAllowedError"
            ? "The camera is blocked for this app. Allow it in the browser's site settings, or type the code."
            : name === "NotFoundError"
              ? "No camera was found. Type the code instead."
              : "The camera couldn't start. Type the code instead.",
        );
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
      {error ? (
        <Notice tone="error">{error}</Notice>
      ) : (
        <video ref={video} className="fc-camera__video" muted playsInline aria-label="Camera view: point it at the barcode" />
      )}
      <Button variant="secondary" onClick={onClose}>
        Stop the camera
      </Button>
    </div>
  );
}

/** A barcode field with a camera button. `onCode` gets the code once per scan or Enter. */
export function BarcodeInput({
  label = "Barcode",
  onCode,
  busy,
  autoFocus,
}: {
  label?: string;
  onCode: (code: string) => void;
  busy?: boolean;
  autoFocus?: boolean;
}) {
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
        <input
          id="barcode-code"
          value={code}
          inputMode="numeric"
          autoComplete="off"
          autoFocus={autoFocus}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit(e);
          }}
        />
        <span className="fc-field__hint">Type it, use a hand scanner, or scan it with the camera.</span>
      </div>
      <div className="fc-row">
        <Button variant="secondary" onClick={() => submit()} disabled={busy || !code.trim()}>
          {busy ? "Looking…" : "Find"}
        </Button>
        <Button variant="secondary" onClick={() => setCamera((x) => !x)}>
          {camera ? "Stop the camera" : "Scan with camera"}
        </Button>
      </div>
      {camera ? (
        <CameraScanner
          onCode={(c) => {
            setCode(c);
            setCamera(false);
            onCode(c);
          }}
          onClose={() => setCamera(false)}
        />
      ) : null}
    </div>
  );
}
