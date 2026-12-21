import type { Context, Hono } from "hono";
import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";
import {
  detailsRequired,
  detailsStatus,
  hasNationalNumber,
  hasPrivateDetails,
  nationalNumbers,
  privateDetails,
  setDetailsRequired,
  setBankAccount,
  setHomeAddress,
  setNationalNumber,
  staffOfUser,
} from "@foodcost/roster";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * A person's own sealed details (ADR 0043, phase 2): national number, bank account and home address, read and saved by the
 * person themselves, whatever their role. "Me" is the person this login is linked to and never an id from the request. John's
 * rule: someone who is signed in sees their own details without another password step; the sealed values still never appear in
 * a list, a log or the change history. Every look and save is written to the security log with the names of the fields only.
 * The same checks and the same sealing as the `hr` routes (`document-routes.ts`) are used, so a number saved here is the one
 * Dimona and the till read.
 */
const NO_KEY =
  "This server has no seal key (FOODCOST_SEAL_KEY), so it can't keep personal details safely. Ask whoever runs the server to set one.";
const FIELDS = ["nationalNumber", "iban", "address"] as const;
const WINDOW_MS = 60_000;
const MOST_WRITES = 10;
const MOST_READS = 60;

export function myDetailsRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { run, body, log, allowed, refuse } = k;
  const seen = new Map<string, { at: number; n: number }>();
  /** True when this login asked too often in the last minute. Kept per login, so one person can't slow another. */
  const tooMany = (c: Context<Env>, kind: "read" | "write", most: number): boolean => {
    const key = `${kind}:${c.get("member").userId}`;
    const now = Date.now();
    const s = seen.get(key);
    if (!s || now - s.at > WINDOW_MS) seen.set(key, { at: now, n: 1 });
    else if (++s.n > most) return true;
    if (seen.size > 5000) for (const [id, v] of seen) if (now - v.at > WINDOW_MS) seen.delete(id);
    return false;
  };
  const slow = (c: Context<Env>) => c.json({ error: "Too many tries. Wait a minute and try again." }, 429, { "Retry-After": "60" });
  const me = async (c: Context<Env>, s: CompanyScope) => {
    const person = await staffOfUser(s, c.get("member").userId);
    if (!person) throw new InputError("Your login isn't linked to a person in the staff list yet. Ask your manager to link it.", "me");
    return person;
  };

  app.get("/my/details", async (c) => {
    if (tooMany(c, "read", MOST_READS)) return slow(c);
    const out = await run(c, async (s) => {
      const person = await staffOfUser(s, c.get("member").userId);
      if (!person) return null;
      const has = { nationalNumber: (await hasNationalNumber(s)).has(person.id), ...(await hasPrivateDetails(s, person.id)) };
      const open = sealer && (has.nationalNumber || has.iban || has.address);
      const number = open && has.nationalNumber ? ((await nationalNumbers(s, sealer, [person.id])).get(person.id) ?? null) : null;
      const rest = open && sealer ? await privateDetails(s, sealer, person.id) : { iban: null, address: null };
      return {
        me: person,
        canSeal: sealer !== null,
        required: await detailsRequired(s),
        has: { nationalNumber: has.nationalNumber, iban: has.iban, address: has.address },
        nationalNumber: number,
        iban: rest.iban,
        address: rest.address,
      };
    });
    c.header("Cache-Control", "no-store");
    if (!out)
      return c.json({ me: null, canSeal: sealer !== null, required: false, has: { nationalNumber: false, iban: false, address: false } });
    await log(c, "my_details.read", { staffId: out.me.id });
    return c.json(out);
  });

  // Only the fields that are in the body change; a field sent empty is taken away. Everything is checked before anything is
  // written (one transaction), so a wrong IBAN leaves the number alone too.
  app.put("/my/details", async (c) => {
    const input = await body<{ nationalNumber?: unknown; iban?: unknown; address?: unknown }>(c);
    const fields = FIELDS.filter((f) => input[f] !== undefined);
    if (fields.length === 0) throw new InputError("Nothing to save: send at least one detail.", "nationalNumber");
    if (!sealer) throw new InputError(NO_KEY, fields[0]);
    if (tooMany(c, "write", MOST_WRITES)) return slow(c);
    const staffId = await run(c, async (s) => {
      const person = await me(c, s);
      if (fields.includes("nationalNumber")) await setNationalNumber(s, sealer, person.id, input.nationalNumber);
      if (fields.includes("iban")) await setBankAccount(s, sealer, person.id, input.iban);
      if (fields.includes("address")) await setHomeAddress(s, sealer, person.id, input.address);
      return person.id;
    });
    await log(c, "my_details.changed", { staffId, fields: fields.join(",") });
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true });
  });

  // What the managers see: who has given which detail, yes or no, never a value (ADR 0043, phase 3). These two paths must be
  // registered before `/people/:id`.
  app.get("/people/details-status", async (c) => {
    if (!allowed(c, "staff", "read")) return refuse(c);
    return c.json(
      await run(c, async (s) => ({ required: await detailsRequired(s), canSeal: sealer !== null, people: await detailsStatus(s) })),
    );
  });
  app.put("/people/details-required", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ required?: unknown }>(c);
    const required = await run(c, (s) => setDetailsRequired(s, input.required));
    await log(c, "details_required.changed", { required });
    return c.json({ required });
  });
}
