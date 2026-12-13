import { BlockList, isIP } from "node:net";
import type { Context } from "hono";

/**
 * The address a request really came from, for sign-in throttling. Taken from
 * the connection, never from a header the client can write: Better Auth reads
 * X-Forwarded-For by default, so without this anyone could send a new made-up
 * address with every password guess (and, with no header at all, everyone
 * would share one bucket, so one person could lock everybody out).
 *
 * Behind a reverse proxy (TRUSTED_PROXIES), X-Forwarded-For is read from the
 * right, skipping the proxies listed, and the first other address is the client.
 */
import { CLIENT_IP_HEADER } from "@foodcost/auth";
export { CLIENT_IP_HEADER };

const plain = (ip: string) => {
  const s = ip.trim().replace(/^\[|\]$/g, "");
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s);
  return m ? m[1]! : s;
};

/** "10.0.0.0/8, 172.18.0.1" → a list of trusted proxies; bad entries are refused at start-up. */
export function parseTrustedProxies(value: string | undefined): BlockList | null {
  const parts = (value ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const list = new BlockList();
  for (const p of parts) {
    const [addr, bits] = p.split("/");
    const ip = plain(addr ?? "");
    const kind = isIP(ip) === 4 ? "ipv4" : isIP(ip) === 6 ? "ipv6" : null;
    if (!kind) throw new Error(`TRUSTED_PROXIES: "${p}" isn't an IP address or range.`);
    if (bits === undefined) list.addAddress(ip, kind);
    else {
      const n = Number(bits);
      if (!Number.isInteger(n) || n < 0 || n > (kind === "ipv4" ? 32 : 128))
        throw new Error(`TRUSTED_PROXIES: "${p}" has a bad prefix length.`);
      list.addSubnet(ip, n, kind);
    }
  }
  return list;
}

const trusted = (list: BlockList | null, ip: string) => {
  const kind = isIP(ip) === 4 ? "ipv4" : isIP(ip) === 6 ? "ipv6" : null;
  return !!list && !!kind && list.check(ip, kind);
};

/** The client's address, or null when the request has no connection (tests calling the app directly). */
export function clientIp(c: Context, proxies: BlockList | null): string | null {
  const socket = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket;
  const peer = socket?.remoteAddress ? plain(socket.remoteAddress) : null;
  if (!peer || !trusted(proxies, peer)) return peer;
  const hops = (c.req.header("x-forwarded-for") ?? "").split(",").map(plain).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i]!;
    if (!isIP(hop)) return peer;
    if (!trusted(proxies, hop)) return hop;
  }
  return peer;
}

/** The request as Better Auth should see it: our own client-address header, set from the connection only. */
export function withClientIp(c: Context, proxies: BlockList | null): Request {
  const headers = new Headers(c.req.raw.headers);
  headers.delete(CLIENT_IP_HEADER);
  const ip = clientIp(c, proxies);
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  return new Request(c.req.raw, { headers });
}

/**
 * Behind a reverse proxy with TRUSTED_PROXIES empty, every visitor looks like the proxy: sign-in throttling then treats
 * everyone as one address, so a few wrong passwords lock all of them out. Says so once, the first time a request carries
 * the headers a proxy adds from a connection that is not trusted.
 */
export function proxyWatcher(proxies: BlockList | null, warn: (message: string) => void) {
  let said = false;
  return (c: Context) => {
    if (said || proxies) return;
    if (!c.req.header("x-forwarded-for") && !c.req.header("x-forwarded-proto") && !c.req.header("forwarded")) return;
    said = true;
    warn(
      "Requests arrive with proxy headers (X-Forwarded-For), but TRUSTED_PROXIES is not set. Every visitor is counted as the proxy's address, so wrong passwords lock everyone out together. Set TRUSTED_PROXIES to the proxy's address.",
    );
  };
}

/** True when this request came through a proxy that TRUSTED_PROXIES does not name: its address is then the proxy's, not the visitor's. */
export function behindUntrustedProxy(c: Context, proxies: BlockList | null): boolean {
  if (proxies) return false;
  return !!(c.req.header("x-forwarded-for") || c.req.header("forwarded") || c.req.header("x-real-ip"));
}
