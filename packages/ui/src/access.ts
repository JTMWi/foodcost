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
  plan?: PlanReach;
}
/** Whom the person may plan shifts for (the server's answer; it decides, this only shortens the lists). */
export interface PlanReach {
  all: boolean;
  /** Also the holder's own team (the server knows who is in it, so the lists are not shortened for them). */
  team?: boolean;
  positions: readonly string[];
  sites: readonly string[];
}
const known = new Map<string, Known>();

/** Keeps what /me said about the person's roles. `role` is the text the membership holds (commas between roles). */
export function rememberAccess(
  role: string,
  permissions: readonly string[] | undefined,
  roles?: readonly string[],
  plan?: PlanReach,
): void {
  if (!permissions) return;
  known.set(role, { switches: new Set(permissions), roles: roles ?? role.split(",").map((r) => r.trim()), ...(plan ? { plan } : {}) });
}

/** True when the person may plan for someone with these positions (unknown: yes, the server refuses what is not allowed). */
export function plansForPositions(role: string, positionIds: readonly string[]): boolean {
  const plan = known.get(role)?.plan;
  if (!plan || plan.all || plan.team) return true;
  return positionIds.length > 0 && positionIds.every((p) => plan.positions.includes(p));
}

/** True when the person may plan open shifts, or name someone, in this position. */
export function plansPosition(role: string, positionId: string): boolean {
  const plan = known.get(role)?.plan;
  return !plan || plan.all || plan.positions.includes(positionId);
}

/** True when the person plans at this site (an empty list of sites means every site). */
export function plansSite(role: string, siteId: string): boolean {
  const plan = known.get(role)?.plan;
  return !plan || plan.all || plan.sites.length === 0 || plan.sites.includes(siteId);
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
