import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addSubscription,
  claimDuePushes,
  cleanEndpoint,
  createPusher,
  deviceOfEndpoint,
  listDevices,
  makePushKeys,
  markPushDone,
  markPushFailed,
  noteResult,
  payloadOf,
  prunePushOutbox,
  pushAddress,
  pushConfigOf,
  pushFigures,
  pushOn,
  notifyChoices,
  queuePush,
  setNotifyChoices,
  wantsNotice,
  removeDevice,
  removeDevicesOf,
  setPushOn,
  targetsOf,
  type PushRequest,
} from "../src/index.ts";

/** A browser's side of a subscription: its key pair and its shared secret. */
function phone(endpoint = "https://fcm.googleapis.com/fcm/send/abc123") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, endpoint, p256dh: ecdh.getPublicKey().toString("base64url"), authText: auth.toString("base64url") };
}
/** Reads a push the way a browser does (RFC 8291, aes128gcm), so the test proves a phone could read what we send. */
function readAsPhone(p: ReturnType<typeof phone>, body: Buffer): string {
  const salt = body.subarray(0, 16);
  const idLength = body[20]!;
  const senderKey = body.subarray(21, 21 + idLength);
  const sealed = body.subarray(21 + idLength);
  const shared = p.ecdh.computeSecret(senderKey);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), p.ecdh.getPublicKey(), senderKey]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, p.auth, info, 32));
  const key = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const open = createDecipheriv("aes-128-gcm", key, nonce);
  open.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([open.update(sealed.subarray(0, sealed.length - 16)), open.final()]);
  // The last record ends with the byte 2 and optional zero padding.
  return plain.subarray(0, plain.lastIndexOf(2)).toString("utf8");
}

describe("where a push may go", () => {
  it("takes the push services of the browser makers over https and nothing else", () => {
    expect(cleanEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe("https://fcm.googleapis.com/fcm/send/x");
    expect(cleanEndpoint("https://web.push.apple.com/QGx")).toBe("https://web.push.apple.com/QGx");
    expect(cleanEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).not.toBeNull();
    expect(cleanEndpoint("https://wns2-am3p.notify.windows.com/w/?token=x")).not.toBeNull();
    for (const bad of [
      "http://fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com:8443/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evilpush.apple.com/x",
      "https://push.apple.com/x",
      "https://192.168.1.10/x",
      "https://localhost/x",
      "not an address",
      "",
      null,
      42,
      `https://fcm.googleapis.com/${"x".repeat(2000)}`,
    ])
      expect(cleanEndpoint(bad), String(bad).slice(0, 40)).toBeNull();
  });
});

describe("the server's key pair", () => {
  it("needs an https address and both keys, and says what to do with keys that are not a pair", () => {
    const keys = makePushKeys();
    const env = { BASE_URL: "https://food.example.com/", VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey };
    expect(pushConfigOf(env)).toEqual({ ...keys, subject: "https://food.example.com" });
    expect(pushConfigOf({ ...env, BASE_URL: "http://192.168.1.10:8081" })).toBeNull();
    expect(pushConfigOf({ BASE_URL: "https://food.example.com" })).toBeNull();
    expect(pushAddress("https://localhost:8443")).toBeNull();
    expect(pushAddress(undefined)).toBeNull();
    expect(() => pushConfigOf({ ...env, VAPID_PRIVATE_KEY: "short" })).toThrow(/Take both lines out of the settings file/);
    expect(() => pushConfigOf({ ...env, VAPID_PRIVATE_KEY: "" })).toThrow(/key pair/);
  });
});

describe("sending one push", () => {
  const keys = makePushKeys();
  const config = { ...keys, subject: "https://food.example.com" };
  const message = {
    title: "Shifty",
    body: "Your roster changed: 3 shifts in the week of 21 December",
    url: "/shifts/#mine",
    tag: "roster",
  };

  it("writes a message the browser itself can show, with a whole address to open", () => {
    expect(JSON.parse(payloadOf(message, "https://food.example.com"))).toEqual({
      web_push: 8030,
      notification: {
        title: "Shifty",
        body: "Your roster changed: 3 shifts in the week of 21 December",
        navigate: "https://food.example.com/shifts/#mine",
        tag: "roster",
      },
    });
    // A tap never leaves the install: anything that is not a path of ours opens the front page.
    for (const url of ["https://evil.example/", "//evil.example/", "javascript:alert(1)"])
      expect(JSON.parse(payloadOf({ ...message, url }, "https://food.example.com")).notification.navigate).toBe(
        "https://food.example.com/",
      );
  });

  it("encrypts for that phone and signs with the server's key", async () => {
    const p = phone();
    const sent: PushRequest[] = [];
    const pusher = createPusher(config, async (req) => (sent.push(req), { status: 201, text: "" }));
    expect(await pusher.send({ endpoint: p.endpoint, p256dh: p.p256dh, auth: p.authText }, message, 3600)).toEqual({ ok: true });
    const req = sent[0]!;
    expect(req.endpoint).toBe(p.endpoint);
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v]));
    expect(headers["content-encoding"]).toBe("aes128gcm");
    expect(headers.ttl).toBe("3600");
    expect(headers.urgency).toBe("normal");
    expect(headers.topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // The words are not in the body as sent, and the phone reads them back.
    expect(req.body.includes("roster")).toBe(false);
    expect(JSON.parse(readAsPhone(p, req.body))).toEqual(JSON.parse(payloadOf(message, config.subject)));
    // The signature: a token for this push service, from this install, signed by the private half of the public key.
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.authorization!)!;
    expect(k).toBe(keys.publicKey);
    const [head, claims, signature] = token!.split(".") as [string, string, string];
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({
      aud: "https://fcm.googleapis.com",
      sub: "https://food.example.com",
    });
    const raw = Buffer.from(keys.publicKey, "base64url");
    const publicKey = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") },
      format: "jwk",
    });
    expect(
      verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("tells gone from failed, and never asks an address that is no push service", async () => {
    const p = phone();
    const target = { endpoint: p.endpoint, p256dh: p.p256dh, auth: p.authText };
    const answer = (status: number, text = "") => createPusher(config, async () => ({ status, text })).send(target, message);
    expect(await answer(410)).toMatchObject({ ok: false, gone: true });
    expect(await answer(404)).toMatchObject({ ok: false, gone: true });
    expect(await answer(403, "BadJwtToken")).toEqual({ ok: false, gone: false, reason: "The push service answered 403: BadJwtToken" });
    expect(await answer(500)).toMatchObject({ ok: false, gone: false });
    const down = createPusher(config, async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    });
    expect(await down.send(target, message)).toEqual({ ok: false, gone: false, reason: "getaddrinfo ENOTFOUND" });
    let asked = 0;
    const strict = createPusher(config, async () => (asked++, { status: 201, text: "" }));
    expect(await strict.send({ ...target, endpoint: "https://10.0.0.5/push" }, message)).toMatchObject({ ok: false, gone: true });
    expect(asked).toBe(0);
  });
});

const NOW = Date.UTC(2027, 0, 4, 9);
const MIN = 60_000;
for (const target of TARGETS) {
  describe(`phones and the queue on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    const ann = phone("https://fcm.googleapis.com/fcm/send/ann");
    const sub = (p: ReturnType<typeof phone>, label = "Chrome on Android") => ({
      endpoint: p.endpoint,
      keys: { p256dh: p.p256dh, auth: p.authText },
      app: "shifts",
      label,
    });
    beforeAll(async () => {
      const opened = await target.open();
      ({ db, close } = opened);
      for (const id of ["a", "b"])
        await opened.admin.kysely
          .insertInto("companies")
          .values({
            id,
            name: id,
            slug: id,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
    });
    afterAll(async () => close());

    it("is off until the business switches it on", async () => {
      expect(await a((s) => pushOn(s))).toBe(false);
      await expect(a((s) => setPushOn(s, "yes"))).rejects.toThrow("Choose on or off.");
      expect(await a((s) => setPushOn(s, true, NOW))).toBe(true);
      expect(await a((s) => pushOn(s))).toBe(true);
      expect(await b((s) => pushOn(s))).toBe(false);
    });

    it("keeps one row per browser, for whoever switched it on last, and refuses what is not a subscription", async () => {
      const first = await a((s) => addSubscription(s, "u-ann", sub(ann), NOW));
      expect(first).toEqual({ id: first.id, app: "shifts", label: "Chrome on Android", createdAt: NOW, lastOkAt: null });
      // The same browser again is the same row.
      expect((await a((s) => addSubscription(s, "u-ann", sub(ann, "  My   phone "), NOW + 5))).id).toBe(first.id);
      expect(await a((s) => listDevices(s, "u-ann"))).toEqual([{ ...first, label: "My phone" }]);
      expect(await a((s) => deviceOfEndpoint(s, "u-ann", ann.endpoint))).toBe(first.id);
      expect(await a((s) => deviceOfEndpoint(s, "u-bob", ann.endpoint))).toBeNull();
      // Bob signs in on Ann's phone and switches on: it is his now, and Ann's list is empty.
      expect((await a((s) => addSubscription(s, "u-bob", sub(ann), NOW + 9))).id).toBe(first.id);
      expect(await a((s) => listDevices(s, "u-ann"))).toEqual([]);
      expect((await a((s) => listDevices(s, "u-bob"))).map((d) => d.id)).toEqual([first.id]);
      // The other business sees nothing of it.
      expect(await b((s) => listDevices(s, "u-bob"))).toEqual([]);
      await expect(a((s) => addSubscription(s, "u-ann", { ...sub(ann), endpoint: "https://evil.example/x" }))).rejects.toThrow(
        /not one this server knows/,
      );
      await expect(a((s) => addSubscription(s, "u-ann", { ...sub(ann), keys: { p256dh: "abc", auth: ann.authText } }))).rejects.toThrow(
        /keys/,
      );
      await expect(a((s) => addSubscription(s, "u-ann", { ...sub(ann), keys: null }))).rejects.toThrow(/keys/);
      await expect(a((s) => addSubscription(s, "u-ann", { ...sub(ann), app: "elsewhere" }))).rejects.toThrow("Say which app this is for.");
      // Only the owner of a row takes it off.
      expect(await a((s) => removeDevice(s, "u-ann", first.id))).toBe(false);
      expect(await a((s) => removeDevice(s, "u-bob", first.id))).toBe(true);
    });

    it("stops at ten phones for one person", async () => {
      for (let i = 0; i < 10; i++)
        await a((s) => addSubscription(s, "u-many", sub(phone(`https://fcm.googleapis.com/fcm/send/m${i}`)), NOW + i));
      await expect(a((s) => addSubscription(s, "u-many", sub(phone("https://fcm.googleapis.com/fcm/send/m10"))))).rejects.toThrow(
        "You have notifications on for 10 phones and browsers already. Take one off the list first.",
      );
      expect(await a((s) => removeDevicesOf(s, "u-many"))).toBe(10);
    });

    it("forgets a phone that is gone at once, and one that fails five times in a row", async () => {
      const one = await a((s) => addSubscription(s, "u-ann", sub(ann), NOW));
      for (let i = 0; i < 4; i++) await a((s) => noteResult(s, one.id, "failed"));
      // A push that arrives starts the count again.
      await a((s) => noteResult(s, one.id, "ok", NOW + MIN));
      expect((await a((s) => listDevices(s, "u-ann")))[0]!.lastOkAt).toBe(NOW + MIN);
      for (let i = 0; i < 4; i++) await a((s) => noteResult(s, one.id, "failed"));
      expect(await a((s) => listDevices(s, "u-ann"))).toHaveLength(1);
      await a((s) => noteResult(s, one.id, "failed"));
      expect(await a((s) => listDevices(s, "u-ann"))).toEqual([]);
      const two = await a((s) => addSubscription(s, "u-ann", sub(ann), NOW));
      await a((s) => noteResult(s, two.id, "gone"));
      expect(await a((s) => targetsOf(s, "u-ann"))).toEqual([]);
    });

    it("queues once per key, only for someone with a phone and only while the business has push on", async () => {
      const push = {
        userId: "u-ann",
        kind: "roster.published",
        key: "pub-1:u-ann",
        title: "Shifty",
        body: "Your roster changed",
        url: "/shifts/#mine",
      };
      expect(await a((s) => queuePush(s, push, NOW))).toBe(false); // no phone
      await a((s) => addSubscription(s, "u-ann", sub(ann), NOW));
      expect(await a((s) => queuePush(s, push, NOW))).toBe(true);
      expect(await a((s) => queuePush(s, push, NOW))).toBe(false); // the same key
      await a((s) => setPushOn(s, false));
      expect(await a((s) => queuePush(s, { ...push, key: "pub-2:u-ann" }, NOW))).toBe(false);
      await a((s) => setPushOn(s, true));
      expect(await a((s) => pushFigures(s, NOW))).toEqual({
        people: 1,
        devices: 1,
        queued: 1,
        sentLately: 0,
        failedLately: 0,
        kinds: [],
        failures: [],
      });
    });

    it("keeps what a person switched off per kind, for the phone and for mail, and queues nothing of a kind that is off", async () => {
      const mailAll = { published: true, timeoff: true, swap: true };
      const all = {
        ...mailAll,
        asks: true,
        task: true,
        tasklate: true,
        notclocked: true,
        backup: true,
        orderdue: true,
        allergen: true,
        quote: true,
        news: true,
        rentdue: true,
        foodsafety: true,
      };
      expect(await a((s) => notifyChoices(s, "u-ann"))).toEqual({ push: all, mail: mailAll });
      expect(await a((s) => setNotifyChoices(s, "u-ann", { push: { swap: false }, mail: { timeoff: false } }, NOW))).toEqual({
        push: { ...all, swap: false },
        mail: { ...mailAll, timeoff: false },
      });
      expect(await a((s) => wantsNotice(s, "u-ann", "push", "swap"))).toBe(false);
      // Mail is only sent about the first three kinds: a choice for another kind by mail is not kept.
      await a((s) => setNotifyChoices(s, "u-ann", { mail: { asks: false, task: false } }, NOW));
      expect((await a((s) => notifyChoices(s, "u-ann"))).mail).toEqual({ ...mailAll, timeoff: false });
      expect(await a((s) => wantsNotice(s, "u-ann", "mail", "swap"))).toBe(true);
      // A kind nobody can switch, such as the test, is always wanted; another person and another business are not touched.
      expect(await a((s) => wantsNotice(s, "u-ann", "push", "test"))).toBe(true);
      expect(await a((s) => notifyChoices(s, "u-bob"))).toEqual({ push: all, mail: mailAll });
      expect(await b((s) => notifyChoices(s, "u-ann"))).toEqual({ push: all, mail: mailAll });
      const swap = { userId: "u-ann", kind: "swap", key: "swap-1", title: "Shift swap", body: "x", url: "/shifts/#my" };
      expect(await a((s) => queuePush(s, swap, NOW))).toBe(false);
      await expect(a((s) => setNotifyChoices(s, "u-ann", { push: { swap: 1 } }))).rejects.toThrow("Choose on or off.");
      await expect(a((s) => setNotifyChoices(s, "u-ann", { mail: "none" }))).rejects.toThrow("Choose on or off for each kind.");
      // Everything on again leaves no row behind.
      await a((s) => setNotifyChoices(s, "u-ann", { push: { swap: true }, mail: { timeoff: true } }, NOW));
      expect(await a((s) => s.selectFrom("person_settings").select("key").execute())).toEqual([]);
      expect(await a((s) => queuePush(s, swap, NOW))).toBe(true);
      await a((s) => s.deleteFrom("push_outbox").where("key", "=", "swap-1").execute());
    });

    it("holds a claimed push, tries a failed one after 2 and 15 minutes, and gives up after the third try", async () => {
      const [due] = await a((s) => claimDuePushes(s, NOW));
      expect(due).toMatchObject({
        userId: "u-ann",
        title: "Shifty",
        body: "Your roster changed",
        url: "/shifts/#mine",
        tag: null,
        attempts: 1,
      });
      expect(await a((s) => claimDuePushes(s, NOW + MIN))).toEqual([]); // held
      expect(await a((s) => markPushFailed(s, due!, "The push service\n answered 500", NOW))).toBe("retry");
      expect(await a((s) => claimDuePushes(s, NOW + MIN))).toEqual([]);
      const [second] = await a((s) => claimDuePushes(s, NOW + 2 * MIN));
      expect(second!.attempts).toBe(2);
      expect(await a((s) => markPushFailed(s, second!, "again", NOW + 2 * MIN))).toBe("retry");
      expect(await a((s) => claimDuePushes(s, NOW + 16 * MIN))).toEqual([]);
      const [third] = await a((s) => claimDuePushes(s, NOW + 17 * MIN));
      expect(await a((s) => markPushFailed(s, third!, "still", NOW + 17 * MIN))).toBe("failed");
      const figures = await a((s) => pushFigures(s, NOW + 20 * MIN));
      expect(figures).toMatchObject({ queued: 0, failedLately: 1 });
      // Per kind and per reason: one row failed for good, with the last reason it was given.
      expect(figures.kinds.filter((k) => k.failed > 0).map((k) => k.failed)).toEqual([1]);
      expect(figures.failures.map(({ reason, count }) => ({ reason, count }))).toEqual([{ reason: "still", count: 1 }]);
    });

    it("records what was sent and drops rows after three days", async () => {
      const push = { userId: "u-ann", kind: "test", title: "Shifty", body: "Hello", url: "/shifts/" };
      await a((s) => queuePush(s, { ...push, key: "k-sent" }, NOW));
      await a((s) => queuePush(s, { ...push, key: "k-nobody" }, NOW));
      const due = await a((s) => claimDuePushes(s, NOW));
      await a((s) => markPushDone(s, due[0]!.id, "sent", NOW));
      await a((s) => markPushDone(s, due[1]!.id, "nobody", NOW));
      const figures = await a((s) => pushFigures(s, NOW));
      expect(figures).toMatchObject({ sentLately: 1, queued: 0 });
      // "nobody" (the person had no phone left) is neither sent nor failed.
      expect(figures.kinds.find((k) => k.kind === "test")).toEqual({ kind: "test", sent: 1, failed: 0 });
      expect(await a((s) => prunePushOutbox(s, NOW + 2 * 86_400_000))).toBe(0);
      expect(await a((s) => prunePushOutbox(s, NOW + 4 * 86_400_000))).toBe(3);
    });
  });
}
