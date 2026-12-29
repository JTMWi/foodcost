import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import {
  addPartner,
  PARTNER_EVENTS,
  sampleBody,
  SAMPLE_SECRET,
  sendDue,
  signatureOf,
  type PartnerEvent,
  type PartnerRequest,
} from "@foodcost/partners";
import { createApp } from "../src/app.ts";
import { tellPartnersOfTillEvent, tellPartnersOrderReady } from "../src/partner-feed.ts";

/* The partner sandbox and the published examples (ADR 0049, phase 2): what a developer is shown is what the server really sends. */
const BASE = "http://localhost:3000";
const sealer = sealerFromKey(Buffer.alloc(32, 9).toString("base64"));
let db: Db;
let app: ReturnType<typeof createApp>;
let companyId = "";
let siteId = "x";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const shape = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.length
      ? [shape(v[0])]
      : []
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, shape((v as Json)[k])]),
        )
      : typeof v;

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "s".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE, sealer });
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: "correct horse battery staple", name: "Olga" },
    returnHeaders: true,
  });
  const cookie = o.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  await auth.api.createOrganization({
    headers: new Headers({ cookie }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  companyId = (await db.kysely.selectFrom("companies").select("id").executeTakeFirstOrThrow()).id;
  siteId = (await db.kysely.selectFrom("sites").select("id").where("company_id", "=", companyId).executeTakeFirst())?.id ?? "x";
}, 30_000);
afterAll(async () => {
  await db.close();
});

const ask = (path: string, init?: RequestInit) => app.request(`${BASE}/api/partner-sandbox${path}`, init);
const echo = (body: string, headers: Record<string, string>) =>
  ask("/echo", { method: "POST", headers: { "content-length": String(Buffer.byteLength(body)), ...headers }, body });

describe("the partner sandbox", () => {
  it("gives one sample for every event that checks out against the published secret", async () => {
    const got = (await (await ask("/samples")).json()) as Json;
    expect(got.secret).toBe(SAMPLE_SECRET);
    expect(got.events).toEqual([...PARTNER_EVENTS]);
    for (const m of got.messages as Json[]) {
      const said = (await (
        await echo(m.body, {
          "x-foodcost-timestamp": m.headers["x-foodcost-timestamp"],
          "x-foodcost-signature": m.headers["x-foodcost-signature"],
          "x-foodcost-event": m.event,
        })
      ).json()) as Json;
      expect(said).toMatchObject({ signature: "ok", bodyIsJson: true, type: m.event, knownEvent: true });
    }
  });

  it("says what is wrong with a message", async () => {
    const body = sampleBody("sale.closed");
    const now = Date.now();
    const sign = (secret: string, at: number) => signatureOf(secret, at, body);
    const run = async (headers: Record<string, string>, text = body) => ((await (await echo(text, headers)).json()) as Json).signature;
    expect(await run({})).toBe("missing");
    expect(await run({ "x-foodcost-signature": sign(SAMPLE_SECRET, now), "x-foodcost-timestamp": "yesterday" })).toBe("bad timestamp");
    expect(
      await run({ "x-foodcost-signature": sign(SAMPLE_SECRET, now - 10 * 60_000), "x-foodcost-timestamp": String(now - 10 * 60_000) }),
    ).toBe("too old");
    expect(await run({ "x-foodcost-signature": sign("whsec_other", now), "x-foodcost-timestamp": String(now) })).toBe("does not fit");
    expect(
      await run({
        "x-foodcost-signature": sign("whsec_other", now),
        "x-foodcost-timestamp": String(now),
        "x-sandbox-secret": "whsec_other",
      }),
    ).toBe("ok");
    expect(await run({ "x-foodcost-signature": sign(SAMPLE_SECRET, now), "x-foodcost-timestamp": String(now) }, body + " ")).toBe(
      "does not fit",
    );
  });

  it("asks for a size, refuses a large body and slows one address", async () => {
    expect((await ask("/echo", { method: "POST", body: "{}" })).status).toBeGreaterThanOrEqual(400);
    expect((await echo("x".repeat(70_000), {})).status).toBe(413);
    let slow = 0;
    for (let i = 0; i < 40; i++) if ((await ask("/samples")).status === 429) slow++;
    expect(slow).toBeGreaterThan(0);
  });

  it("shows the fields the server really sends", async () => {
    const NOW = Date.now();
    await withCompany(db, companyId, (s) =>
      addPartner(s, sealer, { name: "Echo", url: "https://partner.example/hook", events: [...PARTNER_EVENTS] }, NOW),
    );
    const sale = {
      type: "sale.closed",
      at: NOW,
      saleId: "s1",
      kind: "sale",
      refundOf: null,
      ticketNumber: "1",
      businessDate: "2026-12-29",
      channel: "dine_in",
      totalCents: 100,
      lines: [{ productId: "p", code: "P", name: "Soup", quantity: 1, totalCents: 100, vatCode: "B" }],
      payments: [{ method: "cash", amountCents: 100 }],
    };
    const order = { type: "order.sent", at: NOW, orderId: "o1", readyAt: null, lines: [{ lineId: "l1", productId: "p", quantity: 1 }] };
    const count = {
      type: "cash.counted",
      at: NOW,
      countId: "c1",
      businessDate: "2026-12-29",
      expectedCents: 1,
      countedCents: 1,
      differenceCents: 0,
    };
    const live = { type: "ticket.live", at: NOW, eventId: "e1", ticketId: "t1", what: "line_added", productId: "p", quantity: 1 };
    await withCompany(db, companyId, async (s) => {
      for (const e of [sale, order, count, live]) await tellPartnersOfTillEvent(s, siteId, e, NOW);
      await tellPartnersOrderReady(
        s,
        siteId,
        {
          id: "o1",
          lines: [
            { id: "l1", doneAt: NOW, outAt: null },
            { id: "l2", doneAt: null, outAt: null },
          ],
        },
        "l1",
        NOW,
      );
    });
    const real: Partial<Record<PartnerEvent, Json>> = {};
    await sendDue(
      db,
      sealer,
      async (r: PartnerRequest) => (
        (real[r.headers["x-foodcost-event"] as PartnerEvent] = JSON.parse(r.body)),
        { status: 200, text: "ok" }
      ),
      NOW,
    );
    for (const e of PARTNER_EVENTS) {
      expect(real[e], e).toBeDefined();
      expect(shape(JSON.parse(sampleBody(e))), e).toEqual(shape(real[e]));
    }
  });
});

describe("the published examples", () => {
  const dir = new URL("../../../docs/partners/", import.meta.url);
  it("name every event", () => {
    const text = readFileSync(new URL("README.md", dir), "utf8");
    for (const e of PARTNER_EVENTS) expect(text).toContain(`\`${e}\``);
    expect(text).toContain(SAMPLE_SECRET);
  });

  it("check a signature the same way as the server (Node)", async () => {
    const { verify } = (await import(new URL("verify.mjs", dir).href)) as {
      verify: (s: string[], h: string, t: string, b: string, n?: number) => boolean;
    };
    const now = Date.now();
    const body = sampleBody("order.ready");
    const sig = signatureOf(SAMPLE_SECRET, now, body);
    expect(verify([SAMPLE_SECRET], sig, String(now), body, now)).toBe(true);
    expect(verify(["whsec_other", SAMPLE_SECRET], `v1=00, ${sig}`, String(now), body, now)).toBe(true);
    expect(verify([SAMPLE_SECRET], sig, String(now), body + " ", now)).toBe(false);
    expect(verify([SAMPLE_SECRET], sig, String(now), body, now + 6 * 60_000)).toBe(false);
  });

  it("check a signature the same way as the server (Python, where it is installed)", () => {
    const now = Date.now();
    const body = sampleBody("cash.counted");
    const sig = signatureOf(SAMPLE_SECRET, now, body);
    const script = `
import sys
sys.path.insert(0, ${JSON.stringify(new URL("./", dir).pathname)})
from verify import verify
body = sys.stdin.buffer.read()
now = ${now}
print(verify([${JSON.stringify(SAMPLE_SECRET)}], ${JSON.stringify(sig)}, ${JSON.stringify(String(now))}, body, now), verify([${JSON.stringify(SAMPLE_SECRET)}], ${JSON.stringify(sig)}, ${JSON.stringify(String(now))}, body + b" ", now), verify([${JSON.stringify(SAMPLE_SECRET)}], ${JSON.stringify(sig)}, ${JSON.stringify(String(now))}, body, now + 400000))`;
    let out: string;
    try {
      out = execFileSync("python3", ["-I", "-c", script], { input: body, encoding: "utf8" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return; // no Python here: CI has it, a bare machine may not
      throw e;
    }
    expect(out.trim()).toBe("True False False");
  });
});
