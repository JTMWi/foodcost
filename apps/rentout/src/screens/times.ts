/** A day and a time typed on a form, as a moment (the phone's own clock). Null while either is missing. */
export function momentOf(day: string, time: string): number | null {
  if (!day) return null;
  const at = new Date(`${day}T${time || "00:00"}`).getTime();
  return Number.isNaN(at) ? null : at;
}
export function dayOfMoment(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export const shortMoment = (at: number) =>
  new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export function timeOfMoment(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
export const periodWords = (from: number, to: number) => `${shortMoment(from)} – ${shortMoment(to)}`;
