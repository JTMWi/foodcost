"use strict";
/* Sealing of stored secrets (backup location passwords, the AI reader's API key): AES-256-GCM with SECRET_KEY, or a random key kept in <data dir>/.secret. */
const crypto = require("crypto"), fs = require("fs"), path = require("path");
module.exports = function sealer(dataDir, fail) {
  const secretKey = () => {
    if (process.env.SECRET_KEY) return crypto.createHash("sha256").update(process.env.SECRET_KEY).digest();
    const f = path.join(dataDir, ".secret");
    try { const k = Buffer.from(fs.readFileSync(f, "utf8").trim(), "hex"); if (k.length === 32) return k; } catch { /* make one */ }
    const k = crypto.randomBytes(32); fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(f, k.toString("hex"), { mode: 0o600 }); return k;
  };
  const seal = (txt) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", secretKey(), iv), ct = Buffer.concat([c.update(txt, "utf8"), c.final()]); return "v1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64"); };
  const unseal = (v) => { if (!v) return ""; try { const b = Buffer.from(String(v).slice(3), "base64"), d = crypto.createDecipheriv("aes-256-gcm", secretKey(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"); } catch { throw fail(500, "The stored keys can't be read (SECRET_KEY changed?). Enter the key again and save."); } };
  return { seal, unseal };
};
