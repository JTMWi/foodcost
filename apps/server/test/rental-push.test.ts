import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany } from "@foodcost/db";
import { createPusher, makePushKeys } from "@foodcost/push";
import { queueTimedPushes } from "../src/push-service.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* RentOut's morning push (ADR 0044, phase 5): counts of returns due and late, to whoever writes rentals, once a day. */
let r: Install;
let site = "";
const keys = makePushKeys();
const pusher = createPusher({ ...keys, subject: "https://rent.example.com" }, async () => ({ status: 201, text: "" }));
const json = async <T>(res: Response) => (await res.json()) as T;
const DAY = 86_400_000;
const from = Date.UTC(2031, 8, 1, 8);
function phone(name: string) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
    app: "rentout",
    label: "Chrome on Android",
  };
}
const rows = () =>
  withCompany(r.db, r.companyId, (s) =>
    s.selectFrom("push_outbox").select(["user_id", "kind", "title", "body", "url"]).where("kind", "=", "rentdue").execute(),
  );

beforeAll(async () => {
  r = await install("rental", undefined, sealerFromKey(Buffer.alloc(32, 5).toString("base64")), undefined, pusher);
  const sites = await json<{ id: string; timeZone?: string }[]>(await r.call("/sites", r.owner));
  site = sites[0]!.id;
}, 60_000);
afterAll(async () => {
  await r.db.close();
  cleanUp();
});

describe("the morning push for returns", () => {
  it("is offered to whoever writes rentals, and says how many are due or late, once a day, with no names", async () => {
    expect((await r.call("/push/settings", r.owner, "PUT", { enabled: true })).status).toBe(200);
    expect((await r.call("/push/devices", r.owner, "POST", phone("rent-owner"))).status).toBe(201);
    const choices = await json<{ offered: { push: string[]; mail: string[] } }>(await r.call("/push/choices", r.owner));
    expect(choices.offered.push).toContain("rentdue");
    expect(choices.offered.mail).not.toContain("rentdue");

    const asset = (
      await json<{ id: string }>(
        await r.call("/rental/assets", r.owner, "POST", {
          siteId: site,
          name: "Secret Saw",
          kind: "single",
          quantity: 1,
          rates: [{ per: "day", priceCents: 2500 }],
        }),
      )
    ).id;
    const customer = (await json<{ id: string }>(await r.call("/rental/customers", r.owner, "POST", { name: "Mr Hidden" }))).id;
    const booking = (
      await json<{ id: string }>(
        await r.call("/rental/bookings", r.owner, "POST", {
          customerId: customer,
          siteId: site,
          from,
          to: from + DAY,
          lines: [{ assetId: asset, qty: 1 }],
        }),
      )
    ).id;
    await r.call(`/rental/bookings/${booking}/status`, r.owner, "POST", { status: "confirmed" });
    const h = await json<{ out: { lineId: string; checks: { id: string }[] }[] }>(
      await r.call(`/rental/bookings/${booking}/handover`, r.owner),
    );
    const lines = [{ lineId: h.out[0]!.lineId, ok: h.out[0]!.checks.map((c) => c.id) }];
    expect((await r.call(`/rental/bookings/${booking}/hand-out`, r.owner, "POST", { signedName: "Bo", lines })).status).toBe(200);

    // The booking ends on 2 September 2031 at 08:00 UTC (10:00 in Brussels); the morning is 08:00 on the place's clock.
    const morning = Date.UTC(2031, 8, 2, 6, 0);
    expect(await queueTimedPushes(r.db, "rental", morning - 60_000)).toBe(0);
    expect(await queueTimedPushes(r.db, "rental", morning + 31 * 60_000)).toBe(0);
    expect(await queueTimedPushes(r.db, "rental", morning + 60_000)).toBe(1);
    expect(await queueTimedPushes(r.db, "rental", morning + 2 * 60_000)).toBe(0);
    let got = await rows();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ title: "Returns due", body: "1 return is due today.", url: "/rent/" });
    expect(JSON.stringify(got)).not.toMatch(/Secret|Saw|Hidden|2500/);

    // The next morning it is late, and that is a new day with a message of its own.
    expect(await queueTimedPushes(r.db, "rental", morning + DAY + 60_000)).toBe(1);
    got = await rows();
    expect(got.map((x) => x.body).sort()).toEqual(["1 item is late coming back.", "1 return is due today."]);
  });

  it("is not sent to someone with no right to write rentals, nor when the person switched it off", async () => {
    const cook = await json<{ offered: { push: string[] } }>(await r.call("/push/choices", r.cook));
    expect(cook.offered.push).not.toContain("rentdue");
    expect((await r.call("/push/choices", r.owner, "PUT", { push: { rentdue: false } })).status).toBe(200);
    expect(await queueTimedPushes(r.db, "rental", Date.UTC(2031, 8, 4, 6, 1))).toBe(0);
  });
});
