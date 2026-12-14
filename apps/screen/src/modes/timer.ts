/** What a display needs of an order's line to work out the line for the other stations and its timer. */
export interface TimedLine {
  name: string;
  qty: number;
  course: string | null;
  plateMinutes: number | null;
  acceptedAt: number | null;
  doneAt: number | null;
  own: boolean;
}

export interface OthersLine {
  /** The dishes other stations still make for the same course as this display's open dishes. */
  lines: TimedLine[];
  /**
   * `none`: nothing to time (no such dish, or none has minutes to plate). `waiting`: no other station accepted yet. `running`: the
   * time is counting down. `late`: the time is up and the dish is not done.
   */
  state: "none" | "waiting" | "running" | "late";
  /** Whole minutes until the last of them should be on the plate (0 when late or not running). */
  minutesLeft: number;
  /** How full the bar is, 0 to 1: full when the time starts (and while waiting), empty when it is up. */
  fraction: number;
}

/**
 * The same-course line of one order for one display (ADR 0029, amendment "orders, courses and the timer"). A station plates together
 * with the others of the course, so the bar follows the dish that needs longest: it empties from that dish's minutes to plate, counted
 * from the moment its station accepted the order. A dish without a course goes with the other dishes without one.
 */
export function othersOf(lines: readonly TimedLine[], now: number): OthersLine {
  const courses = new Set(lines.filter((l) => l.own && l.doneAt == null).map((l) => l.course ?? ""));
  const others = lines.filter((l) => !l.own && l.doneAt == null && courses.has(l.course ?? ""));
  const timed = others.filter((l) => l.plateMinutes != null && l.plateMinutes > 0);
  if (!timed.length) return { lines: others, state: "none", minutesLeft: 0, fraction: 0 };
  const started = timed.filter((l) => l.acceptedAt != null);
  if (!started.length) return { lines: others, state: "waiting", minutesLeft: 0, fraction: 1 };
  const whole = Math.max(...started.map((l) => l.plateMinutes! * 60_000));
  const left = Math.max(...started.map((l) => l.acceptedAt! + l.plateMinutes! * 60_000)) - now;
  if (left <= 0) return { lines: others, state: "late", minutesLeft: 0, fraction: 0 };
  return { lines: others, state: "running", minutesLeft: Math.ceil(left / 60_000), fraction: Math.min(1, left / whole) };
}

/** Minutes a dish of the display's own still has, from its accept; null before the accept or without minutes to plate. */
export function ownLeft(line: TimedLine, now: number): number | null {
  if (line.acceptedAt == null || line.doneAt != null || !line.plateMinutes) return null;
  return Math.ceil((line.acceptedAt + line.plateMinutes * 60_000 - now) / 60_000);
}
