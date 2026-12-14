/*
 * Links that say where a person is (ADR 0029, phase 4): `#tag/<site>.<token>` from the tag
 * at the door. The page notes what it was given for the next clock-in, in this tab only, and goes on to My shifts. Nothing is sent
 * until the person taps Clock in.
 */
const KEY = "foodcost.here";
const TAG_MS = 30 * 60_000;

interface Kept {
  tag?: { site: string; token: string; at: number };
}
const read = (): Kept => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Kept;
  } catch {
    return {};
  }
};
const write = (k: Kept) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(k));
  } catch {
    /* private mode: the link is then just a link to My shifts */
  }
};

/** Takes a place link out of the address, keeps what it carries and points the address at My shifts. True when it was one. */
export function takePlaceLink(now = Date.now()): boolean {
  const hash = window.location.hash;
  const tag = /^#tag\/([A-Za-z0-9_-]{8,64})\.([A-Za-z0-9_-]{8,64})$/.exec(hash);
  if (!tag) return false;
  const kept = read();
  kept.tag = { site: tag[1]!, token: tag[2]!, at: now };
  write(kept);
  window.location.replace("#my");
  return true;
}

export function keptTag(site: string, now = Date.now()) {
  const t = read().tag;
  return t && t.site === site && now - t.at < TAG_MS ? t.token : null;
}
export function forgetPlace() {
  write({});
}

/** The phone's position, read once for this tap and handed back; null when it is not offered, not allowed or too slow. */
export function readPosition(): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation || window.isSecureContext === false) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  });
}
