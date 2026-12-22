import type { Context, Hono } from "hono";
import {
  adjustBalance,
  balanceOf,
  birthdayDue,
  earnFromSale,
  eraseGuest,
  exportGuest,
  getProgram,
  giveBirthday,
  guestOfCode,
  joinGuest,
  listRewards,
  oddActivity,
  redeemReward,
  startRedeem,
  getAsk,
  cancelAsk,
  replaceCard,
  saveProgram,
  saveReward,
} from "@foodcost/loyalty";
import { memberNames } from "@foodcost/auth";
import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";
import { getWalletSettings, saveWalletSettings } from "./loyalty-wallet.ts";

/**
 * Guest loyalty (ADR 0040): the staff side. The program and its rewards are set by whoever has `loyalty write`; a card is read, credited,
 * spent from and replaced by whoever has `loyalty redeem`; a hand correction needs `loyalty adjust` and a note. A guest's name, email or
 * birth date is never answered here except in the export a guest asks for, and a personal API token reaches nothing of loyalty (`APP_ONLY`).
 * What a card shows to staff is the first name and the balance: nothing else.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The business day a credit counts for: the one the phone sent when it is today or next to it, else today (UTC). */
function dayOf(raw: unknown, now = Date.now()): string {
  const today = new Date(now).toISOString().slice(0, 10);
  if (typeof raw !== "string" || !DAY.test(raw)) return today;
  const gap = Math.abs(Date.parse(`${raw}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`));
  return gap <= 86_400_000 ? raw : today;
}

export function loyaltyRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { db, allowed, refuse, run, body, passwordAgain, log } = k;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const sealed = (): Sealer => {
    if (!sealer) throw new InputError("This install has no key for sealed details yet. Ask whoever runs the server.");
    return sealer;
  };
  /** The guest of a typed or scanned code, or a plain refusal that is the same for every reason. */
  const guestOf = async (s: CompanyScope, raw: unknown) => {
    const g = await guestOfCode(s, text(raw));
    if (!g) throw new InputError("No open card has that code. Check it, or ask the guest to open their card.", "code");
    return g;
  };
  const userOf = (c: Context<Env>) => c.get("member").userId;

  app.get("/loyalty/program", async (c) => {
    if (!allowed(c, "loyalty", "read")) return refuse(c);
    return c.json(await run(c, async (s) => ({ program: await getProgram(s), rewards: await listRewards(s) })));
  });

  /**
   * The odd-activity list (L7): read from the loyalty ledger alone. Owners and admins only (`settings write`), because it is about what staff
   * did. It lists and nothing more. A card is named by the first characters of its number, never by the guest.
   */
  app.get("/loyalty/odd-activity", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const days = Number(c.req.query("days") ?? 30) || 30;
    const flags = await run(c, (s) => oddActivity(s, days));
    const names = await memberNames(db, c.get("member").companyId, [...new Set(flags.map((f) => f.staffUserId))]);
    return c.json(
      flags.map(({ staffUserId, guestId, ...f }) => ({
        ...f,
        by: names.get(staffUserId) ?? null,
        card: guestId ? guestId.slice(0, 6) : null,
      })),
    );
  });

  /** Wallet cards (phase 3): the business's own Google Wallet details. The private key is written, never read back. */
  app.get("/loyalty/wallet", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    return c.json(await run(c, (s) => getWalletSettings(s)));
  });
  app.put("/loyalty/wallet", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    if (input.privateKey !== undefined) {
      const bad = passwordAgain(c);
      if (bad) return bad;
    }
    const out = await run(c, (s) => saveWalletSettings(s, sealer, input));
    await log(c, "loyalty.wallet_saved");
    return c.json(out);
  });

  /** The page a poster or a till slip points guests at, and the picture of its QR code. */
  app.get("/loyalty/join-link", (c) => {
    if (!allowed(c, "loyalty", "read")) return refuse(c);
    const id = encodeURIComponent(c.get("member").companyId);
    return c.json({ url: `${k.baseURL}/api/guest/join/${id}`, qr: `/api/guest/join-qr/${id}` });
  });

  app.put("/loyalty/program", async (c) => {
    if (!allowed(c, "loyalty", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, async (s) => ({ program: await saveProgram(s, input), rewards: await listRewards(s) })));
  });

  app.post("/loyalty/rewards", async (c) => {
    if (!allowed(c, "loyalty", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, (s) => saveReward(s, input)), 201);
  });

  app.put("/loyalty/rewards/:id", async (c) => {
    if (!allowed(c, "loyalty", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, (s) => saveReward(s, input, c.req.param("id"))));
  });

  /** What staff see of a card: the first name, the balance and the rewards on offer that the guest can afford. */
  app.get("/loyalty/card", async (c) => {
    if (!allowed(c, "loyalty", "redeem")) return refuse(c);
    const siteId = c.req.query("site") ?? null;
    return c.json(
      await run(c, async (s) => {
        const g = await guestOf(s, c.req.query("code"));
        const balance = await balanceOf(s, g.guestId, siteId);
        const rewards = (await listRewards(s, true)).map((r) => ({
          ...r,
          affordable: (r.unit === "stamps" ? balance.stamps : balance.points) >= r.cost,
        }));
        const program = await getProgram(s);
        return {
          firstName: (await exportGuest(s, sealed(), g.guestId)).guest.firstName,
          balance,
          rewards,
          stampGoal: program.stampsOn ? program.stampGoal : null,
          // Only the points on offer, never the birth date: it is opened for this one question and stays sealed.
          birthday: await birthdayDue(s, sealed(), g.guestId),
        };
      }),
    );
  });

  /** Someone at the till signs a guest up with them: the guest still ticks the box themselves, here by saying yes to staff. */
  app.post("/loyalty/guests", async (c) => {
    if (!allowed(c, "loyalty", "redeem")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    const joined = await run(c, (s) => joinGuest(s, sealed(), { ...input, how: "staff" }));
    return c.json({ code: joined.code, key: joined.key }, 201);
  });

  /** A sale credited to a card. `saleId` is the phone's own attempt id, so a try again counts once. */
  app.post("/loyalty/credit", async (c) => {
    if (!allowed(c, "loyalty", "redeem")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    const cents = input.totalCents;
    if (typeof cents !== "number" || !Number.isInteger(cents) || cents < 0 || cents > 10_000_000)
      throw new InputError("Type what the guest paid, in cents or euros, as a number above zero.", "totalCents");
    const saleId = text(input.saleId).trim();
    return c.json(
      await run(c, async (s) => {
        const g = await guestOf(s, input.code);
        const earned = await earnFromSale(s, {
          guestId: g.guestId,
          staffUserId: userOf(c),
          sale: {
            saleId,
            siteId: typeof input.siteId === "string" && input.siteId ? input.siteId : null,
            day: dayOf(input.day),
            totalCents: cents,
            lines: [{ menuItemId: null, quantity: 1, cents }],
          },
        });
        return { ...earned, balance: await balanceOf(s, g.guestId, typeof input.siteId === "string" ? input.siteId : null) };
      }),
    );
  });

  /**
   * Takes a reward. A big one (L4) first answers `waiting` with an ask the guest confirms on their own card page; the staff member then sends
   * the same request again with `askId` once the guest has said yes. Small rewards are taken at once.
   */
  app.post("/loyalty/redeem", async (c) => {
    if (!allowed(c, "loyalty", "redeem")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(
      await run(c, async (s) => {
        const g = await guestOf(s, input.code);
        const one = {
          guestId: g.guestId,
          rewardId: text(input.rewardId),
          siteId: typeof input.siteId === "string" && input.siteId ? input.siteId : null,
          staffUserId: userOf(c),
        };
        if (typeof input.askId === "string" && input.askId) return redeemReward(s, { ...one, askId: input.askId });
        const first = await startRedeem(s, one);
        return "done" in first ? first.done : { waiting: first.waiting };
      }),
    );
  });

  /** Where a big reward's ask stands, for the staff member's phone to look at. */
  app.get("/loyalty/asks/:id", async (c) => {
    if (!allowed(c, "loyalty", "redeem")) return refuse(c);
    const ask = await run(c, (s) => getAsk(s, c.req.param("id")));
    return ask ? c.json({ state: ask.state, expired: ask.expired, expiresAt: ask.expiresAt }) : c.json({ error: "Not found." }, 404);
  });

  app.post("/loyalty/asks/:id/cancel", async (c) => {
    if (!allowed(c, "loyalty", "redeem")) return refuse(c);
    await run(c, (s) => cancelAsk(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  /** The birthday points, once a year around the guest's birthday. */
  app.post("/loyalty/birthday", async (c) => {
    if (!allowed(c, "loyalty", "redeem")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(
      await run(c, async (s) => {
        const g = await guestOf(s, input.code);
        const balance = await giveBirthday(s, sealed(), {
          guestId: g.guestId,
          siteId: typeof input.siteId === "string" && input.siteId ? input.siteId : null,
          staffUserId: userOf(c),
        });
        return { balance };
      }),
    );
  });

  app.post("/loyalty/adjust", async (c) => {
    if (!allowed(c, "loyalty", "adjust")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    const out = await run(c, async (s) => {
      const g = await guestOf(s, input.code);
      const balance = await adjustBalance(s, {
        guestId: g.guestId,
        points: typeof input.points === "number" ? input.points : 0,
        stamps: typeof input.stamps === "number" ? input.stamps : 0,
        siteId: typeof input.siteId === "string" && input.siteId ? input.siteId : null,
        note: input.note,
        staffUserId: userOf(c),
      });
      return { balance };
    });
    // A hand correction is the one change to a balance that no sale or reward explains: it is also written to the security log.
    await log(c, "loyalty.balance_adjusted");
    return c.json(out);
  });

  /** A lost phone: the old code and page stop working and the new ones are shown once. */
  app.post("/loyalty/card/replace", async (c) => {
    if (!allowed(c, "loyalty", "redeem")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    const card = await run(c, async (s) => replaceCard(s, (await guestOf(s, input.code)).guestId));
    await log(c, "loyalty.card_replaced");
    return c.json(card);
  });

  /** What is kept about a guest, for the guest who asks, by the card code. */
  app.get("/loyalty/guest", async (c) => {
    if (!allowed(c, "loyalty", "write")) return refuse(c);
    const found = await run(c, async (s) => exportGuest(s, sealed(), (await guestOf(s, c.req.query("code"))).guestId));
    await log(c, "loyalty.guest_exported");
    return c.json(found);
  });

  app.post("/loyalty/guest/erase", async (c) => {
    if (!allowed(c, "loyalty", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const input = await body<Record<string, unknown>>(c);
    await run(c, async (s) => eraseGuest(s, (await guestOf(s, input.code)).guestId, "staff"));
    await log(c, "loyalty.guest_erased");
    return c.json({ ok: true });
  });
}
