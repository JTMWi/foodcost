import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, undoBatch, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addDocument,
  listDocuments,
  MAX_FILE_BYTES,
  putDocumentFile,
  readDocumentFile,
  removeDocument,
  removeDocumentFile,
  setStudentYear,
  sniffDocument,
  studentYears,
  updateDocument,
} from "../src/index.ts";
import { ctx, lastBatch, world } from "./setup.ts";

const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const pdf = new TextEncoder().encode("%PDF-1.7\nA student contract, signed.\n%%EOF");
const zip = (inside: string) => new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode(`..........${inside}`)]);

describe("what a file is, from its bytes", () => {
  it("knows PDF, Word, OpenDocument and scans, whatever the name says", () => {
    expect(sniffDocument(pdf)?.ext).toBe("pdf");
    expect(sniffDocument(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))?.ext).toBe("png");
    expect(sniffDocument(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(sniffDocument(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))?.ext).toBe("doc");
    expect(sniffDocument(zip("[Content_Types].xml"))?.ext).toBe("docx");
    expect(sniffDocument(zip("mimetypeapplication/vnd.oasis.opendocument.text"))?.ext).toBe("odt");
  });
  it("refuses anything else", () => {
    expect(sniffDocument(zip("evil.exe"))).toBeNull();
    expect(sniffDocument(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(sniffDocument(new Uint8Array([0x4d, 0x5a, 0x90]))).toBeNull();
    expect(sniffDocument(new Uint8Array())).toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`documents on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    let doc = "";

    it("keeps a document with its dates and fills a quarter in", async () => {
      await a(async (s) => {
        const made = await addDocument(s, ctx(), "ann-a", {
          kind: "student_contract",
          from: "2027-01-01",
          to: "2027-06-30",
          note: " signed 2 Jan ",
        });
        doc = made.id;
        expect(made).toEqual({
          id: doc,
          staffId: "ann-a",
          kind: "student_contract",
          from: "2027-01-01",
          to: "2027-06-30",
          note: "signed 2 Jan",
          file: null,
        });
        const ok = await addDocument(s, ctx(), "ann-a", { kind: "flexi_ok", quarter: "2027-Q2" });
        expect([ok.from, ok.to]).toEqual(["2027-04-01", "2027-06-30"]);
        expect((await listDocuments(s, "ann-a")).map((d) => d.kind).sort()).toEqual(["flexi_ok", "student_contract"]);
        expect(await listDocuments(s, "bob-a")).toEqual([]);
      });
    });

    it("says what is wrong with a document it can't keep", async () => {
      await a(async (s) => {
        const no = async (input: object, field: string, staff = "ann-a") => {
          const e = await addDocument(s, ctx(), staff, input).catch((x: unknown) => x);
          expect(e, JSON.stringify(input)).toBeInstanceOf(InputError);
          expect((e as InputError).field, JSON.stringify(input)).toBe(field);
        };
        await no({ kind: "passport", from: "2027-01-01" }, "kind");
        await no({ kind: "contract" }, "from");
        await no({ kind: "contract", from: "2027-02-01", to: "2027-01-01" }, "to");
        await no({ kind: "student_contract", from: "2027-01-01" }, "to");
        await no({ kind: "flexi_ok", from: "2027-01-01" }, "to");
        await no({ kind: "flexi_ok", quarter: "Q1 2027" }, "quarter");
        await no({ kind: "contract", from: "2027-01-01", note: 5 }, "note");
        await no({ kind: "contract", from: "2027-01-01" }, "staffId", "nobody");
      });
    });

    it("changes a document, and Undo brings the old dates back", async () => {
      await a(async (s) => {
        const changed = await updateDocument(s, ctx(), "ann-a", doc, { to: "2027-08-31" });
        expect([changed.from, changed.to, changed.note]).toEqual(["2027-01-01", "2027-08-31", "signed 2 Jan"]);
        await undoBatch(s, { userId: "u1", source: "app", batchId: "undo-doc" }, lastBatch());
        expect((await listDocuments(s, "ann-a")).find((d) => d.id === doc)!.to).toBe("2027-06-30");
        // Not through another person's page.
        await expect(updateDocument(s, ctx(), "bob-a", doc, { to: "2027-08-31" })).rejects.toBeInstanceOf(InputError);
      });
    });

    it("keeps an uploaded paper sealed and gives it back as it came", async () => {
      await a(async (s) => {
        const view = await putDocumentFile(
          s,
          sealer,
          { staffId: "ann-a", documentId: doc, name: "C:\\scans\\Ann contract <final>.exe", bytes: pdf, userId: "u1" },
          5,
        );
        expect(view.file).toMatchObject({ name: "Ann contract final.pdf", mime: "application/pdf", size: pdf.length });
        const stored = await s
          .selectFrom("staff_files")
          .select(["data", "created_by"])
          .where("document_id", "=", doc)
          .executeTakeFirstOrThrow();
        expect(stored.created_by).toBe("u1");
        expect(Buffer.from(stored.data as Uint8Array).includes(Buffer.from("student contract"))).toBe(false);
        const back = await readDocumentFile(s, sealer, "ann-a", doc);
        expect(back.name).toBe("Ann contract final.pdf");
        expect(Buffer.from(back.bytes).equals(Buffer.from(pdf))).toBe(true);
        // A new upload takes the place of the old one.
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
        expect(
          (await putDocumentFile(s, sealer, { staffId: "ann-a", documentId: doc, name: "", bytes: png, userId: null })).file!.name,
        ).toBe("document.png");
        expect((await s.selectFrom("staff_files").select("id").execute()).length).toBe(1);
      });
    });

    it("refuses a file it should not keep, and says why", async () => {
      await a(async (s) => {
        const put = (bytes: Uint8Array, staffId = "ann-a", key: typeof sealer | null = sealer) =>
          putDocumentFile(s, key, { staffId, documentId: doc, name: "x.pdf", bytes, userId: "u1" }).catch(
            (e: unknown) => (e as Error).message,
          );
        expect(await put(new Uint8Array())).toContain("empty");
        expect(await put(new TextEncoder().encode("MZ not a document"))).toContain("PDF");
        const big = new Uint8Array(MAX_FILE_BYTES + 1);
        big.set(pdf);
        expect(await put(big)).toContain("10 MB");
        expect(await put(pdf, "ann-a", null)).toContain("FOODCOST_SEAL_KEY");
        expect(await put(pdf, "bob-a")).not.toContain("PDF");
        // Another key can't open it, and says so instead of handing out noise.
        const other = sealerFromKey(Buffer.alloc(32, 9).toString("base64"));
        await expect(readDocumentFile(s, other, "ann-a", doc)).rejects.toThrow(/another key/);
        await expect(readDocumentFile(s, null, "ann-a", doc)).rejects.toThrow(/FOODCOST_SEAL_KEY/);
      });
    });

    it("keeps another business out", async () => {
      await withCompany(db, "b", async (s) => {
        expect(await listDocuments(s)).toEqual([]);
        await expect(readDocumentFile(s, sealer, "ann-a", doc)).rejects.toBeInstanceOf(InputError);
        await expect(
          putDocumentFile(s, sealer, { staffId: "ann-b", documentId: doc, name: "x", bytes: pdf, userId: null }),
        ).rejects.toBeInstanceOf(InputError);
      });
    });

    it("takes the paper away, then the document with it", async () => {
      await a(async (s) => {
        expect((await removeDocumentFile(s, "ann-a", doc)).file).toBeNull();
        await expect(readDocumentFile(s, sealer, "ann-a", doc)).rejects.toThrow(/no uploaded paper/);
        await putDocumentFile(s, sealer, { staffId: "ann-a", documentId: doc, name: "again.pdf", bytes: pdf, userId: "u1" });
        await removeDocument(s, ctx(), "ann-a", doc);
        expect((await listDocuments(s, "ann-a")).map((d) => d.kind)).toEqual(["flexi_ok"]);
        expect(await s.selectFrom("staff_files").select("id").execute()).toEqual([]);
      });
    });

    it("keeps a student's hours elsewhere per year", async () => {
      await a(async (s) => {
        expect(await setStudentYear(s, ctx(), "bob-a", { year: 2027, hoursElsewhere: 120 })).toEqual({
          year: 2027,
          hoursElsewhere: 120,
          ordinary: false,
        });
        // One field at a time: the other stays.
        expect(await setStudentYear(s, ctx(), "bob-a", { year: 2027, ordinary: true })).toEqual({
          year: 2027,
          hoursElsewhere: 120,
          ordinary: true,
        });
        await setStudentYear(s, ctx(), "bob-a", { year: 2026, hoursElsewhere: 475 });
        expect(await studentYears(s, "bob-a")).toEqual([
          { staffId: "bob-a", year: 2027, hoursElsewhere: 120, ordinary: true },
          { staffId: "bob-a", year: 2026, hoursElsewhere: 475, ordinary: false },
        ]);
        await expect(setStudentYear(s, ctx(), "bob-a", { year: 27, hoursElsewhere: 1 })).rejects.toMatchObject({ field: "year" });
        await expect(setStudentYear(s, ctx(), "bob-a", { year: 2027, hoursElsewhere: 1.5 })).rejects.toMatchObject({
          field: "hoursElsewhere",
        });
        await expect(setStudentYear(s, ctx(), "bob-a", { year: 2027, hoursElsewhere: -1 })).rejects.toMatchObject({
          field: "hoursElsewhere",
        });
      });
    });
  });
}
