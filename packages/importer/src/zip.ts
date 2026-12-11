import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

/**
 * A small zip reader and writer with no dependencies: Excel workbooks are zips,
 * and so are backups. Reading accepts ordinary zips (stored or deflated
 * entries, no encryption, no zip64). Ported from legacy/zipfile.js.
 */
export interface ZipEntry {
  name: string;
  data: Buffer;
}

const MAX_ENTRY = 64 * 1024 * 1024;
const MAX_TOTAL = 128 * 1024 * 1024;
const MAX_ENTRIES = 20_000;
const dosTime = (d: Date) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d: Date) => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

export function writeZip(entries: ZipEntry[], now = new Date()): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let off = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const def = deflateRawSync(e.data, { level: 6 });
    const crc = crc32(e.data) >>> 0;
    if (def.length >= 0xffffffff || e.data.length >= 0xffffffff) throw new Error("That file is too large for a zip.");
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(dosTime(now), 10);
    lh.writeUInt16LE(dosDate(now), 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(def.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime(now), 12);
    ch.writeUInt16LE(dosDate(now), 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(def.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(off, 42);
    parts.push(lh, name, def);
    central.push(ch, name);
    off += 30 + name.length + def.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

/**
 * Every entry, unpacked. Refuses an entry over 64 MB unpacked (or `maxEntry`)
 * and more than 128 MB in all (or `maxTotal`), so a small file can't expand
 * without limit: many entries can point at the same packed data.
 */
export function readZip(input: Uint8Array, opts: { maxEntry?: number; maxTotal?: number } = {}): ZipEntry[] {
  const max = opts.maxEntry ?? MAX_ENTRY;
  let left = opts.maxTotal ?? MAX_TOTAL;
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length < 22) throw new Error("not a zip file");
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      e = i;
      break;
    }
  if (e < 0) throw new Error("not a zip file");
  const n = buf.readUInt16LE(e + 10);
  if (n > MAX_ENTRIES) throw new Error("too many files inside the zip");
  let p = buf.readUInt32LE(e + 16);
  const out: ZipEntry[] = [];
  for (let k = 0; k < n; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("damaged zip");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const cs = buf.readUInt32LE(p + 20);
    const us = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28);
    const xl = buf.readUInt16LE(p + 30);
    const cl = buf.readUInt16LE(p + 32);
    const lo = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nl);
    p += 46 + nl + xl + cl;
    if (flags & 1) throw new Error("encrypted zip");
    if (us > max) throw new Error("a file inside the zip is too large");
    if (us > left) throw new Error("the zip unpacks to too much data");
    if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== 0x04034b50) throw new Error("damaged zip");
    const ds = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    const raw = buf.subarray(ds, ds + cs);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw, { maxOutputLength: Math.min(max, left) }) : null;
    if (!data) throw new Error("unsupported zip method");
    left -= data.length;
    if (crc32(data) >>> 0 !== crc) throw new Error("zip checksum mismatch");
    out.push({ name, data });
  }
  return out;
}
