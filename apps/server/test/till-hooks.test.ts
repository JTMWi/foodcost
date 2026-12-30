import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { signatureOf, type PartnerPost, type PartnerRequest } from "@foodcost/partners";
import {
  CONTRACT_VERSION,
  fits,
  hookAnswerSchema,
  problems,
  sampleHookAsk,
  tillSettingsSchema,
  type HookAnswer,
  type TillSettings,
} from "@foodcost/till-contract";
import { BASE, install, PASSWORD, type Install } from "./shift-install.ts";

/* Ask hooks (ADR 0049, phase 3) from the till's side: the settings list them, the ask reaches the partner signed, and a partner that is
   late, down, unsigned or wrong is only "unavailable". */
let both: Install;
let token = "";
let secret = "";
let siteId = "";
const hooks: Record<string, string> = {};
const seen: PartnerRequest[] = [];
let reply: { body: unknown; sign?: boolean; status?: number } = { body: {} };
const post: PartnerPost = async (req) => {
  seen.push(req);
  const text = JSON.stringify(reply.body);
  const at = Date.now();
  return {
    status: reply.status ?? 200,
    text,
    headers:
      reply.sign === false
        ? ({} as Record<string, string>)
        : { "x-foodcost-timestamp": String(at), "x-foodcost-signature": signatureOf(secret, at, text) },
  };
};
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const json = async <T = Json>(r: Response) => (await r.json()) as T;
const hub = (path: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return both.app.request(`${BASE}/api/till/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(text === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) }),
      ...extra,
    },
    ...(text === undefined ? {} : { body: text }),
  });
};
const ask = async (hookId: string, more: Json = {}) =>
  json<HookAnswer>(await hub("/hooks/ask", "POST", { ...sampleHookAsk, hookId, ...more }));

beforeAll(async () => {
  both = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 7).toString("base64")), undefined, undefined, post);
  siteId = (await json<{ id: string }[]>(await both.call("/sites", both.owner)))[0]!.id;
  const pair = await json<{ code: string; secret: string }>(await both.app.request(`${BASE}/api/till/v1/pair`, { method: "POST" }));
  expect((await both.call("/tills", both.owner, "POST", { code: pair.code, siteId, name: "Counter" })).status).toBe(201);
  const got = await json<{ token: string }>(
    await both.app.request(`${BASE}/api/till/v1/pair/poll`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: pair.secret }),
    }),
  );
  token = got.token;
}, 60_000);
afterAll(async () => both.db.close());

describe("a partner that the till may ask", () => {
  it("is added with its questions only with the password, and the till is told them only when it reads 0.13.0", async () => {
    const body = {
      name: "Hotel",
      url: "https://partner.example/hook",
      events: ["sale.closed"],
      hooks: [
        { kind: "discount", label: "Loyalty card" },
        { kind: "payment", label: "Hotel room", mustAnswer: true },
      ],
    };
    expect((await both.call("/partners", both.owner, "POST", body)).status).toBe(403);
    expect((await both.call("/confirm-password", both.owner, "POST", { password: PASSWORD })).status).toBe(200);
    const made = await json(await both.call("/partners", both.owner, "POST", body));
    secret = made.secret;
    for (const h of made.partner.hooks) hooks[h.kind] = h.id;

    const site = await json<TillSettings>(await hub("/site", "GET", undefined, { "x-till-contract": CONTRACT_VERSION }));
    expect(problems(tillSettingsSchema, site)).toEqual([]);
    expect(site.hooks).toEqual([
      { id: hooks.discount, kind: "discount", label: "Loyalty card", mustAnswer: false },
      { id: hooks.payment, kind: "payment", label: "Hotel room", mustAnswer: true },
    ]);
    // A hub that reads an older contract is told nothing it would refuse.
    expect((await json<TillSettings>(await hub("/site", "GET", undefined, { "x-till-contract": "0.12.0" }))).hooks).toBeUndefined();
    expect((await json<TillSettings>(await hub("/site"))).hooks).toBeUndefined();
  });

  it("changing its questions asks for the password again", async () => {
    const id = (await json(await both.call("/partners", both.owner))).partners[0].id as string;
    await both.call("/confirm-password", both.owner, "POST", { password: "wrong password here" });
    expect((await both.call(`/partners/${id}`, both.owner, "PUT", { enabled: true })).status).toBe(200);
  });

  it("is asked signed, once, with the card, and what comes back is cut down", async () => {
    reply = {
      body: {
        text: "Welcome back, Noor",
        discounts: [
          { code: "P1", percent: 10 },
          { code: "ZZ", percent: 50 },
        ],
        price: 1,
      },
    };
    const a = await ask(hooks.discount!);
    expect(fits(hookAnswerSchema, a)).toBe(true);
    expect(a).toEqual({
      hookId: hooks.discount,
      status: "answered",
      text: "Welcome back, Noor",
      discounts: [{ code: "P1", percent: 10 }],
      accepted: null,
      reference: null,
    });
    const req = seen.at(-1)!;
    expect(req.headers["x-foodcost-event"]).toBe("ask.discount");
    expect(JSON.parse(req.body).data).toMatchObject({ query: "CARD-0042", totalCents: 1300 });
    expect(req.headers["x-foodcost-signature"]).toBe(signatureOf(secret, Number(req.headers["x-foodcost-timestamp"]), req.body));
  });

  it("answers 'unavailable' (never an error) for an unsigned answer, a refusal, a payment that is not a plain yes and a Training sale", async () => {
    reply = { body: { text: "x" }, sign: false };
    expect(await ask(hooks.discount!)).toMatchObject({ status: "unavailable", text: null, discounts: [] });
    reply = { body: { text: "x" }, status: 500 };
    expect(await ask(hooks.discount!)).toMatchObject({ status: "unavailable" });
    reply = { body: { accepted: "yes" } };
    expect(await ask(hooks.payment!)).toMatchObject({ status: "answered", accepted: false });
    reply = { body: { accepted: true, reference: "ROOM-12" } };
    expect(await ask(hooks.payment!)).toMatchObject({ status: "answered", accepted: true, reference: "ROOM-12" });
    const before = seen.length;
    expect(await ask(hooks.payment!, { training: true })).toMatchObject({ status: "unavailable" });
    expect(seen.length).toBe(before);
  });

  it("refuses a question that does not follow the contract, and one with no size, and answers unavailable for a hook that is gone", async () => {
    expect((await hub("/hooks/ask", "POST", { hookId: "x" })).status).toBe(400);
    expect((await hub("/hooks/ask", "POST", { ...sampleHookAsk, name: "Noor" })).status).toBe(400);
    expect(
      (
        await both.app.request(`${BASE}/api/till/v1/hooks/ask`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: "{}",
        })
      ).status,
    ).toBe(411);
    expect(await ask("gone")).toMatchObject({ status: "unavailable" });
  });

  it("is not asked once the partner is paused, and is no longer listed", async () => {
    const id = (await json(await both.call("/partners", both.owner))).partners[0].id as string;
    expect((await both.call(`/partners/${id}`, both.owner, "PUT", { enabled: false })).status).toBe(200);
    const before = seen.length;
    expect(await ask(hooks.discount!)).toMatchObject({ status: "unavailable" });
    expect(seen.length).toBe(before);
    expect((await json<TillSettings>(await hub("/site", "GET", undefined, { "x-till-contract": CONTRACT_VERSION }))).hooks).toBeUndefined();
  });

  it("needs a token", async () => {
    expect(
      (await both.app.request(`${BASE}/api/till/v1/hooks/ask`, { method: "POST", headers: { "content-length": "2" }, body: "{}" })).status,
    ).toBe(401);
  });
});
