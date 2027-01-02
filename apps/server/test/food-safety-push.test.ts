import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany } from "@foodcost/db";
import { createPusher, makePushKeys } from "@foodcost/push";
import { pruneAllReadings } from "../src/food-safety-service.ts";
import { queueKitchenPushes } from "../src/push-service.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Food safety (ADR 0051): the push for a reading out of its limits, and the clean-up of old readings. */
let i: Install;
let pointId = "";
const keys = makePushKeys();
const pusher = createPusher({ ...keys, subject: "https://food.example.com" }, async () => ({ status: 201, text: "" }));
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
function phone(name: string) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
    app: "web",
    label: "Chrome on Android",
  };
}
const rows = () =>
  withCompany(i.db, i.companyId, (s) =>
    s.selectFrom("push_outbox").select(["user_id", "kind", "title", "body", "url"]).where("kind", "=", "foodsafety").execute(),
  );

beforeAll(async () => {
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 7).toString("base64")), undefined, pusher);
  const siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
  pointId = (
    await json<{ id: string }>(await i.call("/food-safety/points", i.owner, "POST", { siteId, name: "Secret Fridge", kind: "fridge" }))
  ).id;
  expect((await i.call("/push/settings", i.owner, "PUT", { enabled: true })).status).toBe(200);
  expect((await i.call("/push/devices", i.owner, "POST", phone("food-owner"))).status).toBe(201);
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("food safety pushes", () => {
  it("is offered to whoever records temperatures, and a reading out of its limits is told once, without the place or the figure", async () => {
    const choices = await json<{ offered: { push: string[]; mail: string[] } }>(await i.call("/push/choices", i.owner));
    expect(choices.offered.push).toContain("foodsafety");
    expect(choices.offered.mail).not.toContain("foodsafety");
    await i.call("/food-safety/readings", i.owner, "POST", { pointId, celsius: 4 });
    expect(await queueKitchenPushes(i.db, "kitchen")).toBe(0);
    await i.call("/food-safety/readings", i.owner, "POST", { pointId, celsius: 12.5 });
    expect(await queueKitchenPushes(i.db, "kitchen")).toBe(1);
    expect(await queueKitchenPushes(i.db, "kitchen")).toBe(0);
    const sent = await rows();
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toMatch(/Secret Fridge|12\.5/);
    expect(sent[0]!.url).toBe("/inventory/#temperatures");
  });

  it("says nothing for an issue that is old, and nothing when the person switched the kind off", async () => {
    expect((await i.call("/push/choices", i.owner, "PUT", { push: { foodsafety: false } })).status).toBe(200);
    await i.call("/food-safety/readings", i.owner, "POST", { pointId, celsius: 15 });
    await queueKitchenPushes(i.db, "kitchen");
    expect(await rows()).toHaveLength(1);
    expect(await queueKitchenPushes(i.db, "kitchen", Date.now() + 2 * 3600_000)).toBe(0);
  });

  it("is on Home as two counts, and only for whoever may see food safety", async () => {
    const home = await json<{ kitchen: { temperatures: { due: number; open: number } | null; may: { temperatures?: boolean } } }>(
      await i.call("/home", i.owner),
    );
    expect(home.kitchen.may.temperatures).toBe(true);
    expect(home.kitchen.temperatures).toEqual({ due: 0, open: 2 });
    expect(JSON.stringify(home)).not.toMatch(/Secret Fridge/);
    expect((await i.call("/apps", i.owner, "PUT", { foodsafety: false })).status).toBe(200);
    const off = await json<{ kitchen: { may: { temperatures?: boolean } } | null }>(await i.call("/home", i.owner));
    expect(off.kitchen?.may.temperatures).toBeUndefined();
    expect((await i.call("/apps", i.owner, "PUT", { foodsafety: true })).status).toBe(200);
  });

  it("removes readings past the months kept, and keeps the issues", async () => {
    expect(await pruneAllReadings(i.db, "kitchen")).toBe(0);
    const later = Date.now() + 400 * 24 * 3600_000;
    expect(await pruneAllReadings(i.db, "kitchen", later)).toBe(3);
    expect(await json<unknown[]>(await i.call("/food-safety/issues", i.owner))).toHaveLength(2);
  });
});
