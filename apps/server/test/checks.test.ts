import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { appOfPath } from "../src/app-routes.ts";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * The routes of the checks, a person's papers and the Dimona list (ADR 0020): who may do what, and that each
 * route does what its name says. The rules themselves are tested in packages/shifts. 4 January 2027 is a Monday.
 */
let alone: Install;
let noKey: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, unknown>>(r: Response) => (await r.json()) as T;
const week = "from=2027-01-04&to=2027-01-10";
const pdf = new TextEncoder().encode("%PDF-1.7\nA student contract, signed.\n%%EOF");
const upload = (i: Install, path: string, cookie: string, bytes: Uint8Array, name = "contract.pdf", length = true) =>
  i.app.request(`${BASE}/api/kitchen${path}`, {
    method: "PUT",
    headers: {
      cookie,
      origin: BASE,
      "x-file-name": encodeURIComponent(name),
      ...(length ? { "content-length": String(bytes.length) } : {}),
    },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
const logged = async (i: Install, kind: string) =>
  (await i.db.kysely.selectFrom("security_events").select(["kind", "detail"]).where("kind", "=", kind).execute()).map(
    (e) => JSON.parse(e.detail ?? "null") as unknown,
  );

beforeAll(async () => {
  alone = await install("shifts", undefined, sealerFromKey(Buffer.alloc(32, 7).toString("base64")));
  noKey = await install("shifts");
  const { call, owner } = alone;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.ann = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Ann" }))).id;
  ids.bob = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Bob" }))).id;
  expect((await call(`/people/${ids.ann}/contracts`, owner, "POST", { kind: "student", startsOn: "2026-09-01" })).status).toBe(201);
  expect((await call(`/people/${ids.bob}/contracts`, owner, "POST", { kind: "extra", startsOn: "2026-01-01" })).status).toBe(201);
  ids.noKeyAnn = (await json<{ id: string }>(await noKey.call("/people", noKey.owner, "POST", { name: "Ann" }))).id;
}, 60_000);
afterAll(async () => {
  await alone.db.close();
  await noKey.db.close();
});

describe("the check routes", () => {
  it("belong to shift planning", () => {
    for (const p of [
      "/roster/checks",
      "/roster/counters",
      "/dimona",
      "/dimona/filed",
      "/people/1/documents",
      "/people/1/documents/2/file",
      "/shifts/1/override",
    ])
      expect(appOfPath(p), p).toBe("shifts");
  });

  it("give ordinary staff none of it, a viewer the findings only, a manager no papers and no override", async () => {
    const { call, cook, viewer, manager } = alone;
    const planners = [`/roster/counters`, "/roster/reminders", `/roster/late?${week}`, `/dimona?${week}`];
    const papers = [
      `/people/${ids.ann}/documents`,
      `/people/${ids.ann}/documents/x/file`,
      `/people/${ids.ann}/national-number`,
      `/people/${ids.ann}/private-details`,
    ];
    for (const path of [`/roster/checks?${week}`, "/roster/rules", ...planners, ...papers])
      expect((await call(path, cook)).status, path).toBe(403);
    expect((await call(`/roster/checks?${week}`, viewer)).status).toBe(200);
    expect((await call("/roster/rules", viewer)).status).toBe(200);
    for (const path of [...planners, ...papers]) expect((await call(path, viewer)).status, path).toBe(403);
    for (const path of planners) expect((await call(path, manager)).status, path).toBe(200);
    for (const path of papers) expect((await call(path, manager)).status, path).toBe(403);
    expect((await call(`/people/${ids.ann}/documents`, manager, "POST", { kind: "contract", from: "2027-01-01" })).status).toBe(403);
    expect((await call(`/people/${ids.ann}/student-year`, manager, "PUT", { year: 2027, hoursElsewhere: 5 })).status).toBe(403);
    expect((await call(`/people/${ids.ann}/national-number`, manager, "PUT", { nationalNumber: "85.07.30-033.28" })).status).toBe(403);
    expect((await upload(alone, `/people/${ids.ann}/documents/x/file`, manager, pdf)).status).toBe(403);
    expect((await call("/shifts/x/override", manager, "POST", { reason: "Because I say so" })).status).toBe(403);
    expect((await call("/shifts/x/override", manager, "DELETE")).status).toBe(403);
    expect((await call("/dimona/filed", viewer, "POST", { key: "x" })).status).toBe(403);
    expect((await call("/dimona/unfiled", viewer, "POST", { key: "x" })).status).toBe(403);
  });

  it("show the rule values with where they come from", async () => {
    const r = await json<{ country: string; rules: { id: string; value: number; source: string; doubt?: string }[] }>(
      await alone.call("/roster/rules", alone.viewer),
    );
    expect(r.country).toBe("BE");
    expect(r.rules.find((x) => x.id === "student.hoursPerYear")).toMatchObject({ value: 650 });
    expect(r.rules.some((x) => x.doubt)).toBe(true);
  });

  it("find a blocked shift, refuse the publish, and publish once an owner let it through", async () => {
    const { call, manager, owner } = alone;
    const made = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffId: ids.ann,
      day: "2027-01-05",
      start: "10:00",
      end: "14:00",
    });
    expect(made.status).toBe(201);
    ids.shift = (await json<{ shift: { id: string } }>(made)).shift.id;
    const bob = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffId: ids.bob,
      day: "2027-01-06",
      start: "18:00",
      end: "22:00",
    });
    ids.bobShift = (await json<{ shift: { id: string } }>(bob)).shift.id;
    const checks = await json<{
      checked: boolean;
      blocked: number;
      findings: { check: string; level: string; shiftId: string; message: string }[];
      overrides: unknown[];
    }>(await call(`/roster/checks?${week}&siteId=${ids.site}`, manager));
    expect(checks.checked).toBe(true);
    expect(checks.blocked).toBe(1);
    expect(checks.findings.filter((f) => f.shiftId === ids.shift).map((f) => f.check)).toEqual([
      "student_contract",
      "dimona_unfiled",
      "student_enrolment",
    ]);
    expect(checks.overrides).toEqual([]);

    const refused = await call("/roster/publish", manager, "POST", { siteId: ids.site, from: "2027-01-04", to: "2027-01-10" });
    expect(refused.status).toBe(409);
    expect((await json<{ error: string }>(refused)).error).toContain("1 shift is blocked");

    expect((await call(`/shifts/${ids.shift}/override`, owner, "POST", { reason: "no" })).status).toBe(400);
    expect((await call(`/shifts/${ids.shift}/override`, owner, "POST", { reason: 5 })).status).toBe(400);
    const let_ = await call(`/shifts/${ids.shift}/override`, owner, "POST", { reason: "Contract is signed, scan follows" });
    expect(let_.status).toBe(201);
    expect(await json(let_)).toMatchObject({
      override: { reason: "Contract is signed, scan follows", by: alone.userIds.owner, checks: ["student_contract"] },
    });
    expect(await logged(alone, "roster.override")).toEqual([{ shiftId: ids.shift, checks: "student_contract" }]);
    const after = await json<{ blocked: number; overrides: { shiftId: string }[] }>(await call(`/roster/checks?${week}`, manager));
    expect([after.blocked, after.overrides.map((o) => o.shiftId)]).toEqual([0, [ids.shift]]);

    expect((await call(`/shifts/${ids.shift}/override`, owner, "DELETE")).status).toBe(200);
    expect((await json<{ blocked: number }>(await call(`/roster/checks?${week}`, manager))).blocked).toBe(1);
    await call(`/shifts/${ids.shift}/override`, owner, "POST", { reason: "Contract is signed, scan follows" });
    const published = await call("/roster/publish", manager, "POST", { siteId: ids.site, from: "2027-01-04", to: "2027-01-10" });
    expect(published.status).toBe(200);
    expect(await json(published)).toMatchObject({ new: 2 });
  });

  it("let an owner switch a check off for the business, and on again", async () => {
    const { call, manager, owner, viewer } = alone;
    interface Rules {
      checks: { id: string; level: string; on: boolean }[];
    }
    const before = await json<Rules>(await call("/roster/rules", viewer));
    expect(before.checks.length).toBe(20);
    expect(before.checks.every((x) => x.on)).toBe(true);
    expect(before.checks.find((x) => x.id === "student_contract")).toEqual({ id: "student_contract", level: "block", on: true });
    expect((await call("/roster/checks", manager, "PUT", { off: ["student_enrolment"] })).status).toBe(403);
    expect((await call("/roster/checks", owner, "PUT", { off: ["made_up"] })).status).toBe(400);
    expect((await call("/roster/checks", owner, "PUT", { off: "all" })).status).toBe(400);
    const put = await call("/roster/checks", owner, "PUT", { off: ["student_enrolment", "dimona_unfiled"] });
    expect(put.status).toBe(200);
    expect(await json(put)).toEqual({ off: ["dimona_unfiled", "student_enrolment"] });
    expect(await logged(alone, "roster.checks_off")).toEqual([{ off: "dimona_unfiled student_enrolment" }]);
    const after = await json<Rules>(await call("/roster/rules", viewer));
    expect(after.checks.filter((x) => !x.on).map((x) => x.id)).toEqual(["student_enrolment", "dimona_unfiled"]);
    const found = await json<{ findings: { check: string; shiftId: string }[] }>(await call(`/roster/checks?${week}`, manager));
    expect(found.findings.filter((f) => f.shiftId === ids.shift).map((f) => f.check)).toEqual(["student_contract"]);
    expect((await call("/roster/checks", owner, "PUT", { off: [] })).status).toBe(200);
    expect((await json<Rules>(await call("/roster/rules", viewer))).checks.every((x) => x.on)).toBe(true);
  });

  it("keep a person's papers for owners and admins: dates, the file, a student's year", async () => {
    const { call, owner } = alone;
    const base = `/people/${ids.ann}/documents`;
    expect(await json(await call(base, owner))).toEqual({
      documents: [],
      studentYears: [],
      hasNationalNumber: false,
      hasBankAccount: false,
      hasAddress: false,
      canSeal: true,
    });
    expect((await call(base, owner, "POST", { kind: "student_contract", from: "2027-01-01" })).status).toBe(400);
    expect((await call(base, owner, "POST", { kind: ["x"] })).status).toBe(400);
    const made = await call(base, owner, "POST", { kind: "student_contract", from: "2027-01-01", to: "2027-06-30" });
    expect(made.status).toBe(201);
    const doc = (await json<{ document: { id: string }; batchId: string }>(made)).document.id;
    expect((await call(`${base}/${doc}`, owner, "PUT", { note: "signed" })).status).toBe(200);

    // The file: needs its size up front, is checked by its bytes, and comes back as it went in.
    expect((await upload(alone, `${base}/${doc}/file`, owner, pdf, "x.pdf", false)).status).toBe(411);
    const exe = await upload(alone, `${base}/${doc}/file`, owner, new TextEncoder().encode("MZ this is a program"), "contract.pdf");
    expect(exe.status).toBe(400);
    expect((await json<{ error: string }>(exe)).error).toContain("PDF");
    expect((await upload(alone, `${base}/${doc}/file`, owner, new Uint8Array(10 * 1024 * 1024 + 1))).status).toBe(413);
    const up = await upload(alone, `${base}/${doc}/file`, owner, pdf, "Ann – contract 2027.pdf");
    expect(up.status).toBe(201);
    expect(await json(up)).toMatchObject({
      document: { id: doc, note: "signed", file: { name: "Ann  contract 2027.pdf", mime: "application/pdf", size: pdf.length } },
    });
    const down = await call(`${base}/${doc}/file`, owner);
    expect(down.status).toBe(200);
    expect(down.headers.get("content-type")).toBe("application/pdf");
    expect(down.headers.get("content-disposition")).toContain("attachment");
    expect(down.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await down.arrayBuffer()).equals(Buffer.from(pdf))).toBe(true);
    expect(await logged(alone, "document.uploaded")).toEqual([{ staffId: ids.ann, documentId: doc, size: pdf.length }]);
    expect(await logged(alone, "document.downloaded")).toEqual([{ staffId: ids.ann, documentId: doc }]);
    // Not through another person's page.
    expect((await call(`/people/${ids.bob}/documents/${doc}/file`, owner)).status).toBe(400);
    expect((await call(`${base}/${doc}/file`, owner, "DELETE")).status).toBe(200);
    expect((await call(`${base}/${doc}/file`, owner)).status).toBe(400);

    expect((await call(`/people/${ids.ann}/student-year`, owner, "PUT", { year: 2027, hoursElsewhere: 640 })).status).toBe(200);
    expect((await call(`/people/${ids.ann}/student-year`, owner, "PUT", { year: 2027, hoursElsewhere: "many" })).status).toBe(400);
    const now = await json<{ documents: { kind: string }[]; studentYears: unknown[] }>(await call(base, owner));
    expect(now.studentYears).toEqual([{ year: 2027, hoursElsewhere: 640, ordinary: false }]);
    // The contract is on record now; 640 + 4 hours is near the limit.
    const found = await json<{ blocked: number; findings: { check: string; shiftId: string }[] }>(
      await call(`/roster/checks?${week}`, owner),
    );
    expect(
      found.findings
        .filter((f) => f.shiftId === ids.shift)
        .map((f) => f.check)
        .sort(),
    ).toEqual(["dimona_unfiled", "student_enrolment", "student_hours_near"]);
    const counted = await json<{ year: number; counters: { students: unknown[]; extras: unknown[] } }>(
      await call("/roster/counters?year=2027", owner),
    );
    expect(counted.counters.students).toEqual([
      { staffId: ids.ann, name: "Ann", planned: 4, elsewhere: 640, total: 644, limit: 650, ordinary: false },
    ]);
    expect(counted.counters.extras).toEqual([{ staffId: ids.bob, name: "Bob", days: 1, limit: 50 }]);

    const gone = await call(`${base}/${doc}`, owner, "DELETE");
    expect(gone.status).toBe(200);
    expect((await json<{ documents: unknown[] }>(await call(base, owner))).documents).toEqual([]);
  });

  it("keep the national number sealed, show it to who may and write that down", async () => {
    const { call, owner, db } = alone;
    const path = `/people/${ids.bob}/national-number`;
    expect((await call(path, owner, "PUT", { nationalNumber: "85.07.30-033.29" })).status).toBe(400);
    expect((await call(path, owner, "PUT", { nationalNumber: "85.07.30-033.28" })).status).toBe(200);
    const row = await db.kysely.selectFrom("staff").select("national_number_sealed").where("id", "=", ids.bob!).executeTakeFirstOrThrow();
    expect(row.national_number_sealed).not.toContain("8507");
    expect(await json(await call(path, owner))).toEqual({ nationalNumber: "85073003328" });
    expect(await logged(alone, "national_number.changed")).toEqual([{ staffId: ids.bob }]);
    expect(await logged(alone, "national_number.read")).toEqual([{ staffId: ids.bob }]);
    expect((await json<{ hasNationalNumber: boolean }>(await call(`/people/${ids.bob}/documents`, owner))).hasNationalNumber).toBe(true);
  });

  it("keep the bank account and the address sealed, show them to hr only and write that down", async () => {
    const { call, owner, manager, db } = alone;
    const base = `/people/${ids.bob}`;
    expect((await call(`${base}/bank-account`, owner, "PUT", { iban: "BE68 5390 0754 7035" })).status).toBe(400);
    expect((await call(`${base}/bank-account`, owner, "PUT", { iban: "BE68 5390 0754 7034" })).status).toBe(200);
    expect((await call(`${base}/address`, owner, "PUT", { street: "Rue 1", postalCode: "", city: "Brussels" })).status).toBe(400);
    expect((await call(`${base}/address`, owner, "PUT", { street: "Rue 1", postalCode: "1000", city: "Brussels" })).status).toBe(200);
    const row = await db.kysely
      .selectFrom("staff")
      .select(["iban_sealed", "address_sealed"])
      .where("id", "=", ids.bob!)
      .executeTakeFirstOrThrow();
    expect(row.iban_sealed).not.toContain("5390");
    expect(row.address_sealed).not.toContain("Rue");
    expect(await json(await call(`${base}/private-details`, owner))).toEqual({
      iban: "BE68539007547034",
      address: { street: "Rue 1", postalCode: "1000", city: "Brussels", country: "Belgium" },
    });
    expect(await logged(alone, "private_details.read")).toEqual([{ staffId: ids.bob }]);
    expect(await logged(alone, "bank_account.changed")).toEqual([{ staffId: ids.bob }]);
    expect(await logged(alone, "address.changed")).toEqual([{ staffId: ids.bob }]);
    const docs = await json<{ hasBankAccount: boolean; hasAddress: boolean }>(await call(`${base}/documents`, owner));
    expect([docs.hasBankAccount, docs.hasAddress]).toEqual([true, true]);
    // A manager sees none of it and changes none of it.
    expect((await call(`${base}/private-details`, manager)).status).toBe(403);
    expect((await call(`${base}/bank-account`, manager, "PUT", { iban: "BE68 5390 0754 7034" })).status).toBe(403);
    expect((await call(`${base}/address`, manager, "PUT", { street: "a", postalCode: "b", city: "c" })).status).toBe(403);
    // An empty IBAN takes it away.
    expect((await call(`${base}/bank-account`, owner, "PUT", { iban: "" })).status).toBe(200);
    expect((await json<{ iban: string | null }>(await call(`${base}/private-details`, owner))).iban).toBeNull();
  });

  it("say so on a server without a seal key instead of keeping personal data open", async () => {
    const { call, owner } = noKey;
    const base = `/people/${ids.noKeyAnn}`;
    expect((await json<{ canSeal: boolean }>(await call(`${base}/documents`, owner))).canSeal).toBe(false);
    const put = await call(`${base}/national-number`, owner, "PUT", { nationalNumber: "85.07.30-033.28" });
    expect(put.status).toBe(400);
    expect((await json<{ error: string }>(put)).error).toContain("FOODCOST_SEAL_KEY");
    const doc = (
      await json<{ document: { id: string } }>(await call(`${base}/documents`, owner, "POST", { kind: "contract", from: "2027-01-01" }))
    ).document.id;
    const up = await upload(noKey, `${base}/documents/${doc}/file`, owner, pdf);
    expect(up.status).toBe(400);
    expect((await json<{ error: string }>(up)).error).toContain("FOODCOST_SEAL_KEY");
  });

  it("list what to declare, keep what was declared, and give the file with national numbers to hr only", async () => {
    const { call, manager, owner } = alone;
    const list = await json<{ lines: { key: string; status: string; name: string }[]; missingNumbers: string[] }>(
      await call(`/dimona?${week}`, manager),
    );
    expect(list.lines.map((l) => [l.name, l.status])).toEqual([
      ["Ann", "todo"],
      ["Bob", "todo"],
    ]);
    expect(list.missingNumbers).toEqual([ids.ann]);
    const key = list.lines[1]!.key;
    expect(key).toBe(`day:${ids.bobShift}`);
    expect((await call("/dimona/filed", manager, "POST", { key: "day:none", from: "2027-01-04", to: "2027-01-10" })).status).toBe(400);
    expect((await call("/dimona/filed", manager, "POST", { key: 5 })).status).toBe(400);
    const filed = await call("/dimona/filed", manager, "POST", { key, number: "555", from: "2027-01-04", to: "2027-01-10" });
    expect(filed.status).toBe(201);
    expect(await json(filed)).toMatchObject({ line: { key, status: "filed", filed: { number: "555" } } });
    const checks = await json<{ findings: { check: string; shiftId: string }[] }>(await call(`/roster/checks?${week}`, manager));
    expect(checks.findings.filter((f) => f.shiftId === ids.bobShift)).toEqual([]);

    const asManager = await call(`/dimona?${week}&format=csv`, manager);
    expect(asManager.headers.get("content-type")).toContain("text/csv");
    const lines = (await asManager.text()).trim().split("\r\n");
    expect(lines[0]).toBe(
      "status,fileBefore,name,INSS,employerNumber,workerType,startingDate,startingTime,endingDate,endingTime,plannedHoursNumber,declarationNumber",
    );
    expect(lines[2]).toBe("filed,2027-01-06 18:00,Bob,,,EXT,2027-01-06,18:00,2027-01-06,22:00,,555");
    expect(await logged(alone, "dimona.exported")).toEqual([]);
    const asOwner = (await (await call(`/dimona?${week}&format=csv&sep=semicolon`, owner)).text()).trim().split("\r\n");
    expect(asOwner[2]).toBe("filed;2027-01-06 18:00;Bob;85073003328;;EXT;2027-01-06;18:00;2027-01-06;22:00;;555");
    expect(await logged(alone, "dimona.exported")).toEqual([{ from: "2027-01-04", to: "2027-01-10", people: 1 }]);

    expect((await call("/dimona/unfiled", manager, "POST", { key })).status).toBe(200);
    expect((await json<{ lines: { status: string }[] }>(await call(`/dimona?${week}`, manager))).lines.map((l) => l.status)).toEqual([
      "todo",
      "todo",
    ]);
  });

  it("hide the Dimona list for a business: no reminder, no Dimona check, and back again", async () => {
    const { call, manager, owner, viewer } = alone;
    interface Rules {
      checks: { id: string }[];
    }
    const ids = async () => (await json<Rules>(await call("/roster/rules", viewer))).checks.map((x) => x.id);
    const unfiled = async () =>
      (await json<{ findings: { check: string }[] }>(await call(`/roster/checks?${week}`, manager))).findings.filter(
        (f) => f.check === "dimona_unfiled",
      ).length;
    expect(await json(await call("/apps", viewer))).toMatchObject({ dimona: true });
    expect(await ids()).toContain("dimona_unfiled");
    const shown = await unfiled();
    expect((await call("/apps", manager, "PUT", { dimona: false })).status).toBe(403);
    expect((await call("/apps", owner, "PUT", { dimona: "no" })).status).toBe(400);
    expect(await json(await call("/apps", owner, "PUT", { dimona: false }))).toMatchObject({ shifts: true, dimona: false });
    expect(await logged(alone, "apps.changed")).toContainEqual({ dimona: false });
    expect(await ids()).not.toContain("dimona_unfiled");
    expect(await unfiled()).toBe(0);
    expect(await json(await call("/roster/reminders", manager))).toMatchObject({ reminders: { dimona: [] } });
    // Hidden, not closed: the list still answers, and nothing that was marked is gone.
    expect((await call(`/dimona?${week}`, manager)).status).toBe(200);
    expect(await json(await call("/apps", owner, "PUT", { dimona: true }))).toMatchObject({ dimona: true });
    expect(await ids()).toContain("dimona_unfiled");
    expect(await unfiled()).toBe(shown);
  });

  it("answer the reminders and what was told late", async () => {
    const { call, manager } = alone;
    expect(await json(await call("/roster/reminders", manager))).toMatchObject({ reminders: { dimona: [], flexiOk: [], expiring: [] } });
    expect(await json(await call(`/roster/late?${week}`, manager))).toEqual({ late: [] });
  });

  it("keep papers and national numbers out of reach of an API token", async () => {
    const { APP_ONLY } = await import("../src/api-v1.ts");
    for (const p of ["/people/1/documents/2/file", "/people/1/national-number"]) expect(APP_ONLY.test(p), p).toBe(true);
    for (const p of ["/people/1/documents", "/people", "/roster/checks"]) expect(APP_ONLY.test(p), p).toBe(false);
  });
});
