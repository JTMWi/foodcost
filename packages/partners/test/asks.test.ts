import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addPartner,
  askPartner,
  BREAKER_FAILS,
  listDeliveries,
  readAnswer,
  resetBreakers,
  signatureOf,
  updatePartner,
  type AskInput,
  type PartnerPost,
  type PartnerRequest,
} from "../src/index.ts";
import { world } from "./setup.ts";

const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const lines = [
  { code: "P1", name: "Soup", quantity: 2, unitPriceCents: 650 },
  { code: "P2", name: "Bread", quantity: 1, unitPriceCents: 300 },
];
const ask = (hookId: string, more: Partial<AskInput> = {}): AskInput => ({
  companyId: "a",
  siteId: "a-site",
  hookId,
  query: "CARD-0042",
  lines,
  totalCents: 1600,
  training: false,
  ...more,
});

describe("what a partner's answer is cut down to", () => {
  const codes = new Set(["P1", "P2"]);
  it("keeps a whole percentage for a product on the bill, once each, and nothing else", () => {
    const got = readAnswer(
      "discount",
      {
        text: "  Welcome   back, Noor ",
        discounts: [
          { code: "P1", percent: 10 },
          { code: "P1", percent: 20 },
          { code: "P9", percent: 10 },
          { code: "P2", percent: 0 },
          { code: "P2", percent: 101 },
          { code: "P2", percent: 12.5 },
          { code: "P2", percent: "10" },
        ],
        price: 1,
        accepted: true,
      },
      codes,
    );
    expect(got).toEqual({ text: "Welcome back, Noor", discounts: [{ code: "P1", percent: 10 }], accepted: null, reference: null });
  });
  it("takes a payment only on a plain true", () => {
    expect(readAnswer("payment", { accepted: true, reference: "ROOM-12" }, codes)).toMatchObject({ accepted: true, reference: "ROOM-12" });
    for (const accepted of ["true", 1, "yes", null, undefined]) expect(readAnswer("payment", { accepted }, codes)?.accepted).toBe(false);
  });
  it("refuses what is not an object", () => {
    for (const v of [null, "ok", 3, [1]]) expect(readAnswer("lookup", v, codes)).toBeNull();
  });
});

describe.each(TARGETS)("ask hooks on $name", (target) => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await world(target));
  });
  afterAll(async () => close());
  beforeEach(() => resetBreakers());

  let secret = "";
  let partnerId = "";
  let hooks: { id: string; kind: string }[] = [];
  const NOW = () => Date.now();
  /** A partner that answers with `reply`, signed with its secret unless told otherwise. */
  const partner =
    (
      reply: unknown,
      over: { secret?: string; stamp?: number; unsigned?: boolean; status?: number; seen?: PartnerRequest[] } = {},
    ): PartnerPost =>
    async (req) => {
      over.seen?.push(req);
      const text = typeof reply === "string" ? reply : JSON.stringify(reply);
      const stamp = over.stamp ?? Date.now();
      return {
        status: over.status ?? 200,
        text,
        headers: over.unsigned
          ? ({} as Record<string, string>)
          : { "x-foodcost-timestamp": String(stamp), "x-foodcost-signature": signatureOf(over.secret ?? secret, stamp, text) },
      };
    };
  const hookOf = (kind: string) => hooks.find((h) => h.kind === kind)!.id;

  it("are added with a partner, get ids, and keep their ids when the partner is changed", async () => {
    const made = await withCompany(db, "a", (s) =>
      addPartner(s, sealer, {
        name: "Hotel",
        url: "https://partner.example/hook",
        events: ["sale.closed"],
        hooks: [
          { kind: "lookup", label: "Guest card" },
          { kind: "discount", label: "Loyalty", mustAnswer: false },
          { kind: "payment", label: "Hotel room", mustAnswer: true },
        ],
      }),
    );
    secret = made.secret;
    partnerId = made.partner.id;
    hooks = made.partner.hooks;
    expect(hooks.map((h) => h.kind)).toEqual(["lookup", "discount", "payment"]);
    expect(new Set(hooks.map((h) => h.id)).size).toBe(3);
    const again = await withCompany(db, "a", (s) => updatePartner(s, partnerId, { hooks: [hooks[0], { ...hooks[2], label: "Room" }] }));
    expect(again?.hooks.map((h) => [h.id, h.label])).toEqual([
      [hooks[0]!.id, "Guest card"],
      [hooks[2]!.id, "Room"],
    ]);
    // A hook taken out and put back is a new one: only an id that is still there is kept.
    const back = await withCompany(db, "a", (s) =>
      updatePartner(s, partnerId, { hooks: [...again!.hooks, { kind: "discount", label: "Loyalty" }] }),
    );
    expect(back?.hooks.map((h) => h.kind)).toEqual(["lookup", "payment", "discount"]);
    hooks = back!.hooks;
    await expect(withCompany(db, "a", (s) => updatePartner(s, partnerId, { hooks: [{ kind: "refund", label: "x" }] }))).rejects.toThrow(
      InputError,
    );
    await expect(withCompany(db, "a", (s) => updatePartner(s, partnerId, { hooks: [{ kind: "lookup", label: "" }] }))).rejects.toThrow(
      InputError,
    );
    await expect(
      withCompany(db, "a", (s) =>
        updatePartner(s, partnerId, { hooks: Array.from({ length: 6 }, () => ({ kind: "lookup", label: "x" })) }),
      ),
    ).rejects.toThrow(InputError);
  });

  it("asks the partner signed, and takes a signed answer", async () => {
    const seen: PartnerRequest[] = [];
    const got = await askPartner(
      db,
      sealer,
      partner({ text: "Welcome back, Noor", discounts: [{ code: "P1", percent: 10 }] }, { seen }),
      ask(hookOf("discount")),
      NOW(),
    );
    expect(got).toMatchObject({
      known: true,
      kind: "discount",
      status: "answered",
      text: "Welcome back, Noor",
      discounts: [{ code: "P1", percent: 10 }],
    });
    const req = seen[0]!;
    expect(req.timeoutMs).toBe(3000);
    expect(req.headers["x-foodcost-event"]).toBe("ask.discount");
    expect(req.headers["x-foodcost-signature"]).toBe(signatureOf(secret, Number(req.headers["x-foodcost-timestamp"]), req.body));
    expect(JSON.parse(req.body).data).toMatchObject({ hookId: hookOf("discount"), query: "CARD-0042", totalCents: 1600 });
  });

  it("keeps a log of every ask without the card or room number", async () => {
    const log = await withCompany(db, "a", (s) => listDeliveries(s, partnerId));
    expect(log.map((d) => [d.event, d.status])).toContainEqual(["ask.discount", "sent"]);
    const rows = await db.kysely.selectFrom("partner_deliveries").select("body").where("event", "like", "ask.%").execute();
    for (const r of rows) expect(r.body).not.toContain("CARD-0042");
  });

  it("calls an answer that is unsigned, signed wrongly, old, not OK or not JSON 'unavailable', and says why in the log", async () => {
    const id = hookOf("lookup");
    const bad: [string, PartnerPost][] = [
      ["unsigned", partner({ text: "x" }, { unsigned: true })],
      ["other secret", partner({ text: "x" }, { secret: "whsec_other" })],
      ["old", partner({ text: "x" }, { stamp: Date.now() - 10 * 60_000 })],
      ["500", partner({ text: "x" }, { status: 500 })],
      ["not json", partner("<html>")],
      ["not an object", partner("[1]")],
    ];
    for (const [name, post] of bad) {
      resetBreakers();
      expect(await askPartner(db, sealer, post, ask(id), NOW()), name).toMatchObject({ known: true, status: "unavailable", text: null });
    }
    const failed = (await withCompany(db, "a", (s) => listDeliveries(s, partnerId))).filter((d) => d.status === "failed");
    expect(failed.length).toBeGreaterThanOrEqual(bad.length);
  });

  it("answers a payment only on a plain yes", async () => {
    const id = hookOf("payment");
    expect(await askPartner(db, sealer, partner({ accepted: true, reference: "ROOM-12" }), ask(id), NOW())).toMatchObject({
      status: "answered",
      mustAnswer: true,
      accepted: true,
      reference: "ROOM-12",
    });
    expect(await askPartner(db, sealer, partner({ accepted: "true" }), ask(id), NOW())).toMatchObject({
      status: "answered",
      accepted: false,
    });
  });

  it("gives up after three seconds", async () => {
    const slow: PartnerPost = () => new Promise(() => undefined);
    const t0 = Date.now();
    expect(await askPartner(db, sealer, slow, ask(hookOf("lookup")), NOW())).toMatchObject({ status: "unavailable" });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(2900);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("stops asking a partner for a minute after five failures, and starts again after", async () => {
    let calls = 0;
    const down: PartnerPost = async () => {
      calls++;
      return { status: 503, text: "down" };
    };
    const t = NOW();
    for (let i = 0; i < BREAKER_FAILS + 3; i++) await askPartner(db, sealer, down, ask(hookOf("lookup")), t);
    expect(calls).toBe(BREAKER_FAILS);
    expect(await askPartner(db, sealer, partner({ text: "back" }), ask(hookOf("lookup")), t + 30_000)).toMatchObject({
      status: "unavailable",
    });
    expect(await askPartner(db, sealer, partner({ text: "back" }), ask(hookOf("lookup")), t + 61_000)).toMatchObject({
      status: "answered",
      text: "back",
    });
  });

  it("asks nobody in Training, for a paused partner, another business, a site it does not hear about, or a hook that is gone", async () => {
    let calls = 0;
    const post: PartnerPost = async (r) => (calls++, partner({ text: "x" })(r));
    const id = hookOf("lookup");
    expect(await askPartner(db, sealer, post, ask(id, { training: true }), NOW())).toMatchObject({ known: true, status: "unavailable" });
    expect(await askPartner(db, sealer, post, ask("no-such-hook"), NOW())).toMatchObject({ known: false, status: "unavailable" });
    expect(await askPartner(db, sealer, post, ask(id, { companyId: "b", siteId: "b-site" }), NOW())).toMatchObject({ known: false });
    await withCompany(db, "a", (s) => updatePartner(s, partnerId, { siteIds: ["a-site"] }));
    expect(await askPartner(db, sealer, post, ask(id, { siteId: "other-site" }), NOW())).toMatchObject({ known: false });
    await withCompany(db, "a", (s) => updatePartner(s, partnerId, { enabled: false }));
    expect(await askPartner(db, sealer, post, ask(id), NOW())).toMatchObject({ known: false });
    expect(calls).toBe(0);
  });
});
