import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addPartner,
  cleanUrl,
  listDeliveries,
  listPartners,
  queuePartnerEvent,
  removePartner,
  retryDelivery,
  rotateSecret,
  sendDue,
  signatureOf,
  updatePartner,
  verifySignature,
  type PartnerRequest,
} from "../src/index.ts";
import { world } from "./setup.ts";

const NOW = Date.UTC(2026, 11, 29, 10);
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const hook = { name: "Loyalty app", url: "https://partner.example/hook", events: ["sale.closed", "order.ready"] };
const sale = (key: string, siteId = "a-site") => ({ key, event: "sale.closed" as const, siteId, at: NOW, data: { totalCents: 1250 } });

describe("signing", () => {
  it("accepts a fresh message and refuses a changed, old or foreign one", () => {
    const sig = signatureOf("s3cret", NOW, '{"a":1}');
    expect(verifySignature(["s3cret"], sig, NOW, '{"a":1}', NOW + 1000)).toBe(true);
    expect(verifySignature(["s3cret"], sig, NOW, '{"a":2}', NOW + 1000)).toBe(false);
    expect(verifySignature(["other"], sig, NOW, '{"a":1}', NOW + 1000)).toBe(false);
    expect(verifySignature(["s3cret"], sig, NOW, '{"a":1}', NOW + 6 * 60_000)).toBe(false);
    expect(verifySignature(["old", "s3cret"], `v1=zz, ${sig}`, NOW, '{"a":1}', NOW)).toBe(true);
  });
});

describe("the address", () => {
  it("is https only and never a private place", () => {
    expect(cleanUrl(" https://partner.example/a?b=1 ")).toBe("https://partner.example/a?b=1");
    for (const bad of [
      "http://partner.example",
      "https://user:pw@partner.example",
      "https://localhost/x",
      "https://10.0.0.5/x",
      "https://192.168.1.2",
      "https://[::1]/",
      "nonsense",
      "https://x.example/#a",
    ])
      expect(() => cleanUrl(bad), bad).toThrow(InputError);
  });
});

describe.each(TARGETS)("partners on $name", (target) => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await world(target));
  });
  afterAll(async () => close());

  it("adds, lists, changes and removes a partner, and shows the secret once", async () => {
    const made = await withCompany(db, "a", (s) => addPartner(s, sealer, hook, NOW));
    expect(made.secret).toMatch(/^whsec_/);
    const listed = await withCompany(db, "a", (s) => listPartners(s));
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(made.secret);
    expect(await withCompany(db, "b", (s) => listPartners(s))).toEqual([]);
    const changed = await withCompany(db, "a", (s) => updatePartner(s, made.partner.id, { enabled: false }, NOW));
    expect(changed?.enabled).toBe(false);
    await expect(withCompany(db, "a", (s) => updatePartner(s, made.partner.id, { events: ["sale.deleted"] }))).rejects.toThrow(InputError);
    await expect(withCompany(db, "a", (s) => addPartner(s, sealer, { ...hook, siteIds: ["b-site"] }))).rejects.toThrow(InputError);
    expect(await withCompany(db, "b", (s) => removePartner(s, made.partner.id))).toBe(false);
    expect(await withCompany(db, "a", (s) => removePartner(s, made.partner.id))).toBe(true);
  });

  it("queues only for a partner that is on, wants the event and hears about the site, once per thing", async () => {
    const one = await withCompany(db, "a", (s) => addPartner(s, sealer, { ...hook, name: "One", siteIds: ["a-site"] }, NOW));
    const off = await withCompany(db, "a", (s) => addPartner(s, sealer, { ...hook, name: "Off" }, NOW));
    await withCompany(db, "a", (s) => updatePartner(s, off.partner.id, { enabled: false }, NOW));
    await withCompany(db, "a", (s) => addPartner(s, sealer, { ...hook, name: "Other event", events: ["cash.counted"] }, NOW));
    expect(await withCompany(db, "a", (s) => queuePartnerEvent(s, sale("sale.closed:1"), NOW))).toBe(1);
    expect(await withCompany(db, "a", (s) => queuePartnerEvent(s, sale("sale.closed:1"), NOW))).toBe(0);
    expect(await withCompany(db, "a", (s) => queuePartnerEvent(s, sale("sale.closed:2", "elsewhere"), NOW))).toBe(0);
    expect(await withCompany(db, "b", (s) => queuePartnerEvent(s, sale("sale.closed:1"), NOW))).toBe(0);
    expect((await withCompany(db, "a", (s) => listDeliveries(s, one.partner.id))).map((d) => d.status)).toEqual(["queued"]);
    for (const p of await withCompany(db, "a", (s) => listPartners(s))) await withCompany(db, "a", (s) => removePartner(s, p.id));
  });

  it("sends a signed message, tries again after a failure and gives up after the last try", async () => {
    const made = await withCompany(db, "a", (s) => addPartner(s, sealer, hook, NOW));
    await withCompany(db, "a", (s) => queuePartnerEvent(s, sale("sale.closed:9"), NOW));
    const seen: PartnerRequest[] = [];
    let answer = 500;
    const post = async (r: PartnerRequest) => {
      seen.push(r);
      return { status: answer, text: "no" };
    };
    expect(await sendDue(db, sealer, post, NOW)).toEqual({ sent: 0, failed: 1 });
    // Not due again at once.
    expect(await sendDue(db, sealer, post, NOW + 1000)).toEqual({ sent: 0, failed: 0 });
    answer = 200;
    expect(await sendDue(db, sealer, post, NOW + 2 * 60_000)).toEqual({ sent: 1, failed: 0 });
    const req = seen.at(-1)!;
    const body = JSON.parse(req.body);
    expect(body).toMatchObject({ id: "sale.closed:9", type: "sale.closed", siteId: "a-site", data: { totalCents: 1250 } });
    expect(req.headers["x-foodcost-event"]).toBe("sale.closed");
    expect(
      verifySignature(
        [made.secret],
        req.headers["x-foodcost-signature"]!,
        Number(req.headers["x-foodcost-timestamp"]),
        req.body,
        NOW + 2 * 60_000,
      ),
    ).toBe(true);
    const [log] = await withCompany(db, "a", (s) => listDeliveries(s, made.partner.id));
    expect(log).toMatchObject({ status: "sent", attempts: 2, lastStatus: 200 });

    answer = 500;
    await withCompany(db, "a", (s) => queuePartnerEvent(s, sale("sale.closed:10"), NOW));
    let t = NOW + 3 * 60_000;
    for (let i = 0; i < 12; i++, t += 24 * 3_600_000) await sendDue(db, sealer, post, t);
    const failed = (await withCompany(db, "a", (s) => listDeliveries(s, made.partner.id))).find((d) => d.status === "failed");
    expect(failed?.lastError).toContain("500");
    expect(await withCompany(db, "a", (s) => retryDelivery(s, made.partner.id, failed!.id, t))).toBe(true);
    await withCompany(db, "a", (s) => removePartner(s, made.partner.id));
  });

  it("signs with the old secret too for a day after a new one is made", async () => {
    const made = await withCompany(db, "a", (s) => addPartner(s, sealer, hook, NOW));
    const fresh = await withCompany(db, "a", (s) => rotateSecret(s, sealer, made.partner.id, NOW));
    await withCompany(db, "a", (s) => queuePartnerEvent(s, sale("sale.closed:20"), NOW));
    let sent: PartnerRequest | null = null;
    await sendDue(db, sealer, async (r) => ((sent = r), { status: 204, text: "" }), NOW);
    const header = sent!.headers["x-foodcost-signature"]!;
    expect(verifySignature([made.secret], header, NOW, sent!.body, NOW)).toBe(true);
    expect(verifySignature([fresh!], header, NOW, sent!.body, NOW)).toBe(true);
    await withCompany(db, "a", (s) => queuePartnerEvent(s, sale("sale.closed:21"), NOW + 2 * 24 * 3_600_000));
    await sendDue(db, sealer, async (r) => ((sent = r), { status: 204, text: "" }), NOW + 2 * 24 * 3_600_000);
    expect(
      verifySignature(
        [made.secret],
        sent!.headers["x-foodcost-signature"]!,
        NOW + 2 * 24 * 3_600_000,
        sent!.body,
        NOW + 2 * 24 * 3_600_000,
      ),
    ).toBe(false);
  });
});
