import { createHash } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { isPrivateIp } from "@foodcost/db";
import { generateRequestDetails } from "./lib.ts";
import { cleanEndpoint } from "./hosts.ts";
import type { PushConfig } from "./keys.ts";

/*
 * Sending one push to one phone (ADR 0033). The library encrypts the message for that phone and signs the request;
 * the request itself is made here, so the address is checked first: a known push service, and no address that
 * resolves to a private network.
 */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushMessage {
  title: string;
  body: string;
  /** Where a tap goes: a path in this install, such as "/shifts/#mine". */
  url: string;
  /** A later push with the same tag replaces this one on the phone. */
  tag?: string | null;
}
/** "gone": the phone's subscription has ended and is to be forgotten. */
export type PushResult = { ok: true } | { ok: false; gone: boolean; reason: string };
export interface Pusher {
  publicKey: string;
  send(target: PushTarget, message: PushMessage, ttlSeconds?: number): Promise<PushResult>;
}
export interface PushRequest {
  endpoint: string;
  headers: Record<string, string>;
  body: Buffer;
}
/** Makes the request; the stand-in of tests keeps what it was given. */
export type PushPost = (req: PushRequest) => Promise<{ status: number; text: string }>;

const TITLE_MAX = 80;
const BODY_MAX = 300;
/**
 * The message as it travels: Declarative Web Push (the browser itself can show it, also when the service worker is
 * gone), which older browsers hand to the service worker as plain JSON. `navigate` must be a whole address.
 */
export function payloadOf(message: PushMessage, origin: string): string {
  const path = message.url.startsWith("/") && !message.url.startsWith("//") ? message.url : "/";
  return JSON.stringify({
    web_push: 8030,
    notification: {
      title: message.title.slice(0, TITLE_MAX),
      body: message.body.slice(0, BODY_MAX),
      navigate: origin + path,
      ...(message.tag ? { tag: message.tag.slice(0, 60) } : {}),
    },
  });
}
/** The Topic header lets a push service drop an undelivered push when a newer one of the same tag arrives. */
const topicOf = (tag: string) => createHash("sha256").update(tag).digest("base64url").slice(0, 32);

const PRIVATE = "The push service's address is on a private network, which isn't allowed.";
export const httpsPost: PushPost = (req) =>
  new Promise((resolve, reject) => {
    const lookup = (
      hostname: string,
      options: object,
      cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      dnsLookup(hostname, { ...options, all: true }, (err, list) => {
        if (err) return cb(err, "");
        if (list.some((x) => isPrivateIp(x.address))) return cb(Object.assign(new Error(PRIVATE), { code: "EBLOCKED" }), "");
        if ((options as { all?: boolean }).all) return cb(null, list);
        cb(null, list[0]!.address, list[0]!.family);
      });
    };
    const out = request(req.endpoint, { method: "POST", headers: req.headers, lookup, timeout: 10_000 }, (res) => {
      const parts: Buffer[] = [];
      let size = 0;
      res.on("data", (d: Buffer) => {
        if ((size += d.length) <= 2000) parts.push(d);
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString("utf8") }));
      res.on("error", reject);
    });
    out.on("timeout", () => out.destroy(new Error("The push service did not answer in 10 seconds.")));
    out.on("error", reject);
    out.end(req.body);
  });

/** One line a person can read, with nothing of the address or the keys in it. */
const reasonOf = (status: number, text: string) =>
  `The push service answered ${status}${text.trim() ? `: ${text.replace(/\s+/g, " ").trim().slice(0, 120)}` : ""}`;

export function createPusher(config: PushConfig, post: PushPost = httpsPost): Pusher {
  return {
    publicKey: config.publicKey,
    async send(target, message, ttlSeconds = 86_400) {
      const endpoint = cleanEndpoint(target.endpoint);
      // An address that is no push service's is never asked: the row is forgotten.
      if (!endpoint) return { ok: false, gone: true, reason: "That is not the address of a known push service." };
      try {
        const details = generateRequestDetails(
          { endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          payloadOf(message, config.subject),
          {
            vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
            TTL: ttlSeconds,
            urgency: "normal",
            contentEncoding: "aes128gcm",
            ...(message.tag ? { topic: topicOf(message.tag) } : {}),
          },
        );
        const headers = Object.fromEntries(Object.entries(details.headers).map(([k, v]) => [k, String(v)]));
        const answer = await post({ endpoint, headers, body: details.body ?? Buffer.alloc(0) });
        if (answer.status >= 200 && answer.status < 300) return { ok: true };
        // 404 and 410: the subscription is gone for good. Anything else (a wrong clock gives 403 for every phone) may pass.
        const gone = answer.status === 404 || answer.status === 410;
        return { ok: false, gone, reason: reasonOf(answer.status, answer.text) };
      } catch (e) {
        return { ok: false, gone: false, reason: (e as Error).message.replace(/\s+/g, " ").slice(0, 200) };
      }
    },
  };
}
