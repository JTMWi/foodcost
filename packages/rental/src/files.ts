import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * Photos on a booking or on damage (ADR 0044, phase 3). The type is read from the bytes, never from a name or what the browser says;
 * only png, jpeg and webp are kept. A photo is never shown in a list that anyone may read: whoever may read a booking opens it by id.
 */
export const FILE_MAX_BYTES = 5 * 1024 * 1024;
export const FILES_PER_BOOKING_MAX = 80;
export type FileMime = "image/png" | "image/jpeg" | "image/webp";

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function sniffImage(b: Uint8Array): FileMime | null {
  if (b.length <= 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "image/png";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "image/webp";
  return null;
}

export interface FileInfo {
  id: string;
  damageId: string | null;
  phase: "out" | "back" | null;
  size: number;
  createdAt: number;
}

export async function addFile(
  scope: CompanyScope,
  input: { bookingId: string; damageId?: string | null; phase?: "out" | "back" | null; bytes: Uint8Array },
  by: { userId: string | null },
  now = Date.now(),
): Promise<string> {
  if (input.bytes.length > FILE_MAX_BYTES) throw new InputError("That picture is too large. Use one under 5 MB.");
  const mime = sniffImage(input.bytes);
  if (!mime) throw new InputError("Use a PNG, JPEG or WebP picture.");
  const booking = await scope.selectFrom("rental_bookings").select("id").where("id", "=", input.bookingId).executeTakeFirst();
  if (!booking) throw new InputError("That booking is gone.");
  if (input.damageId) {
    const d = await scope.selectFrom("rental_damage").select("id").where("id", "=", input.damageId).executeTakeFirst();
    if (!d) throw new InputError("That damage note is gone.");
  }
  const n = await scope
    .selectFrom("rental_files")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("booking_id", "=", input.bookingId)
    .executeTakeFirst();
  if (Number(n?.n ?? 0) >= FILES_PER_BOOKING_MAX) throw new InputError(`A booking can have up to ${FILES_PER_BOOKING_MAX} pictures.`);
  const id = crypto.randomUUID();
  await scope
    .insertInto("rental_files", {
      id,
      booking_id: input.bookingId,
      damage_id: input.damageId ?? null,
      phase: input.phase ?? null,
      mime,
      size: input.bytes.length,
      data: input.bytes,
      created_by: by.userId,
      created_at: now,
    })
    .execute();
  return id;
}

export async function getFile(scope: CompanyScope, id: string): Promise<{ mime: FileMime; bytes: Uint8Array }> {
  const r = await scope.selectFrom("rental_files").select(["mime", "data"]).where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That picture is gone.");
  return { mime: r.mime as FileMime, bytes: new Uint8Array(r.data) };
}

export async function listFiles(scope: CompanyScope, bookingId: string): Promise<FileInfo[]> {
  const rows = await scope
    .selectFrom("rental_files")
    .select(["id", "damage_id", "phase", "size", "created_at"])
    .where("booking_id", "=", bookingId)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  return rows.map((r) => ({ id: r.id, damageId: r.damage_id, phase: r.phase, size: Number(r.size), createdAt: Number(r.created_at) }));
}

export async function removeFile(scope: CompanyScope, id: string): Promise<void> {
  const r = await scope.selectFrom("rental_files").select("id").where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That picture is gone.");
  await scope.deleteFrom("rental_files").where("id", "=", id).execute();
}
