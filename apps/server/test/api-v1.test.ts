import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import type { Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createApp } from "../src/app.ts";
import { API_LIMITS } from "../src/api-v1.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

for (const target of TARGETS) {
  describe(`API v1 on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let auth: Auth;
    let app: ReturnType<typeof createApp>;
    let owner: string;
    let cook: string;
    let companyId: string;
    let cookMemberId: string;
    let ownerWrite: string;
    let ownerRead: string;
    let cookToken: string;
    let cookTokenId: string;

    const kitchen = (path: string, cookie: string, method = "GET", body?: unknown) =>
      app.request(`${BASE}/api/kitchen${path}`, {
        method,
        headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const v1 = (path: string, token: string | null, method = "GET", body?: unknown, extra: Record<string, string> = {}) =>
      app.request(`${BASE}/api/v1${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
          ...extra,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    async function makeToken(cookie: string, input: Record<string, unknown>) {
      await kitchen("/confirm-password", cookie, "POST", { password: PASSWORD });
      const res = await kitchen("/api-tokens", cookie, "POST", input);
      expect(res.status).toBe(201);
      return (await res.json()) as { id: string; token: string; prefix: string };
    }

    beforeAll(async () => {
      const sent: string[] = [];
      const cfg = (d: Db): AuthConfig => ({
        db: d,
        secret: "z".repeat(40),
        baseURL: BASE,
        sendInvitation: async (i) => {
          sent.push(i.url);
        },
      });
      ({ db, admin, close } = await target.open((a) => migrateAuth(cfg(a))));
      auth = createAuth(cfg(db));
      app = createApp({ db, auth, baseURL: BASE });
      const o = await auth.api.signUpEmail({
        body: { email: "owner@example.com", password: PASSWORD, name: "Owner" },
        returnHeaders: true,
      });
      owner = cookies(o.headers);
      const company = await auth.api.createOrganization({
        headers: new Headers({ cookie: owner }),
        body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
      });
      companyId = company!.id;
      await auth.api.createInvitation({
        headers: new Headers({ cookie: owner }),
        body: { email: "cook@example.com", role: "cook", organizationId: companyId },
      });
      const invite = sent[0]!.split("/").at(-1)!;
      const k = await auth.api.signUpEmail({
        headers: new Headers({ "x-invitation-id": invite }),
        body: { email: "cook@example.com", password: PASSWORD, name: "Cook" },
        returnHeaders: true,
      });
      cook = cookies(k.headers);
      const joined = await auth.api.acceptInvitation({ headers: new Headers({ cookie: cook }), body: { invitationId: invite } });
      cookMemberId = joined!.member.id;
      await auth.api.setActiveOrganization({ headers: new Headers({ cookie: cook }), body: { organizationId: companyId } });
    }, 30_000);
    afterAll(async () => close?.());

    it("describes itself without a token and asks for one everywhere else", async () => {
      const spec = await (await v1("/openapi.json", null)).json();
      expect(spec).toMatchObject({ openapi: "3.1.0", servers: [{ url: `${BASE}/api/v1` }] });
      expect(spec.paths["/recipes/{id}"].get.summary).toMatch(/recipe/);
      const res = await v1("/recipes", null);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
      expect((await v1("/recipes", "fct_not-a-real-token")).status).toBe(401);
    });

    it("asks for the password again before making a token, and shows the token once", async () => {
      const asked = await kitchen("/api-tokens", owner, "POST", { name: "Spreadsheet", scope: "write" });
      expect(asked.status).toBe(403);
      expect(await asked.json()).toMatchObject({ reauth: true });
      ownerWrite = (await makeToken(owner, { name: "Spreadsheet", scope: "write" })).token;
      expect(ownerWrite).toMatch(/^fct_[\w-]{40,}$/);
      ownerRead = (await makeToken(owner, { name: "Dashboard", scope: "read", expiresInDays: 30 })).token;
      expect((await kitchen("/api-tokens", owner, "POST", { name: "", scope: "write" })).status).toBe(400);
      expect((await kitchen("/api-tokens", owner, "POST", { name: "x", scope: "admin" })).status).toBe(400);
      const stored = await admin.kysely.selectFrom("api_tokens").select(["token_hash", "prefix"]).execute();
      expect(stored.some((r) => r.token_hash.includes(ownerWrite.slice(4)))).toBe(false);
      const list = await (await kitchen("/api-tokens", owner)).json();
      expect(list.tokens.map((t: { name: string }) => t.name).sort()).toEqual(["Dashboard", "Spreadsheet"]);
      expect(JSON.stringify(list)).not.toContain(ownerWrite);
    });

    it("does with a token what the owner's role allows, and a read token only reads", async () => {
      const made = await v1("/ingredients", ownerWrite, "POST", { name: "Flour", pack: { priceCents: 3000, qty: 25, unit: "kg" } });
      expect(made.status).toBe(201);
      const list = await (await v1("/ingredients", ownerRead)).json();
      expect(list[0]).toMatchObject({ name: "Flour", pack: { priceCents: 3000 } });
      const refused = await v1("/ingredients", ownerRead, "POST", { name: "Salt" });
      expect(refused.status).toBe(403);
      expect((await refused.json()).error).toMatch(/only read/);
      // The save is the owner's, made through the API.
      const history = await (await v1("/history", ownerRead)).json();
      expect(history.length).toBeGreaterThan(0);
    });

    it("never gives a cook's token prices or costs", async () => {
      const t = await makeToken(cook, { name: "Kitchen tablet", scope: "write" });
      cookToken = t.token;
      cookTokenId = t.id;
      const list = await (await v1("/ingredients", cookToken)).json();
      expect(list[0].name).toBe("Flour");
      expect(JSON.stringify(list)).not.toContain("3000");
      expect((await v1("/reports/costs?of=recipes", cookToken)).status).toBe(403);
      // A cook may add an ingredient by name (2.5 of the hardening plan): what is a price is dropped, and nothing of it comes back.
      const added = await v1("/ingredients", cookToken, "POST", {
        name: "Salt",
        category: "Dry",
        pack: { priceCents: 1, qty: 1, unit: "kg" },
        vendorId: "nobody",
        sku: "S-1",
      });
      expect(added.status).toBe(201);
      expect(Object.keys(await added.json()).sort()).toEqual(["batchId", "id"]);
      const stored = await admin.kysely.selectFrom("ingredients").selectAll().where("name", "=", "Salt").executeTakeFirstOrThrow();
      expect([stored.category, stored.pack_price_cents, stored.pack_qty, stored.pack_unit, stored.vendor_id, stored.sku]).toEqual([
        "Dry",
        null,
        null,
        null,
        null,
        null,
      ]);
      // Changing or removing one stays with whoever may change prices.
      expect((await v1(`/ingredients/${stored.id}`, cookToken, "PATCH", { name: "Sea salt" })).status).toBe(403);
      expect((await v1(`/ingredients/${stored.id}`, cookToken, "DELETE")).status).toBe(403);
      expect(JSON.stringify(await (await v1("/ingredients", cookToken)).json())).not.toMatch(/cents|vendor/i);
    });

    it("saves an ingredient with only a name, for the owner too, on the app route and the API", async () => {
      const api = await v1("/ingredients", ownerWrite, "POST", { name: "Saffron" });
      expect(api.status).toBe(201);
      const app2 = await kitchen("/ingredients", owner, "POST", { name: "Vanilla" });
      expect(app2.status).toBe(201);
      for (const name of ["Saffron", "Vanilla"]) {
        const r = await admin.kysely.selectFrom("ingredients").selectAll().where("name", "=", name).executeTakeFirstOrThrow();
        expect([r.pack_price_cents, r.pack_qty, r.pack_unit, r.allergens, r.nutrition, r.vendor_id]).toEqual([
          null,
          null,
          null,
          null,
          null,
          null,
        ]);
      }
    });

    it("runs stocktakes through the API, and a read token only looks", async () => {
      expect((await v1("/stocktakes", ownerRead, "POST", {})).status).toBe(403);
      expect((await v1("/stocktakes", ownerRead)).status).toBe(200);
      const loc = await v1("/stock/locations", ownerWrite, "POST", { name: "Cellar" });
      expect(loc.status).toBe(201);
      const started = await v1("/stocktakes", cookToken, "POST", {});
      expect(started.status).toBe(201);
      const { stocktake } = await started.json();
      const view = await (await v1(`/stocktakes/${stocktake.id}`, cookToken)).json();
      expect([view.status, view.places]).toEqual(["open", 0]);
      expect((await v1(`/stocktakes/${stocktake.id}/finish`, cookToken, "POST", {})).status).toBe(200);
      expect((await v1("/openapi.json", "")).status).toBe(200);
      const paths = (await (await v1("/openapi.json", "")).json()).paths;
      expect(Object.keys(paths)).toEqual(expect.arrayContaining(["/stocktakes", "/stocktakes/{id}/finish", "/stock/counts"]));
    });

    it("lists what to order and makes orders through the API", async () => {
      const ing = await (
        await v1("/ingredients", ownerWrite, "POST", { name: "Sparkling water", pack: { priceCents: 600, qty: 12, unit: "each" } })
      ).json();
      const loc = (await (await v1("/stock", ownerRead)).json()).locations[0].id;
      expect(
        (await v1("/stock/items", ownerWrite, "POST", { ingredientId: ing.id, unit: "each", minQty: 24, parQty: 36, locationIds: [loc] }))
          .status,
      ).toBe(201);
      const groups = await (await v1("/stock/orders/suggestions", ownerRead)).json();
      const line = groups
        .flatMap((g: { lines: { name: string }[] }) => g.lines)
        .find((l: { name: string }) => l.name === "Sparkling water");
      expect(line).toMatchObject({ need: 36, packs: 3, packPriceCents: 600 });
      expect((await v1("/stock/orders", ownerRead, "POST", { lines: [{ ingredientId: ing.id, packs: 3 }] })).status).toBe(403);
      expect((await v1("/stock/orders", cookToken, "POST", { lines: [{ ingredientId: ing.id, packs: 3 }] })).status).toBe(403);
      const made = await v1("/stock/orders", ownerWrite, "POST", { lines: [{ ingredientId: ing.id, packs: 3 }] });
      expect(made.status).toBe(201);
      const order = await made.json();
      expect((await v1(`/stock/orders/${order.id}/ordered`, ownerWrite, "POST", {})).status).toBe(200);
      const cookView = await (await v1(`/stock/orders/${order.id}`, cookToken)).json();
      expect(JSON.stringify(cookView)).not.toMatch(/cents/i);
      const got = await (
        await v1(`/stock/orders/${order.id}/receive`, cookToken, "POST", { lines: [{ lineId: order.lines[0].id, packs: 3 }] })
      ).json();
      expect(got.order.status).toBe("received");
    });

    it("keeps backups, keys and security settings in the app", async () => {
      for (const path of [
        "/backups",
        "/security-log",
        "/api-tokens",
        "/import/settings",
        "/nutrition/settings",
        "/invoices/settings",
        "/barcodes/services",
        "/confirm-password",
      ]) {
        const res = await v1(path, ownerWrite);
        expect(res.status, path).toBe(403);
        expect((await res.json()).error).toMatch(/only be done in the app/);
      }
    });

    it("needs Content-Length on uploads through the API too", async () => {
      const chunked = new ReadableStream({
        start(ctl) {
          ctl.enqueue(new Uint8Array(10));
          ctl.close();
        },
      });
      const res = await app.request(`${BASE}/api/v1/images`, {
        method: "POST",
        headers: { authorization: `Bearer ${ownerWrite}`, "content-type": "image/png" },
        body: chunked,
        duplex: "half",
      } as RequestInit);
      expect(res.status).toBe(411);
    });

    it("lets owners see and revoke everyone's tokens, and others only their own", async () => {
      const cookList = await (await kitchen("/api-tokens", cook)).json();
      expect(cookList).toMatchObject({ seesEveryone: false });
      expect(cookList.tokens.map((t: { name: string }) => t.name)).toEqual(["Kitchen tablet"]);
      const ownerList = await (await kitchen("/api-tokens", owner)).json();
      expect(ownerList.tokens.find((t: { name: string }) => t.name === "Kitchen tablet")).toMatchObject({
        owner: "cook@example.com",
        scope: "write",
      });
      const ownerTokenId = ownerList.tokens.find((t: { name: string }) => t.name === "Dashboard").id;
      expect((await kitchen(`/api-tokens/${ownerTokenId}`, cook, "DELETE")).status).toBe(404);
      expect((await v1("/recipes", cookToken)).status).toBe(200);
      expect((await kitchen(`/api-tokens/${cookTokenId}`, owner, "DELETE")).status).toBe(200);
      expect((await v1("/recipes", cookToken)).status).toBe(401);
    });

    it("stops a token when it expires or its owner leaves the business", async () => {
      const t = await makeToken(cook, { name: "Leaving", scope: "read" });
      expect((await v1("/recipes", t.token)).status).toBe(200);
      await auth.api.removeMember({
        headers: new Headers({ cookie: owner }),
        body: { memberIdOrEmail: cookMemberId, organizationId: companyId },
      });
      expect((await v1("/recipes", t.token)).status).toBe(401);

      await admin.kysely
        .updateTable("api_tokens")
        .set({ expires_at: Date.now() - 1 })
        .where("name", "=", "Dashboard")
        .execute();
      expect((await v1("/recipes", ownerRead)).status).toBe(401);
    });

    it("limits requests per token and wrong tokens per address", async () => {
      const saved = { ...API_LIMITS };
      try {
        API_LIMITS.perToken = 3;
        const fresh = (await makeToken(owner, { name: "Busy script", scope: "read" })).token;
        const codes = [];
        for (let i = 0; i < 4; i++) codes.push((await v1("/recipes", fresh)).status);
        expect(codes).toEqual([200, 200, 200, 429]);
        // Wrong tokens from one address: refused outright once there were too many this minute.
        API_LIMITS.badTokensPerAddress = 2;
        const bad = [];
        for (let i = 0; i < 4; i++) bad.push((await v1("/recipes", `fct_wrong${i}`)).status);
        expect(bad.at(-1)).toBe(429);
        expect((await v1("/recipes", fresh)).status).toBe(429);
      } finally {
        Object.assign(API_LIMITS, saved);
      }
    });

    it("writes token use to the security log", async () => {
      const kinds = (await (await kitchen("/security-log", owner)).json()).map((e: { kind: string }) => e.kind);
      for (const k of ["api_token.created", "api_token.revoked", "api.refused"]) expect(kinds).toContain(k);
      // Wrong tokens belong to no business: they are in the server-wide log.
      expect(
        await admin.kysely.selectFrom("security_events").select("kind").where("kind", "=", "api.token_refused").execute(),
      ).not.toHaveLength(0);
    });
  });
}
