/**
 * The same rule as the server's `weakPin` (packages/shifts/src/pin.ts), asked at the first typing so nobody types a PIN twice to be told it is
 * too easy. The server still decides; this only brings its answer forward. Returns the text key of the reason, or null.
 */
const COMMON = new Set(["0000", "1212", "2000", "2580", "0852", "1004", "6969", "1122", "4200", "5683", "1313", "2001", "1999", "2468"]);

export function weakReason(pin: string): "same" | "row" | "common" | null {
  if (!/^\d{4,}$/.test(pin)) return null;
  const d = [...pin].map(Number);
  if (d.every((x) => x === d[0])) return "same";
  const steps = d.slice(1).map((x, i) => x - d[i]!);
  if (steps.every((x) => x === 1) || steps.every((x) => x === -1)) return "row";
  if (COMMON.has(pin) || COMMON.has(pin.slice(0, 4)) || pin === "123123") return "common";
  return null;
}
