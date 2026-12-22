/*
 * The maths of the colour wheel: the angle round the wheel is the hue, the distance from its middle is how strong the colour is
 * (saturation), and a slider beside it sets how light it is. Colours are kept as `#rrggbb`, as the server stores them.
 */
export interface Hsl {
  /** 0 to 359. */
  h: number;
  /** 0 to 100. */
  s: number;
  /** 0 to 100. */
  l: number;
}

export function hslToHex({ h, s, l }: Hsl): string {
  const sat = s / 100;
  const lig = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const part = (v: number) =>
    Math.round(v * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${part(f(0))}${part(f(8))}${part(f(4))}`;
}

export function hexToHsl(hex: string): Hsl {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: Math.round(l * 100) };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: Math.round(h * 60) % 360, s: Math.round(s * 100), l: Math.round(l * 100) };
}

/** The hue and saturation of a point on the wheel: `x` and `y` are from the wheel's middle, in fractions of its radius (outside 1 counts as 1). */
export function wheelAt(x: number, y: number): { h: number; s: number } {
  const angle = (Math.atan2(y, x) * 180) / Math.PI + 90;
  return { h: Math.round((angle + 360) % 360) % 360, s: Math.round(Math.min(1, Math.hypot(x, y)) * 100) };
}

/** Where a hue and saturation sit on the wheel, as the fractions from its middle that `wheelAt` takes. */
export function wheelPlace(h: number, s: number): { x: number; y: number } {
  const a = ((h - 90) * Math.PI) / 180;
  return { x: Math.cos(a) * (s / 100), y: Math.sin(a) * (s / 100) };
}

/** Whether text is a colour written as `#rrggbb`. */
export const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);
