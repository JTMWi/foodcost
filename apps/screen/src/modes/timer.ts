/** What a display needs of an order's line to work out the line for the other stations and its timer. */
export interface TimedLine {
  name: string;
  qty: number;
  course: string | null;
  plateMinutes: number | null;
  acceptedAt: number | null;
  doneAt: number | null;
  /** Minutes the kitchen added to the wait, and when it said the dish is out of stock (it is not made any more). */
  extraMinutes?: number;
  outAt?: number | null;
  own: boolean;
}

/** The minutes a dish takes from its accept: its minutes to plate and the wait the kitchen added. */
export const minutesOf = (l: TimedLine): number => (l.plateMinutes ?? 0) + (l.extraMinutes ?? 0);
const open = (l: TimedLine) => l.doneAt == null && l.outAt == null;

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
  const courses = new Set(lines.filter((l) => l.own && open(l)).map((l) => l.course ?? ""));
  const others = lines.filter((l) => !l.own && open(l) && courses.has(l.course ?? ""));
  const timed = others.filter((l) => minutesOf(l) > 0);
  if (!timed.length) return { lines: others, state: "none", minutesLeft: 0, fraction: 0 };
  const started = timed.filter((l) => l.acceptedAt != null);
  if (!started.length) return { lines: others, state: "waiting", minutesLeft: 0, fraction: 1 };
  const whole = Math.max(...started.map((l) => minutesOf(l) * 60_000));
  const left = Math.max(...started.map((l) => l.acceptedAt! + minutesOf(l) * 60_000)) - now;
  if (left <= 0) return { lines: others, state: "late", minutesLeft: 0, fraction: 0 };
  return { lines: others, state: "running", minutesLeft: Math.ceil(left / 60_000), fraction: Math.min(1, left / whole) };
}

/** Minutes a dish of the display's own still has, from its accept; null before the accept or without minutes to plate. */
export function ownLeft(line: TimedLine, now: number): number | null {
  if (line.acceptedAt == null || !open(line) || !minutesOf(line)) return null;
  return Math.ceil((line.acceptedAt + minutesOf(line) * 60_000 - now) / 60_000);
}

/** What an order's card says about itself: where it stands for this display, and how long it has been open. */
export type OrderStatus = "new" | "cooking" | "ready";

/** Minutes after booking at which an order with no minutes to plate counts as overdue. */
export const OVERDUE_FALLBACK_MINUTES = 20;

export interface OrderState {
  status: OrderStatus;
  /** Whole minutes since the order was booked. */
  elapsed: number;
  /** The order has been open longer than this display's dishes need (or the fallback), and is not ready. */
  overdue: boolean;
}

/**
 * The moment an order's minutes start counting: when it was booked, but an order that was parked counts from the moment it turned into
 * a normal one (its showing time, or when someone let it go), so a dish booked days ahead is not "late" the minute it appears.
 */
export const waitingSince = (o: { at: number; showsAt?: number | null; releasedAt?: number | null }): number =>
  Math.max(o.at, o.showsAt ?? 0, o.releasedAt ?? 0);

/**
 * The chip and the age pill of one order card. "New": nothing of this display's is accepted yet. "Cooking": accepted, something still
 * to do. "Ready": every dish of this display's is done (or out of stock). Overdue: not ready, and open longer than the longest of this
 * display's dishes needs to plate (counted from the booking, so a late accept shows), or longer than the fallback when none has minutes.
 */
export function stateOf(bookedAt: number, lines: readonly TimedLine[], now: number): OrderState {
  const own = lines.filter((l) => l.own);
  const waiting = own.filter(open);
  const status: OrderStatus = waiting.length === 0 ? "ready" : waiting.some((l) => l.acceptedAt != null) ? "cooking" : "new";
  const elapsed = Math.max(0, Math.floor((now - bookedAt) / 60_000));
  const needs = Math.max(0, ...waiting.map(minutesOf));
  const limit = needs > 0 ? needs : OVERDUE_FALLBACK_MINUTES;
  return { status, elapsed, overdue: status !== "ready" && elapsed > limit };
}
