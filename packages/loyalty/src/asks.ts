import { InputError, type CompanyScope } from "@foodcost/db";
import type { Program, Reward } from "./program.ts";

/*
 * The guest's confirmation of a big reward (ADR 0040, L4). A reward whose size reaches the program's `confirmFrom` is not taken from the
 * balance because a staff member scanned a card: the staff member makes an ask, the guest confirms it on their own page, and only then does
 * the redeem go through. An ask lives ten minutes, is answered once and is used once. It holds ids and a state, nothing personal.
 */
export const ASK_MINUTES = 10;

export interface Ask {
  id: string;
  guestId: string;
  rewardId: string;
  siteId: string | null;
  state: "waiting" | "confirmed" | "declined" | "cancelled" | "used";
  expiresAt: number;
  /** True once the ten minutes are over and nobody used it. */
  expired: boolean;
}

/** Whether this reward needs the guest's yes. One number in the reward's own unit; 0 switches it off. */
export const needsConfirm = (program: Program, reward: Reward): boolean => program.confirmFrom > 0 && reward.cost >= program.confirmFrom;

const read = (
  row: {
    id: string;
    guest_id: string;
    reward_id: string;
    site_id: string | null;
    state: Ask["state"];
    expires_at: number;
  },
  now: number,
): Ask => ({
  id: row.id,
  guestId: row.guest_id,
  rewardId: row.reward_id,
  siteId: row.site_id,
  state: row.state,
  expiresAt: row.expires_at,
  expired: row.expires_at <= now && (row.state === "waiting" || row.state === "confirmed"),
});

/** Makes an ask; an older one still waiting for the same guest is withdrawn, so only one is ever open. */
export async function makeAsk(
  scope: CompanyScope,
  input: { guestId: string; rewardId: string; siteId: string | null; staffUserId: string | null },
  now = Date.now(),
): Promise<Ask> {
  await scope
    .updateTable("loyalty_asks")
    .set({ state: "cancelled", answered_at: now })
    .where("guest_id", "=", input.guestId)
    .where("state", "in", ["waiting", "confirmed"])
    .execute();
  const row = {
    id: crypto.randomUUID(),
    guest_id: input.guestId,
    reward_id: input.rewardId,
    site_id: input.siteId,
    staff_user_id: input.staffUserId,
    state: "waiting" as const,
    created_at: now,
    expires_at: now + ASK_MINUTES * 60_000,
    answered_at: null,
  };
  await scope.insertInto("loyalty_asks", row).execute();
  return read(row, now);
}

export async function getAsk(scope: CompanyScope, id: string, now = Date.now()): Promise<Ask | null> {
  const row = await scope.selectFrom("loyalty_asks").selectAll().where("id", "=", id).executeTakeFirst();
  return row ? read(row, now) : null;
}

/** The ask a guest has open (waiting for their answer), for their card page. */
export async function waitingAsk(scope: CompanyScope, guestId: string, now = Date.now()): Promise<Ask | null> {
  const row = await scope
    .selectFrom("loyalty_asks")
    .selectAll()
    .where("guest_id", "=", guestId)
    .where("state", "=", "waiting")
    .where("expires_at", ">", now)
    .orderBy("created_at", "desc")
    .executeTakeFirst();
  return row ? read(row, now) : null;
}

/** The guest's answer. It only works on this guest's own waiting ask that has not run out. */
export async function answerAsk(scope: CompanyScope, guestId: string, id: string, yes: boolean, now = Date.now()): Promise<Ask> {
  const ask = await getAsk(scope, id, now);
  if (!ask || ask.guestId !== guestId || ask.state !== "waiting" || ask.expired)
    throw new InputError("This request has run out. Ask the staff to make it again.");
  await scope
    .updateTable("loyalty_asks")
    .set({ state: yes ? "confirmed" : "declined", answered_at: now })
    .where("id", "=", id)
    .where("state", "=", "waiting")
    .execute();
  return { ...ask, state: yes ? "confirmed" : "declined" };
}

/** The staff member takes their ask back. */
export async function cancelAsk(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  await scope
    .updateTable("loyalty_asks")
    .set({ state: "cancelled", answered_at: now })
    .where("id", "=", id)
    .where("state", "in", ["waiting", "confirmed"])
    .execute();
}

/**
 * Spends a confirmed ask: it must be this guest's, for this reward, confirmed, not run out and not used before. Marking it used is one
 * conditional update, so two phones using the same ask at once cannot both succeed.
 */
export async function useAsk(
  scope: CompanyScope,
  input: { askId: string; guestId: string; rewardId: string },
  now = Date.now(),
): Promise<void> {
  const ask = await getAsk(scope, input.askId, now);
  if (!ask || ask.guestId !== input.guestId || ask.rewardId !== input.rewardId)
    throw new InputError("This reward needs the guest to confirm it on their card first.", "rewardId");
  if (ask.state !== "confirmed" || ask.expired)
    throw new InputError("The guest has not confirmed yet, or the request has run out.", "rewardId");
  const done = await scope
    .updateTable("loyalty_asks")
    .set({ state: "used", answered_at: now })
    .where("id", "=", input.askId)
    .where("state", "=", "confirmed")
    .executeTakeFirst();
  if (!done || Number(done.numUpdatedRows ?? 1) === 0) throw new InputError("This confirmation was already used.", "rewardId");
}
