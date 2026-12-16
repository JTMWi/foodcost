import { InputError, type CompanyScope } from "@foodcost/db";

/** A picture or a short video that goes with a task (ADR 0022). */
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
export const MAX_MEDIA_PER_TASK = 10;

export interface MediaView {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: "picture" | "video";
}

const has = (b: Uint8Array, at: number, bytes: number[]) => bytes.every((x, i) => b[at + i] === x);
const text = (b: Uint8Array, from: number, to: number) => Buffer.from(b.subarray(from, to)).toString("latin1");

/** What a file is, from its first bytes: JPEG, PNG, WebP, GIF, MP4/MOV or WebM. Null for anything else. */
export function sniffMedia(b: Uint8Array): { mime: string; ext: string; kind: "picture" | "video" } | null {
  if (has(b, 0, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg", kind: "picture" };
  if (has(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png", kind: "picture" };
  if (text(b, 0, 4) === "RIFF" && text(b, 8, 12) === "WEBP") return { mime: "image/webp", ext: "webp", kind: "picture" };
  if (text(b, 0, 4) === "GIF8") return { mime: "image/gif", ext: "gif", kind: "picture" };
  if (text(b, 4, 8) === "ftyp") {
    const brand = text(b, 8, 12);
    return brand === "qt  " ? { mime: "video/quicktime", ext: "mov", kind: "video" } : { mime: "video/mp4", ext: "mp4", kind: "video" };
  }
  if (has(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) return { mime: "video/webm", ext: "webm", kind: "video" };
  return null;
}

const viewOf = (r: { id: string; name: string; mime: string; size: number }): MediaView => ({
  id: r.id,
  name: r.name,
  mime: r.mime,
  size: r.size,
  kind: r.mime.startsWith("video/") ? "video" : "picture",
});

export async function mediaOf(scope: CompanyScope, taskIds: string[]): Promise<Map<string, MediaView[]>> {
  const out = new Map<string, MediaView[]>();
  if (taskIds.length === 0) return out;
  const rows = await scope
    .selectFrom("task_media")
    .select(["id", "task_id", "name", "mime", "size"])
    .where("task_id", "in", taskIds)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  for (const r of rows) out.set(r.task_id, [...(out.get(r.task_id) ?? []), viewOf(r)]);
  return out;
}

/** Adds a picture or video to a task. Not through the change history: the bytes stay out of it. */
export async function putMedia(
  scope: CompanyScope,
  input: { taskId: string; name: string; bytes: Uint8Array },
  now = Date.now(),
): Promise<MediaView> {
  const task = await scope.selectFrom("tasks").select("id").where("id", "=", input.taskId).executeTakeFirst();
  if (!task) throw new InputError("That task isn't in the list any more.", "id");
  if (input.bytes.length === 0) throw new InputError("That file is empty.", "file");
  const kind = sniffMedia(input.bytes);
  if (!kind) throw new InputError("Add a picture (JPG, PNG, WebP or GIF) or a short video (MP4, MOV or WebM).", "file");
  const limit = kind.kind === "video" ? MAX_VIDEO_BYTES : MAX_PICTURE_BYTES;
  if (input.bytes.length > limit)
    throw new InputError(
      kind.kind === "video"
        ? "That video is larger than 20 MB. Cut it shorter or save it smaller."
        : "That picture is larger than 5 MB. Save it smaller.",
      "file",
    );
  const held = await scope.selectFrom("task_media").select("id").where("task_id", "=", input.taskId).execute();
  if (held.length >= MAX_MEDIA_PER_TASK)
    throw new InputError(`A task can have ${MAX_MEDIA_PER_TASK} pictures and videos. Take one off first.`, "file", {
      key: "A task can have {{MAX_MEDIA_PER_TASK}} pictures and videos. Take one off first.",
      values: { MAX_MEDIA_PER_TASK },
    });
  const base =
    input.name
      .replace(/^.*[\\/]/, "")
      .replace(/\.[A-Za-z0-9]{1,5}$/, "")
      .replace(/[^\p{L}\p{N} ._()-]/gu, "")
      .trim()
      .slice(0, 80) || (kind.kind === "video" ? "video" : "picture");
  const id = crypto.randomUUID();
  const name = `${base}.${kind.ext}`;
  await scope
    .insertInto("task_media", {
      id,
      task_id: input.taskId,
      name,
      mime: kind.mime,
      size: input.bytes.length,
      data: input.bytes,
      created_at: now,
    })
    .execute();
  return viewOf({ id, name, mime: kind.mime, size: input.bytes.length });
}

export async function readMedia(
  scope: CompanyScope,
  id: string,
): Promise<{ task_id: string; name: string; mime: string; bytes: Uint8Array }> {
  const row = await scope.selectFrom("task_media").selectAll().where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That picture or video isn't there any more.", "id");
  return { task_id: row.task_id, name: row.name, mime: row.mime, bytes: row.data };
}

export async function removeMedia(scope: CompanyScope, id: string): Promise<void> {
  await scope.deleteFrom("task_media").where("id", "=", id).execute();
}
