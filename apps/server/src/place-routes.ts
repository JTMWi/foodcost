import { randomBytes } from "node:crypto";
import type { Context, Hono } from "hono";
import { placeKeysBySite } from "@foodcost/auth";
import { InputError, type CompanyScope } from "@foodcost/db";
import { cleanRules, codeMatches, evaluate, outsideMessage, readRules, tagMatches, tagToken, type PlaceRules } from "@foodcost/roster";
import { behindUntrustedProxy } from "./client-ip.ts";
import type { Env, Kit } from "./route-kit.ts";
import type { BlockList } from "node:net";

/**
 * Where a person may clock in from their own phone (ADR 0029, phase 4). The rules of a site are in `sites.clock_rules`; what a phone
 * brings (its address, a code read from a screen, a tag, a position read once at the tap) is checked and dropped. The clock event
 * records which way passed, never coordinates or an address. The tag's key is a company setting, so it is never in a backup.
 */
const NFC_KEY = (siteId: string) => `clock.nfcKey:${siteId}`;
const WRONG_CODES = { windowMs: 10 * 60_000, max: 10 };

async function nfcKey(scope: CompanyScope, siteId: string, make: boolean): Promise<string | null> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", NFC_KEY(siteId)).executeTakeFirst();
  if (row || !make) return row?.value ?? null;
  return setNfcKey(scope, siteId);
}
async function setNfcKey(scope: CompanyScope, siteId: string): Promise<string> {
  const value = randomBytes(24).toString("base64url");
  const now = Date.now();
  await scope
    .insertInto("company_settings", { key: NFC_KEY(siteId), value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return value;
}

export function placeRoutes(app: Hono<Env>, k: Kit, trustedProxies: BlockList | null) {
  const { allowed, refuse, run, body, log, baseURL } = k;
  const wrong = new Map<string, { at: number; n: number }>();

  const tagUrl = (siteId: string, key: string) => `${baseURL.replace(/\/$/, "")}/shifts/#tag/${siteId}.${tagToken(key, siteId)}`;

  /** What a phone brought at the tap, as the person's own request carries it. Coordinates are read here and never stored. */
  function evidenceOf(c: Context<Env>, place: unknown) {
    const o = place && typeof place === "object" ? (place as Record<string, unknown>) : {};
    const lat = typeof o.lat === "number" && Math.abs(o.lat) <= 90 ? o.lat : null;
    const lng = typeof o.lng === "number" && Math.abs(o.lng) <= 180 ? o.lng : null;
    return {
      ip: c.get("ip") ?? null,
      position: lat !== null && lng !== null ? { lat, lng } : null,
      code: typeof o.code === "string" ? o.code.trim().slice(0, 12) : null,
      tag: typeof o.tag === "string" ? o.tag.slice(0, 64) : null,
      tagSite: typeof o.tagSite === "string" ? o.tagSite.slice(0, 64) : null,
    };
  }

  /**
   * The `placeCheck` of a clock-in: reads the site's rules, tests what the phone brought, and returns what is recorded or refuses in
   * plain words. `keys` are the clock-in code keys of the screens at each site, read before the transaction.
   */
  function checker(c: Context<Env>, place: unknown, keys: Map<string, string[]>) {
    const ev = evidenceOf(c, place);
    const who = c.get("member").userId;
    return async (s: CompanyScope, siteId: string, now: number, how?: { chosen: boolean }) => {
      const row = await s.selectFrom("sites").select("clock_rules").where("id", "=", siteId).executeTakeFirst();
      const rules = readRules(row?.clock_rules ?? null);
      if (rules.own === "anywhere") {
        if (!how?.chosen) return null;
        // No shift says where this person is and they picked a site without rules. Where another site has rules that would be the
        // way around them, so it goes through and is shown to a manager as a clock-in from outside. Nothing is refused.
        const others = await s.selectFrom("sites").select(["id", "clock_rules"]).where("archived_at", "is", null).execute();
        const ruled = others.some((o) => o.id !== siteId && readRules(o.clock_rules).own !== "anywhere");
        return ruled ? { method: "outside", flagged: true } : null;
      }
      if (rules.own === "off")
        throw new InputError(
          "This place doesn't take clock-ins from your own phone. Use the tablet here, or ask a manager to add your time.",
          "place",
        );
      let codeOk = false;
      if (ev.code && rules.methods.includes("code")) {
        const w = wrong.get(who);
        if (w && now - w.at < WRONG_CODES.windowMs && w.n >= WRONG_CODES.max)
          throw new InputError("Too many wrong codes. Wait a few minutes, then try again.", "place");
        codeOk = codeMatches(keys.get(siteId) ?? [], ev.code, now);
        if (!codeOk) {
          const seen = wrong.get(who);
          if (!seen || now - seen.at >= WRONG_CODES.windowMs) wrong.set(who, { at: now, n: 1 });
          else seen.n += 1;
          if (wrong.size > 5000) for (const [key, v] of wrong) if (now - v.at > WRONG_CODES.windowMs) wrong.delete(key);
        }
      }
      let tagOk = false;
      if (ev.tag && ev.tagSite === siteId && rules.methods.includes("tag"))
        tagOk = tagMatches(await nfcKey(s, siteId, false), siteId, ev.tag);
      const verdict = evaluate(rules, { ip: ev.ip, position: ev.position, codeOk, tagOk });
      if (!verdict.ok) throw new InputError(outsideMessage(rules), "place");
      return verdict.place;
    };
  }

  /** What the phone's clock card needs to know about each site: whether to ask for a position or a code. No address, no circle, no key. */
  const summaryOf = (rules: PlaceRules) => ({
    own: rules.own,
    circle: rules.own === "place" && rules.methods.includes("circle"),
    code: rules.own === "place" && rules.methods.includes("code"),
    tag: rules.own === "place" && rules.methods.includes("tag"),
    ip: rules.own === "place" && rules.methods.includes("ip"),
  });

  /* ---- the rules, for owners, admins and managers ---- */
  app.get("/clock/rules", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    return c.json(
      await run(c, async (s) => {
        const sites = await s.selectFrom("sites").select(["id", "name", "clock_rules"]).where("archived_at", "is", null).execute();
        const out = [];
        for (const site of sites.sort((a, b) => a.name.localeCompare(b.name))) {
          const key = await nfcKey(s, site.id, false);
          out.push({ id: site.id, name: site.name, rules: readRules(site.clock_rules), tagUrl: key ? tagUrl(site.id, key) : null });
        }
        return { sites: out };
      }),
    );
  });
  app.get("/clock/my-address", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    return c.json({ ip: c.get("ip") ?? null, behindProxy: behindUntrustedProxy(c, trustedProxies) });
  });
  app.put("/clock/rules/:siteId", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    const rules = cleanRules(input);
    if (rules.own === "place" && rules.methods.includes("ip") && behindUntrustedProxy(c, trustedProxies))
      throw new InputError(
        "This server sits behind a proxy it was not told about, so every phone looks like the proxy's address. Ask whoever runs the server to set TRUSTED_PROXIES first, or choose another way.",
        "ips",
      );
    const siteId = c.req.param("siteId");
    const out = await run(c, async (s) => {
      const site = await s.selectFrom("sites").select("id").where("id", "=", siteId).where("archived_at", "is", null).executeTakeFirst();
      if (!site) throw new InputError("That site isn't here any more.", "siteId");
      const keep = rules.own === "anywhere" ? null : JSON.stringify(rules);
      await s.updateTable("sites").set({ clock_rules: keep }).where("id", "=", siteId).execute();
      const key = rules.methods.includes("tag") && rules.own === "place" ? await nfcKey(s, siteId, true) : await nfcKey(s, siteId, false);
      return { rules, tagUrl: key ? tagUrl(siteId, key) : null };
    });
    await log(c, "clock.rules", { siteId, own: rules.own, methods: rules.methods.join(",") });
    return c.json(out);
  });
  app.post("/clock/rules/:siteId/new-tag", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const siteId = c.req.param("siteId");
    const out = await run(c, async (s) => {
      const site = await s.selectFrom("sites").select("id").where("id", "=", siteId).where("archived_at", "is", null).executeTakeFirst();
      if (!site) throw new InputError("That site isn't here any more.", "siteId");
      return { tagUrl: tagUrl(siteId, await setNfcKey(s, siteId)) };
    });
    await log(c, "clock.newTag", { siteId });
    return c.json(out);
  });

  return {
    /** Keys of the clock-in codes on screens, by site. Call before `run`. */
    keysOf: (companyId: string) => placeKeysBySite(k.db, companyId),
    checker,
    summaryOf,
  };
}
