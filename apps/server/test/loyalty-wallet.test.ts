import { createVerify, generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { BASE, cleanUp, install, PASSWORD, type Install } from "./shift-install.ts";

/* Wallet cards (ADR 0040, phase 3): the owner's Google details, the sealed key that is never answered, and the signed save link on the card. */
let i: Install;
let card = "";
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString().trim();
beforeAll(async () => {
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 5).toString("base64")));
  const joined = await i.app.request(`${BASE}/api/guest/join/${i.companyId}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ firstName: "Noor", points: "yes" }).toString(),
  });
  card = joined.headers.get("location")!;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

const send = async (path: string, who: string, method = "GET", body?: unknown) => {
  const r = await i.call(path, who, method, body);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test answers are read loosely
  return { status: r.status, json: (await r.json()) as Record<string, any> };
};
const details = {
  issuerId: "3388000000012345678",
  serviceEmail: "wallet@project.iam.gserviceaccount.com",
  programName: "Chez Test",
  logoUrl: "https://example.com/logo.png",
  colour: "#224466",
};

describe("wallet settings", () => {
  it("shows no button while the business has not finished", async () => {
    expect(await (await i.app.request(`${BASE}${card}`)).text()).not.toContain("Google Wallet");
  });

  it("is written by whoever may write loyalty, and a cook is refused", async () => {
    expect((await send("/loyalty/wallet", i.cook)).status).toBe(403);
    expect((await send("/loyalty/wallet", i.cook, "PUT", details)).status).toBe(403);
    const saved = await send("/loyalty/wallet", i.owner, "PUT", details);
    expect(saved.status).toBe(200);
    expect(saved.json.ready).toBe(false);
  });

  it("refuses a bad address, colour or key with a plain 400", async () => {
    expect((await send("/loyalty/wallet", i.owner, "PUT", { logoUrl: "http://x.test/a.png" })).status).toBe(400);
    expect((await send("/loyalty/wallet", i.owner, "PUT", { colour: "blue" })).status).toBe(400);
    expect((await send("/loyalty/wallet", i.owner, "PUT", { issuerId: "abc" })).status).toBe(400);
  });

  it("takes the key only after the password again, and never answers it", async () => {
    expect((await send("/loyalty/wallet", i.owner, "PUT", { privateKey: pem })).status).not.toBe(200);
    expect((await send("/confirm-password", i.owner, "POST", { password: PASSWORD })).status).toBe(200);
    expect((await send("/loyalty/wallet", i.owner, "PUT", { privateKey: "not a key" })).status).toBe(400);
    const saved = await send("/loyalty/wallet", i.owner, "PUT", { privateKey: pem });
    expect(saved.status).toBe(200);
    expect(saved.json.ready).toBe(true);
    expect(saved.json.hasKey).toBe(true);
    const read = await send("/loyalty/wallet", i.owner);
    expect(JSON.stringify(read.json)).not.toContain("BEGIN");
    const stored = await i.db.kysely.selectFrom("company_settings").select("value").where("key", "=", "loyalty.wallet").execute();
    expect(JSON.stringify(stored)).not.toContain("BEGIN");
  });
});

describe("the card page", () => {
  it("has a link whose signature checks and that holds only the card code", async () => {
    const text = await (await i.app.request(`${BASE}${card}`)).text();
    const link = /href="(https:\/\/pay\.google\.com\/gp\/v\/save\/[^"]+)"/.exec(text)?.[1];
    expect(link).toBeTruthy();
    const [head, body, sig] = link!.split("/save/")[1]!.split(".");
    const ok = createVerify("RSA-SHA256").update(`${head}.${body}`).verify(pair.publicKey, Buffer.from(sig!, "base64url"));
    expect(ok).toBe(true);
    const claims = JSON.parse(Buffer.from(body!, "base64url").toString());
    expect(claims.iss).toBe(details.serviceEmail);
    expect(claims.aud).toBe("google");
    expect(claims.typ).toBe("savetowallet");
    const object = claims.payload.loyaltyObjects[0];
    expect(object.barcode.type).toBe("QR_CODE");
    expect(object.barcode.value).toMatch(/^FC1-/);
    expect(object.id.startsWith(`${details.issuerId}.`)).toBe(true);
    expect(claims.payload.loyaltyClasses[0].id).toBe(object.classId);
    // Nothing about the guest but the code: no name, no points.
    expect(JSON.stringify(claims)).not.toMatch(/Noor|points|balance/i);
  });

  it("keeps the card's secret key out of the link, and the page out of caches and referrers", async () => {
    const res = await i.app.request(`${BASE}${card}`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const key = card.split("/").pop()!;
    const link = /href="(https:\/\/pay\.google\.com[^"]+)"/.exec(await res.text())![1]!;
    expect(link).not.toContain(key);
    expect(Buffer.from(link.split("/save/")[1]!.split(".")[1]!, "base64url").toString()).not.toContain(key);
  });

  it("drops the button when the key is removed", async () => {
    expect((await send("/loyalty/wallet", i.owner, "PUT", { privateKey: "" })).status).toBe(200);
    expect(await (await i.app.request(`${BASE}${card}`)).text()).not.toContain("Google Wallet");
  });
});
