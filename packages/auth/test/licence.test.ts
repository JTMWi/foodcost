import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  LICENCE_SETTING,
  getCompanyApps,
  getLicence,
  licenceDay,
  licencePayloadOf,
  licencePublicKey,
  licencePublicKeyText,
  licenceState,
  licenceVat,
  makeLicenceKeys,
  readLicence,
  setCompanyApps,
  setLicence,
  signLicence,
  type LicencePayload,
} from "../src/index.ts";

/*
 * The licence code of the template editor (ADR 0050, fifth step): a payload signed with Ed25519, read offline with the public key.
 * The pair here is made for the test and thrown away.
 */
const keys = makeLicenceKeys();
const publicKey = licencePublicKey(keys.publicText);
const payload: LicencePayload = {
  product: "templates",
  customer: "Café Léon",
  vat: "BE0123456749",
  made: "2027-01-01",
  until: "2028-01-31",
};
const code = signLicence(payload, keys.privatePem);
// Wednesday 1 July 2027, midday in Belgium.
const NOW = Date.parse("2027-07-01T10:00:00Z");

describe("the key pair", () => {
  it("is 32 public bytes as base64, read back as the same key, and anything else is refused with a sentence", () => {
    expect(Buffer.from(keys.publicText, "base64")).toHaveLength(32);
    expect(licencePublicKeyText(publicKey!)).toBe(keys.publicText);
    expect(licencePublicKey("")).toBeNull();
    expect(licencePublicKey(undefined)).toBeNull();
    for (const bad of ["abc", "not base64 at all", Buffer.alloc(31).toString("base64"), keys.privatePem])
      expect(() => licencePublicKey(bad), bad).toThrow(/TEMPLATES_LICENCE_PUBLIC_KEY must be the public key/);
  });
});

describe("a code", () => {
  it("starts with FCTP1, reads back to its payload, and checks out under the public key", () => {
    expect(code.startsWith("FCTP1.")).toBe(true);
    expect(code.split(".")).toHaveLength(3);
    expect(licencePayloadOf(code)).toEqual(payload);
    expect(readLicence(code, publicKey)).toEqual(payload);
    expect(readLicence(`  ${code}\n`, publicKey)).toEqual(payload);
  });
  it("is refused when a byte changed, under another key, or without a key", () => {
    const [prefix, body, signature] = code.split(".") as [string, string, string];
    const other = signLicence({ ...payload, customer: "Someone else" }, keys.privatePem).split(".")[1]!;
    for (const tampered of [
      `${prefix}.${other}.${signature}`,
      // A byte of the signature changed for sure: the last two characters replaced by "AA" left a signature whose last byte
      // was already zero as it was, one run in 256.
      `${prefix}.${body}.${signature.slice(0, 10)}${signature[10] === "A" ? "B" : "A"}${signature.slice(11)}`,
      `FCTP2.${body}.${signature}`,
      body,
      "",
    ])
      expect(() => readLicence(tampered, publicKey), tampered.slice(0, 20)).toThrow(InputError);
    expect(() => readLicence(code, licencePublicKey(makeLicenceKeys().publicText))).toThrow(/not a licence code/);
    expect(() => readLicence(code, null)).toThrow(/no public key/);
    expect(() => readLicence(42, publicKey)).toThrow(/Type the licence code/);
  });
  it("refuses to sign a payload that is not complete, and normalises the VAT number", () => {
    expect(() => signLicence({ ...payload, customer: "" }, keys.privatePem)).toThrow(/not complete/);
    expect(() => signLicence({ ...payload, until: "soon" }, keys.privatePem)).toThrow(/not complete/);
    expect(() => signLicence({ ...payload, vat: "be 0123.456.749" }, keys.privatePem)).toThrow(/not complete/);
    expect(licenceVat("be 0123.456.749")).toBe("BE0123456749");
    expect(licenceVat("  ")).toBeNull();
    expect(licenceVat(null)).toBeNull();
    const anyBusiness = signLicence({ ...payload, vat: null, until: null }, keys.privatePem);
    expect(readLicence(anyBusiness, publicKey)).toEqual({ ...payload, vat: null, until: null });
  });
  it("says where it stands today, on the Belgian day", () => {
    expect(licenceDay(Date.parse("2027-07-01T22:30:00Z"))).toBe("2027-07-02");
    expect(licenceState(payload, NOW)).toEqual({ ...payload, ended: false, daysLeft: 214 });
    expect(licenceState({ ...payload, until: "2027-07-01" }, NOW)).toEqual({ ...payload, until: "2027-07-01", ended: false, daysLeft: 0 });
    expect(licenceState({ ...payload, until: "2027-06-30" }, NOW)).toEqual({ ...payload, until: "2027-06-30", ended: true, daysLeft: 0 });
    expect(licenceState({ ...payload, until: null }, NOW)).toEqual({ ...payload, until: null, ended: false, daysLeft: null });
  });
});

for (const target of TARGETS) {
  describe(`the code a business entered on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"])
        await admin.kysely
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
    }, 60_000);
    afterAll(async () => {
      await close();
    });

    it("is kept per business and taken away again", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await getLicence(s)).toBeNull();
        await setLicence(s, code, 10);
        expect(await getLicence(s)).toBe(code);
      });
      await withCompany(db, "b", async (s) => expect(await getLicence(s)).toBeNull());
      await withCompany(db, "a", async (s) => {
        await setLicence(s, null);
        expect(await getLicence(s)).toBeNull();
      });
    });

    it("switches the template editor off once its end day has passed, and leaves the other parts alone", async () => {
      await withCompany(db, "a", async (s) => {
        expect((await getCompanyApps(s, "kitchen", NOW)).templates).toBe(false);
        await setCompanyApps(s, { templates: true });
        expect((await getCompanyApps(s, "kitchen", NOW)).templates).toBe(true);
        await setLicence(s, code);
        expect((await getCompanyApps(s, "kitchen", NOW)).templates).toBe(true);
        // The day after the last day.
        expect((await getCompanyApps(s, "kitchen", Date.parse("2028-02-01T10:00:00Z"))).templates).toBe(false);
        expect((await getCompanyApps(s, "kitchen", Date.parse("2028-02-01T10:00:00Z"))).kitchen).toBe(true);
        // A code that no longer reads as one says nothing.
        await s.updateTable("company_settings").set({ value: "FCTP1.broken" }).where("key", "=", LICENCE_SETTING).execute();
        expect((await getCompanyApps(s, "kitchen", Date.parse("2028-02-01T10:00:00Z"))).templates).toBe(true);
      });
    });
  });
}
