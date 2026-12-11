import { textsOf } from "@foodcost/ui";
import en from "../locales/en/scanner.json";

const t = textsOf("web", en);

/** Barcode reading lives in @foodcost/ui/scanner (shared with the inventory app); in-store codes are drawn here. */
export { BarcodeInput } from "@foodcost/ui/scanner";

/* EAN-13 drawn as SVG, so an in-store code can be printed and stuck on a box. */
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const G = L.map((p) =>
  [...p]
    .reverse()
    .map((b) => (b === "0" ? "1" : "0"))
    .join(""),
);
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
    <svg
      className="fc-ean"
      viewBox={`0 0 ${width} 80`}
      role="img"
      aria-label={t("scanner.barcode", { code })}
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width={width} height="80" fill="#fff" />
      {[...bits].map((b, i) =>
        b === "1" ? (
          <rect key={i} x={(i + 9) * w} y="4" width={w} height={i < 3 || (i >= 45 && i < 50) || i >= 92 ? 64 : 58} fill="#000" />
        ) : null,
      )}
      <text x={width / 2} y="77" textAnchor="middle" fontSize="11" fontFamily="monospace" fill="#000">
        {code}
      </text>
    </svg>
  );
}
