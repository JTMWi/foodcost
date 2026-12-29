import { randomUUID } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { isPrivateIp, withCompany, type CompanyScope, type Db, type Sealer } from "@foodcost/db";
import { secretsOf, viewOf, type PartnerEvent } from "./partners.ts";
import { signatureOf } from "./sign.ts";

/*
 * Telling partners (ADR 0049, phase 1). `queuePartnerEvent` is called inside the transaction of what happened, so a message is queued
 * if and only if the thing happened; `sendDue` sends between transactions. A partner that is slow or down never slows anything: the
 * message waits and is tried again with growing waits, and is given up on after a day. The body holds ids, amounts and counts only.
 */
export const TRIES_MAX = 8;
/** Minutes to wait after the first, second, ... failed try. */
export const RETRY_AFTER_MIN = [1, 5, 15, 60, 120, 240, 480];
/** A queued message older than this is given up on, as it would be old news. */
export const GIVE_UP_MS = 24 * 3_600_000;
export const LEASE_MS = 5 * 60_000;
export const TIMEOUT_MS = 10_000;
/** After this many failures in one round a partner is left alone until the next one, so one dead address cannot hold the round. */
export const FAILS_PER_ROUND = 3;
export const KEPT_DAYS = 14;

export interface PartnerMessage {
  /** Names the thing that happened, so a second report of it is a repeat: `<event>:<id of the thing>`. */
  key: string;
  event: PartnerEvent;
  siteId: string | null;
  at: number;
  data: Record<string, unknown>;
}

/** Queues a message for every partner that is on, wants this event and hears about this site (or only for the partners named). Returns how many. */
export async function queuePartnerEvent(scope: CompanyScope, m: PartnerMessage, now = Date.now(), only?: string[]): Promise<number> {
  const rows = await scope
    .selectFrom("partners")
    .select(["id", "name", "url", "events", "site_ids", "hooks", "enabled", "created_at", "updated_at"])
    .where("enabled", "=", 1)
    .execute();
  let queued = 0;
  for (const p of rows.map(viewOf)) {
    // `only` names the partners of a test message: it goes to them whatever they listen for.
    if (only) {
      if (!only.includes(p.id)) continue;
    } else {
      if (!p.events.includes(m.event)) continue;
      if (p.siteIds && (!m.siteId || !p.siteIds.includes(m.siteId))) continue;
    }
    const there = await scope
      .selectFrom("partner_deliveries")
      .select("id")
      .where("partner_id", "=", p.id)
      .where("event_id", "=", m.key)
      .executeTakeFirst();
    if (there) continue;
    const id = randomUUID();
    await scope
      .insertInto("partner_deliveries", {
        id,
        partner_id: p.id,
        event: m.event,
        event_id: m.key,
        body: JSON.stringify({ id: m.key, type: m.event, at: m.at, siteId: m.siteId, data: m.data }),
        status: "queued",
        attempts: 0,
        next_try_at: now,
        last_status: null,
        last_error: null,
        created_at: now,
        sent_at: null,
      })
      .execute();
    queued++;
  }
  return queued;
}

export interface PartnerRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  /** How long to wait for the answer; a tell message waits 10 seconds, an ask hook 3. */
  timeoutMs?: number;
  /** How many letters of the answer to keep; 2000 for the log of a tell message, more for an ask whose answer is read. */
  keep?: number;
}
export type PartnerPost = (req: PartnerRequest) => Promise<{ status: number; text: string; headers?: Record<string, string> }>;

const PRIVATE = "The partner's address is on a private network, which isn't allowed.";
/** The real call: https only, every resolved address checked, no redirect followed, at most 2000 letters of the answer kept. */
export const httpsPostGuarded: PartnerPost = (req) =>
  new Promise((resolve, reject) => {
    const lookup = (
      hostname: string,
      options: object,
      cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      dnsLookup(hostname, { ...options, all: true }, (err, list) => {
        if (err) return cb(err, "");
        if (list.some((x) => isPrivateIp(x.address))) return cb(Object.assign(new Error(PRIVATE), { code: "EBLOCKED" }), "");
        if ((options as { all?: boolean }).all) return cb(null, list);
        cb(null, list[0]!.address, list[0]!.family);
      });
    };
    const out = request(
      req.url,
      {
        method: "POST",
        headers: { ...req.headers, "content-length": String(Buffer.byteLength(req.body)) },
        lookup,
        timeout: req.timeoutMs ?? TIMEOUT_MS,
      },
      (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        const keep = req.keep ?? 2000;
        res.on("data", (d: Buffer) => {
          if ((size += d.length) <= keep) parts.push(d);
        });
        res.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") headers[k.toLowerCase()] = v;
          // An answer larger than we keep is cut, and a cut answer never reads as JSON, so it is refused rather than half believed.
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString("utf8"), headers });
        });
        res.on("error", reject);
      },
    );
    out.on("timeout", () =>
      out.destroy(new Error(`The partner did not answer in ${Math.round((req.timeoutMs ?? TIMEOUT_MS) / 1000)} seconds.`)),
    );
    out.on("error", reject);
    out.end(req.body);
  });

/** One line a person can read, with nothing of a secret or a signature in it. */
const reasonOf = (status: number, text: string) =>
  `The partner answered ${status}${text.trim() ? `: ${text.replace(/\s+/g, " ").trim().slice(0, 120)}` : ""}`;
const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 200);

interface Due {
  id: string;
  partnerId: string;
  event: string;
  eventId: string;
  body: string;
  attempts: number;
  createdAt: number;
}
/** Takes what is due and holds it for five minutes, so a second tick (or server) doesn't send it twice. */
async function claimDue(scope: CompanyScope, now: number, limit = 50): Promise<Due[]> {
  const rows = await scope
    .selectFrom("partner_deliveries")
    .select(["id", "partner_id", "event", "event_id", "body", "attempts", "created_at"])
    .where("status", "=", "queued")
    .where("next_try_at", "<=", now)
    .orderBy("created_at")
    .orderBy("id")
    .limit(limit)
    .execute();
  const out: Due[] = [];
  for (const r of rows) {
    await scope
      .updateTable("partner_deliveries")
      .set({ attempts: r.attempts + 1, next_try_at: now + LEASE_MS })
      .where("id", "=", r.id)
      .execute();
    out.push({
      id: r.id,
      partnerId: r.partner_id,
      event: r.event,
      eventId: r.event_id,
      body: r.body,
      attempts: r.attempts + 1,
      createdAt: Number(r.created_at),
    });
  }
  return out;
}

/**
 * Sends what is due, for every business. The partner's address and secret are read in one transaction, the call is made outside any,
 * and the answer is written in another. Returns how many went and how many failed this round.
 */
export async function sendDue(
  db: Db,
  sealer: Sealer,
  post: PartnerPost = httpsPostGuarded,
  now = Date.now(),
): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const { id: companyId } of await db.kysely.selectFrom("companies").select("id").execute()) {
    const due = await withCompany(db, companyId, (s) => claimDue(s, now));
    const fails = new Map<string, number>();
    for (const d of due) {
      const target = await withCompany(db, companyId, async (s) => {
        const p = await s.selectFrom("partners").select(["url", "enabled"]).where("id", "=", d.partnerId).executeTakeFirst();
        if (!p) return null;
        return { url: p.url, enabled: p.enabled === 1, secrets: await secretsOf(s, sealer, d.partnerId, now) };
      });
      if (!target || !target.enabled || !target.secrets) {
        // Gone or switched off: nothing to tell, and nothing to keep that would be sent later by mistake.
        await withCompany(db, companyId, (s) =>
          s
            .updateTable("partner_deliveries")
            .set({ status: "failed", last_error: "The partner was switched off or removed before this went out." })
            .where("id", "=", d.id)
            .execute(),
        );
        continue;
      }
      if ((fails.get(d.partnerId) ?? 0) >= FAILS_PER_ROUND) {
        // Leave it for the next round without counting a try.
        await withCompany(db, companyId, (s) =>
          s
            .updateTable("partner_deliveries")
            .set({ attempts: d.attempts - 1, next_try_at: now + 60_000 })
            .where("id", "=", d.id)
            .execute(),
        );
        continue;
      }
      const signatures = [target.secrets.current, ...(target.secrets.previous ? [target.secrets.previous] : [])]
        .map((k) => signatureOf(k, now, d.body))
        .join(", ");
      let status = 0;
      let reason: string | null = null;
      try {
        const answer = await post({
          url: target.url,
          body: d.body,
          headers: {
            "content-type": "application/json",
            "user-agent": "Foodcost-Partner-Hook/1",
            "x-foodcost-event": d.event,
            "x-foodcost-event-id": d.eventId,
            "x-foodcost-timestamp": String(now),
            "x-foodcost-signature": signatures,
          },
        });
        status = answer.status;
        if (status < 200 || status > 299) reason = reasonOf(status, answer.text);
      } catch (e) {
        reason = errorOf(e);
      }
      const ok = reason === null;
      if (!ok) fails.set(d.partnerId, (fails.get(d.partnerId) ?? 0) + 1);
      const giveUp = !ok && (d.attempts >= TRIES_MAX || now - d.createdAt > GIVE_UP_MS);
      await withCompany(db, companyId, (s) =>
        s
          .updateTable("partner_deliveries")
          .set(
            ok
              ? { status: "sent", sent_at: now, last_status: status, last_error: null }
              : giveUp
                ? { status: "failed", last_status: status || null, last_error: reason }
                : {
                    last_status: status || null,
                    last_error: reason,
                    next_try_at: now + (RETRY_AFTER_MIN[d.attempts - 1] ?? 480) * 60_000,
                  },
          )
          .where("id", "=", d.id)
          .execute(),
      );
      if (ok) sent++;
      else failed++;
    }
  }
  return { sent, failed };
}

export interface Delivery {
  id: string;
  event: string;
  status: "queued" | "sent" | "failed";
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  createdAt: number;
  sentAt: number | null;
}
/** The last messages to one partner, newest first: the log the owner reads. The body is not given back. */
export async function listDeliveries(scope: CompanyScope, partnerId: string, limit = 50): Promise<Delivery[]> {
  const rows = await scope
    .selectFrom("partner_deliveries")
    .select(["id", "event", "status", "attempts", "last_status", "last_error", "created_at", "sent_at"])
    .where("partner_id", "=", partnerId)
    .orderBy("created_at", "desc")
    .orderBy("id")
    .limit(Math.min(Math.max(limit, 1), 200))
    .execute();
  return rows.map((r) => ({
    id: r.id,
    event: r.event,
    status: r.status,
    attempts: r.attempts,
    lastStatus: r.last_status,
    lastError: r.last_error,
    createdAt: Number(r.created_at),
    sentAt: r.sent_at === null ? null : Number(r.sent_at),
  }));
}
/** A message on a day's list again, by hand: a failed one goes back to the queue. */
export async function retryDelivery(scope: CompanyScope, partnerId: string, id: string, now = Date.now()): Promise<boolean> {
  const done = await scope
    .updateTable("partner_deliveries")
    .set({ status: "queued", attempts: 0, next_try_at: now, last_error: null, created_at: now })
    .where("id", "=", id)
    .where("partner_id", "=", partnerId)
    .where("status", "=", "failed")
    .executeTakeFirst();
  return Number(done?.numUpdatedRows ?? 0) > 0;
}
/** What the log keeps: messages older than `KEPT_DAYS` go, whatever happened to them. */
export async function prunePartnerDeliveries(scope: CompanyScope, now = Date.now()): Promise<number> {
  const done = await scope
    .deleteFrom("partner_deliveries")
    .where("created_at", "<", now - KEPT_DAYS * 86_400_000)
    .executeTakeFirst();
  return Number(done?.numDeletedRows ?? 0);
}
