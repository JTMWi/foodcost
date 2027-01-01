#!/usr/bin/env node
/*
 * Licence codes of the template editor (ADR 0050, fifth step; ADR 0034 amendment of 1 Jan 2027), for the seller of the product.
 *
 *   node scripts/licence.mjs keygen <folder>
 *       Makes a key pair: `templates-licence.private.pem` in the folder (keep it to yourself, never in a repository) and
 *       prints the public key, which goes into the server's TEMPLATES_LICENCE_PUBLIC_KEY (.env, or the back office, Server settings).
 *   node scripts/licence.mjs sign <private key file> --customer "Café Léon" [--vat BE0123456789] [--until 2028-01-31]
 *       Prints one code, `FCTP1.<payload>.<signature>`. Without --vat it holds for any business; without --until it never ends.
 *   node scripts/licence.mjs read <code>
 *       Shows what a code says (its signature is not checked here: the server does that with the public key).
 *
 * The code's shape and the check are `packages/auth/src/licence.ts`: this file only calls them, so a code made here is exactly
 * what the server reads. Ed25519, nothing else: no dependency, no call to anything.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { licenceDay, licencePayloadOf, licenceVat, makeLicenceKeys, signLicence } from "../packages/auth/src/licence.ts";

const [command, ...rest] = process.argv.slice(2);
const usage = () => {
  console.error(
    [
      "Usage:",
      "  node scripts/licence.mjs keygen <folder>",
      '  node scripts/licence.mjs sign <private key file> --customer "Name" [--vat BE0123456789] [--until YYYY-MM-DD]',
      "  node scripts/licence.mjs read <code>",
    ].join("\n"),
  );
  process.exit(2);
};
const option = (name) => {
  const at = rest.indexOf(`--${name}`);
  return at === -1 ? null : (rest[at + 1] ?? null);
};

if (command === "keygen") {
  const folder = rest[0];
  if (!folder) usage();
  mkdirSync(folder, { recursive: true });
  const { privatePem, publicText } = makeLicenceKeys();
  const file = join(folder, "templates-licence.private.pem");
  writeFileSync(file, privatePem, { mode: 0o600, flag: "wx" });
  console.log(
    `Private key written to ${file}. Keep it to yourself: a lost key can't be replaced without a new public key on every server.`,
  );
  console.log(`TEMPLATES_LICENCE_PUBLIC_KEY=${publicText}`);
} else if (command === "sign") {
  const keyFile = rest[0];
  const customer = option("customer");
  if (!keyFile || keyFile.startsWith("--") || !customer) usage();
  const until = option("until");
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) {
    console.error("--until must be a day as YYYY-MM-DD.");
    process.exit(2);
  }
  const code = signLicence(
    { product: "templates", customer, vat: licenceVat(option("vat")), made: licenceDay(), until: until ?? null },
    readFileSync(keyFile, "utf8"),
  );
  console.log(code);
} else if (command === "read") {
  const payload = licencePayloadOf(rest[0]);
  if (!payload) {
    console.error("That is not a licence code of the template editor.");
    process.exit(1);
  }
  console.log(JSON.stringify(payload, null, 2));
} else usage();
