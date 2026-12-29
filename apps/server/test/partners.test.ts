import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { listDeliveries, listPartners, sendDue, verifySignature, type PartnerRequest } from "@foodcost/partners";
import { createApp } from "../src/app.ts";
import { tellPartnersOfTillEvent } from "../src/partner-feed.ts";

/* Partners (ADR 0049, phase 1): the owner adds one, the till's events reach it signed, and nothing personal goes with them. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const sealer = sealerFromKey(Buffer.alloc(32, 9).toString("base64"));
let db: Db;
let app: ReturnType<typeof createApp>;
let owner = "";
let companyId = "";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown) =>
  app.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "s".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE, sealer });
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  companyId = (await db.kysely.selectFrom("companies").select("id").executeTakeFirstOrThrow()).id;
}, 30_000);
afterAll(async () => {
  await db.close();
});

describe("partners", () => {
  it("are added with the password, show their secret once and are told what the till sends, without anything personal", async () => {
    const body = { name: "Loyalty app", url: "https://partner.example/hook", events: ["sale.closed", "order.sent", "ticket.live"] };
    expect((await call("/kitchen/partners", owner, "POST", body)).status).toBe(403);
    expect((await call("/kitchen/confirm-password", owner, "POST", { password: PASSWORD })).status).toBe(200);
    expect((await call("/kitchen/partners", owner, "POST", { ...body, url: "http://partner.example/hook" })).status).toBe(400);
    const made = (await (await call("/kitchen/partners", owner, "POST", body)).json()) as Json;
    expect(made.secret).toMatch(/^whsec_/);
    const listed = await (await call("/kitchen/partners", owner)).text();
    expect(listed).toContain("Loyalty app");
    expect(listed).not.toContain(made.secret);

    const site = (await db.kysely.selectFrom("sites").select("id").where("company_id", "=", companyId).executeTakeFirst())?.id ?? null;
    const NOW = Date.now();
    const sale = {
      type: "sale.closed",
      eventId: crypto.randomUUID(),
      at: NOW,
      training: false,
      saleId: "5e1e0000-0000-4000-8000-000000000001",
      kind: "sale",
      refundOf: null,
      ticketNumber: "0001",
      businessDate: "2026-12-29",
      channel: "dine_in",
      terminalId: "T1",
      staffId: "staff-secret-id",
      lines: [{ lineId: "l1", productId: "p1", code: "P1", name: "Soup", quantity: 1, totalCents: 650, vatCode: "B", orderLineId: null }],
      totalCents: 650,
      payments: [{ method: "voucher", amountCents: 650, giftCard: "GIFT-CODE-123" }],
    };
    expect(await withCompany(db, companyId, (s) => tellPartnersOfTillEvent(s, site ?? "x", sale, NOW))).toBe(1);
    expect(await withCompany(db, companyId, (s) => tellPartnersOfTillEvent(s, site ?? "x", { ...sale, training: true }, NOW))).toBe(0);
    expect(
      await withCompany(db, companyId, (s) => tellPartnersOfTillEvent(s, site ?? "x", { type: "clock.in", staffId: "x", at: NOW }, NOW)),
    ).toBe(0);

    // A live word (0.14.0): told once, never in training, and the body names only a product and a count.
    const live = {
      type: "ticket.live",
      eventId: crypto.randomUUID(),
      at: NOW,
      training: false,
      ticketId: "t1",
      what: "line_added",
      productId: "p1",
      quantity: 2,
    };
    expect(await withCompany(db, companyId, (s) => tellPartnersOfTillEvent(s, site ?? "x", live, NOW))).toBe(1);
    expect(await withCompany(db, companyId, (s) => tellPartnersOfTillEvent(s, site ?? "x", live, NOW))).toBe(0);
    expect(await withCompany(db, companyId, (s) => tellPartnersOfTillEvent(s, site ?? "x", { ...live, training: true }, NOW))).toBe(0);

    const all: PartnerRequest[] = [];
    expect(await sendDue(db, sealer, async (r) => (all.push(r), { status: 200, text: "ok" }), NOW)).toEqual({ sent: 2, failed: 0 });
    const sent = all.find((r) => r.body.includes("Soup")) ?? null;
    const liveBody = all.find((r) => r.headers["x-foodcost-event"] === "ticket.live")!.body;
    expect(JSON.parse(liveBody).data).toEqual({ ticketId: "t1", what: "line_added", productId: "p1", quantity: 2 });
    expect(verifySignature([made.secret], sent!.headers["x-foodcost-signature"]!, NOW, sent!.body, NOW)).toBe(true);
    expect(sent!.body).toContain("Soup");
    for (const secret of ["staff-secret-id", "GIFT-CODE-123", "T1"]) expect(sent!.body).not.toContain(secret);

    const log = await withCompany(db, companyId, async (s) => listDeliveries(s, (await listPartners(s))[0]!.id));
    expect(log.map((d) => d.status)).toEqual(["sent", "sent"]);
    expect((await call(`/kitchen/partners/${made.partner.id}`, owner, "PUT", { enabled: false })).status).toBe(200);
    expect((await call(`/kitchen/partners/${made.partner.id}/secret`, owner, "POST")).status).toBe(200);
    expect((await call(`/kitchen/partners/${made.partner.id}`, owner, "DELETE")).status).toBe(200);
    expect(((await (await call("/kitchen/partners", owner)).json()) as Json).partners).toEqual([]);
  });
});
