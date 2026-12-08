"use strict";
/* Two-step sign-in: time-based one-time codes (RFC 6238: HMAC-SHA1, 30 s steps, 6 digits) and single-use recovery codes. No dependencies. */
const crypto = require("crypto");
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", STEP = 30, DIGITS = 6;
const b32enc = (buf) => { let bits = 0, v = 0, out = ""; for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits) out += B32[(v << (5 - bits)) & 31]; return out; };
const b32dec = (s) => { let bits = 0, v = 0; const out = []; for (const ch of String(s).toUpperCase().replace(/[\s=-]/g, "")) { const i = B32.indexOf(ch); if (i < 0) return null; v = (v << 5) | i; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
const newSecret = () => b32enc(crypto.randomBytes(20));
const hotp = (key, counter) => {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", key).update(c).digest(), o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, "0");
};
const codeAt = (secret, ms) => hotp(b32dec(secret), Math.floor(ms / 1000 / STEP));
/* The step number of a valid code (one step either side of now allowed), or 0. A step at or below `last` is refused so a code works once. */
function verify(secret, code, last, now = Date.now()) {
  const c = String(code || "").replace(/\s/g, ""), key = b32dec(secret);
  if (!/^\d{6}$/.test(c) || !key) return 0;
  const cur = Math.floor(now / 1000 / STEP);
  for (const d of [0, -1, 1]) {
    const st = cur + d;
    if (st <= Number(last || 0)) continue;
    const want = hotp(key, st);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(c))) return st;
  }
  return 0;
}
const uri = (issuer, account, secret) => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP}`;
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
const normRecovery = (c) => String(c || "").toLowerCase().replace(/[^a-z0-9]/g, "");
/* ten single-use codes like "k3f9a-x82mq"; only their hashes are stored */
function recoveryCodes(n = 10) {
  const A = "abcdefghjkmnpqrstuvwxyz23456789", plain = [];
  for (let i = 0; i < n; i++) { let s = ""; for (const b of crypto.randomBytes(10)) s += A[b % A.length]; plain.push(s.slice(0, 5) + "-" + s.slice(5)); }
  return { plain, hashes: plain.map((p) => sha(normRecovery(p))) };
}
/* index of the matching recovery hash, or -1 */
const findRecovery = (hashes, code) => { const h = sha(normRecovery(code)); return (hashes || []).findIndex((x) => x === h); };
module.exports = { newSecret, verify, codeAt, uri, recoveryCodes, findRecovery, b32dec };
