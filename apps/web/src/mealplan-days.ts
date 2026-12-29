/* Days of the meal plan on the phone: an ISO date ("2026-12-29"), weeks that start on Monday, sums made on the calendar in UTC. */
export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const mondayOf = (day: string): string => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
};
/** Today on this phone's own clock. */
export const today = (): string => new Date().toLocaleDateString("en-CA");
