import type { Context, Hono } from "hono";
import type { BlockList } from "node:net";
import { MAX_AGE_MS, PARTNER_EVENTS, SAMPLE_SECRET, sampleDeliveries, signatureOf, verifySignature } from "@foodcost/partners";
import { clientIp } from "./client-ip.ts";

/**
 * The partner sandbox (ADR 0049, phase 2): two public routes a developer can try a partner against before any business has added it. They
 * touch no business and no database, store nothing and log nothing. `GET /api/partner-sandbox/samples` gives one signed sample message per
 * event (signed with the published `SAMPLE_SECRET`); `POST /api/partner-sandbox/echo` takes a message the way a partner receives it and says
 * what is wrong with it, if anything. The secret to check against is `x-sandbox-secret`, else the sample secret: tell developers to use a
 * throwaway one, never a real business's.
 */
const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const BODY_MAX = 64 * 1024;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export function partnerSandboxRoutes(app: Hono<Any>, deps: { trustedProxies: BlockList | null }) {
  const asks = new Map<string, { at: number; n: number }>();
  const tooMany = (c: Context): boolean => {
    const ip = clientIp(c, deps.trustedProxies) ?? "unknown";
    const now = Date.now();
    const seen = asks.get(ip);
    if (!seen || now - seen.at > 60_000) asks.set(ip, { at: now, n: 1 });
    else if (++seen.n > 30) return true;
    if (asks.size > 5000) for (const [k, v] of asks) if (now - v.at > 60_000) asks.delete(k);
    return false;
  };
  const slow = (c: Context) => c.json({ error: "That is too many tries in a minute. Wait a moment." }, 429, HEADERS);

  app.get("/api/partner-sandbox/samples", (c) => {
    if (tooMany(c)) return slow(c);
    return c.json(
      { secret: SAMPLE_SECRET, events: [...PARTNER_EVENTS], maxAgeSeconds: MAX_AGE_MS / 1000, messages: sampleDeliveries() },
      200,
      HEADERS,
    );
  });

  app.post("/api/partner-sandbox/echo", async (c) => {
    if (tooMany(c)) return slow(c);
    const length = Number(c.req.header("content-length"));
    if (!Number.isFinite(length)) return c.json({ error: "Say how large the body is (Content-Length)." }, 411, HEADERS);
    if (length > BODY_MAX) return c.json({ error: "The body is larger than 64 kB. A real message is far smaller." }, 413, HEADERS);
    const body = await c.req.text();
    if (Buffer.byteLength(body) > BODY_MAX) return c.json({ error: "The body is larger than 64 kB." }, 413, HEADERS);

    const secret = c.req.header("x-sandbox-secret") || SAMPLE_SECRET;
    const stamp = c.req.header("x-foodcost-timestamp") ?? "";
    const given = c.req.header("x-foodcost-signature") ?? "";
    const timestamp = Number(stamp);
    const now = Date.now();
    const ageSeconds = Number.isFinite(timestamp) && stamp !== "" ? Math.round((now - timestamp) / 1000) : null;

    // Say the first thing wrong, in the order a partner would find it.
    let signature: "ok" | "missing" | "bad timestamp" | "too old" | "does not fit";
    if (!given) signature = "missing";
    else if (ageSeconds === null) signature = "bad timestamp";
    else if (!verifySignature([secret], given, timestamp, body, now))
      signature = Math.abs(now - timestamp) > MAX_AGE_MS ? "too old" : "does not fit";
    else signature = "ok";

    const parsed = ((): Record<string, unknown> | null => {
      try {
        const v = JSON.parse(body) as unknown;
        return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    })();
    const data = parsed?.data && typeof parsed.data === "object" ? (parsed.data as Record<string, unknown>) : null;
    return c.json(
      {
        signature,
        ageSeconds,
        // What the signature should have been, for the throwaway secret only: it helps a developer find a difference of one character.
        expected: signature === "does not fit" && Number.isFinite(timestamp) ? signatureOf(secret, timestamp, body) : null,
        event: c.req.header("x-foodcost-event") ?? null,
        eventId: c.req.header("x-foodcost-event-id") ?? null,
        bodyIsJson: parsed !== null,
        type: typeof parsed?.type === "string" ? parsed.type : null,
        knownEvent: typeof parsed?.type === "string" && (PARTNER_EVENTS as readonly string[]).includes(parsed.type),
        fields: parsed ? Object.keys(parsed) : [],
        dataFields: data ? Object.keys(data) : [],
      },
      200,
      HEADERS,
    );
  });
}
