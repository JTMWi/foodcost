import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { isPrivateIp, parsePdf, readZip, writeZip } from "../src/index.ts";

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

  it("stops unpacking a PDF's streams once they add up to the limit", () => {
    const parts = ["%PDF-1.4\n"];
    const zeros = deflateSync(Buffer.alloc(32 * 1024 * 1024));
    const bin: Buffer[] = [];
    // Object streams are unpacked before the pages, so these three come first.
    for (let i = 1; i <= 3; i++)
      bin.push(
        Buffer.from(`${i} 0 obj\n<< /Type /ObjStm /N 0 /First 0 /Length ${zeros.length} /Filter /FlateDecode >>\nstream\n`),
        zeros,
        Buffer.from("\nendstream\nendobj\n"),
      );
    const text = deflateSync(Buffer.from("BT /F1 12 Tf 10 10 Td (Flour 25kg 12.50) Tj ET"));
    bin.push(
      Buffer.from(`4 0 obj\n<< /Length ${text.length} /Filter /FlateDecode >>\nstream\n`),
      text,
      Buffer.from("\nendstream\nendobj\n"),
    );
    bin.push(Buffer.from("5 0 obj\n<< /Type /Page /Contents 4 0 R >>\nendobj\n"));
    const pdf = Buffer.concat([Buffer.from(parts.join("")), ...bin, Buffer.from("trailer\n<< >>\n%%EOF")]);
    // Three 32 MB streams use up the 96 MB, so the small text stream is no longer unpacked.
    expect(parsePdf(pdf).lines.join(" ")).not.toContain("Flour");
    const small = Buffer.concat([Buffer.from("%PDF-1.4\n"), ...bin.slice(9), Buffer.from("trailer\n<< >>\n%%EOF")]);
    expect(parsePdf(small).lines.join(" ")).toContain("Flour");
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
