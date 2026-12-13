/**
 * What the signed-in person's roles allow, as the server worked it out (`GET /api/me`, ADR 0027). A person may hold
 * several roles, and a business may have made roles of its own, so a screen can't tell what a role allows from its
 * name. The apps call `rememberAccess` with each answer of /me; their helpers (`seesCosts`, `plansRoster`, ...) then
 * ask `mayDo`. Where /me has not answered yet (and in screen tests that hand a role name straight to a screen) the
 * helper's own guess from the role name is used. Either way the server's `can()` decides; this only hides buttons.
 */
interface Known {
  switches: ReadonlySet<string>;
  roles: readonly string[];
}
const known = new Map<string, Known>();

/** Keeps what /me said about the person's roles. `role` is the text the membership holds (commas between roles). */
export function rememberAccess(role: string, permissions: readonly string[] | undefined, roles?: readonly string[]): void {
  if (!permissions) return;
  known.set(role, { switches: new Set(permissions), roles: roles ?? role.split(",").map((r) => r.trim()) });
}

/** True when the person's roles allow `action` on `area`; `guess` answers where nothing is known about these roles. */
export function mayDo(role: string, area: string, action: string, guess: () => boolean): boolean {
  const k = known.get(role);
  return k ? k.switches.has(`${area}.${action}`) : guess();
}

/** True when one of the person's roles is Owner. */
export function holdsOwner(role: string): boolean {
  return (known.get(role)?.roles ?? role.split(",").map((r) => r.trim())).includes("owner");
}
