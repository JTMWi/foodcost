import { constants, deflateRawSync, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { isPrivateIp, parsePdf, PdfTooHeavyError, readZip, writeZip } from "../src/index.ts";

/** A zip whose central directory lists the same packed entry `copies` times (an overlapping "zip bomb"). */
function overlapping(data: Buffer, copies: number): Buffer {
  const one = writeZip([{ name: "a.bin", data }]);
  const end = one.length - 22;
  const cdAt = one.readUInt32LE(end + 16);
  const entry = one.subarray(cdAt, end);
  const cd = Buffer.concat(Array.from({ length: copies }, () => entry));
  const eocd = Buffer.from(one.subarray(end));
  eocd.writeUInt16LE(copies, 8);
  eocd.writeUInt16LE(copies, 10);
  eocd.writeUInt32LE(cd.length, 12);
  return Buffer.concat([one.subarray(0, cdAt), cd, eocd]);
}

describe("unpacking limits", () => {
  it("refuses a zip that unpacks to too much in all, even with every entry under the entry limit", () => {
    const bomb = overlapping(Buffer.alloc(8 * 1024 * 1024), 40);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(() => readZip(bomb)).toThrow(/too much data/);
    expect(readZip(overlapping(Buffer.alloc(1024), 3), { maxTotal: 4096 })).toHaveLength(3);
    expect(() => readZip(overlapping(Buffer.alloc(1024), 5), { maxTotal: 4096 })).toThrow(/too much data/);
  });

  /** A one-page PDF whose page text is `content`, already packed. */
  const pdfWith = (content: Buffer) =>
    Buffer.concat([
      Buffer.from(
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
          "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
          "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n" +
          "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n" +
          `4 0 obj\n<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`,
      ),
      content,
      Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF"),
    ]);

  it("reads a small PDF made by hand, so the next test fails for the right reason", async () => {
    const pdf = pdfWith(deflateSync(Buffer.from("BT /F1 12 Tf 40 800 Td (Flour 25 kg  2  12.50  25.00) Tj ET")));
    expect((await parsePdf(pdf)).lines.join(" ")).toContain("Flour 25 kg");
  });

  it("stops reading a PDF that unpacks to far more than it is, and the server keeps running", async () => {
    // 4 GB of page text in a file of about 4 MB: the same packed block of spaces, again and again.
    const block = deflateRawSync(Buffer.alloc(64 * 1024 * 1024, 0x20), { finishFlush: constants.Z_FULL_FLUSH });
    const bomb = pdfWith(
      Buffer.concat([Buffer.from([0x78, 0x9c]), ...Array.from({ length: 64 }, () => block), deflateRawSync(Buffer.alloc(0))]),
    );
    expect(bomb.length).toBeLessThan(8 * 1024 * 1024);
    const before = process.memoryUsage().rss;
    const started = Date.now();
    const stopped = await parsePdf(bomb, { ms: 50_000, growBytes: 300 * 1024 * 1024 }).catch((e: unknown) => e);
    expect(stopped).toBeInstanceOf(PdfTooHeavyError);
    // The memory watch, or the reading thread running out by itself: either way not the clock. The clock is
    // set well beyond what a slow shared runner needs to fill 300 MB, which once ran out first at 20 s.
    expect(["memory", "ended"]).toContain((stopped as PdfTooHeavyError).why);
    expect(Date.now() - started).toBeLessThan(55_000);
    // Stopped long before the 4 GB were unpacked.
    expect(process.memoryUsage().rss - before).toBeLessThan(1024 * 1024 * 1024);
  }, 120_000);

  it("gives up on a PDF that takes too long", async () => {
    const pdf = pdfWith(deflateSync(Buffer.from("BT /F1 12 Tf 40 800 Td (Flour) Tj ET")));
    await expect(parsePdf(pdf, { ms: 1 })).rejects.toMatchObject({ why: "time" });
  });
});

describe("private addresses", () => {
  it("sees IPv4 addresses hidden inside IPv6 forms", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "::1",
      "::",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:7f00:1",
      "::ffff:0a00:0001",
      "::7f00:1",
      "64:ff9b::7f00:1",
      "64:ff9b::a9fe:a9fe",
      "2002:7f00:1::",
      "2002:c0a8:0101::1",
      "fd00::1",
      "fe80::1",
      "ff02::1",
      "100::1",
      "2001:db8::1",
      "::ffff:0:7f00:1",
      "0.1.2.3",
      "198.18.0.1",
      "192.0.0.8",
    ])
      expect(isPrivateIp(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2a00:1450:4001::200e", "::ffff:8.8.8.8", "64:ff9b::808:808"])
      expect(isPrivateIp(ip), ip).toBe(false);
  });
});
