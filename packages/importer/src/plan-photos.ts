import { askAnthropic, anthropicError, type AiConfig } from "./invoice-ai.ts";

/**
 * Photos of a room, read by Anthropic with the company's own key (plan doc "Kitchen floor plan from photos"): the corners of the room
 * and where its doors and windows are, as numbers. Only a draft: `readingFrom` in `@foodcost/floor` checks the answer, and the person
 * corrects it. Never used inside a company transaction; the photos are not kept.
 */
export const PHOTOS_MIN = 3;
export const PHOTOS_MAX = 12;
/** One photo, after the screen shrank it. */
export const PHOTO_BYTES_MAX = Math.round(1.5 * 1024 * 1024);
/** The whole request: every photo as text (a third larger), and a little room for the rest. */
export const PHOTOS_REQUEST_MAX = Math.ceil((PHOTOS_MAX * PHOTO_BYTES_MAX * 4) / 3) + 64 * 1024;

const PROMPT =
  "These photos show one room (a restaurant kitchen or dining room) from different places, taken to draw a rough floor plan. " +
  "Work out the shape of the room as seen from above: list its corners in order round the room, in metres, with x towards the east and y towards the south of the plan (any starting point; the first corner is 0,0). " +
  "Estimate lengths from what you can see, such as doors (about 0.9 m wide), worktops (about 0.9 m high) and floor tiles. Rooms are often not rectangles: give every corner, including those of alcoves, bays, columns that touch a wall and walls at an angle, and approximate a curved wall with several short straight ones. " +
  "Then list the doors and windows: for each, the number of the wall it is in (wall 0 runs from the first corner to the second, wall 1 from the second to the third, and so on, the last wall back to the first corner), the distance in metres from the start of that wall to the middle of the opening, and its width in metres. " +
  "Leave out anything you cannot see; never guess at a wall that no photo shows. Ignore people, furniture and equipment. " +
  'Say how sure you are ("low", "medium" or "high") and, in a short sentence, what is unclear. Answer with JSON only.';

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["outline", "openings", "confidence", "notes"],
  properties: {
    outline: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["x", "y"],
        properties: { x: { type: "number" }, y: { type: "number" } },
      },
    },
    openings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "wall", "along", "width"],
        properties: {
          kind: { type: "string", enum: ["door", "window"] },
          wall: { type: "integer" },
          along: { type: "number" },
          width: { type: "number" },
        },
      },
    },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    notes: { type: "string" },
  },
};

export interface RoomPhoto {
  bytes: Buffer;
  mime: "image/jpeg" | "image/png" | "image/webp";
}

/** The picture type from its first bytes, or null. */
export function photoType(bytes: Buffer): RoomPhoto["mime"] | null {
  if (bytes.length > 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 12 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP")
    return "image/webp";
  return null;
}

/** The model's raw answer (JSON text) for these photos. Throws plain sentences, never the key. */
export async function readRoomPhotos(cfg: AiConfig, photos: RoomPhoto[]): Promise<string> {
  if (cfg.provider !== "anthropic") throw new Error("Drawing from photos needs an Anthropic key.");
  if (!cfg.key) throw new Error("No Anthropic API key is saved.");
  const content = [
    ...photos.map((p) => ({
      type: "image" as const,
      source: { type: "base64" as const, media_type: p.mime, data: p.bytes.toString("base64") },
    })),
    { type: "text" as const, text: PROMPT },
  ];
  let res;
  try {
    res = await askAnthropic(cfg, content, 4000, 120_000, SCHEMA);
  } catch (e) {
    throw anthropicError(e, cfg);
  }
  if (res.stop_reason === "refusal") throw new Error("Anthropic declined to read these photos. Try other photos.");
  if (res.stop_reason === "max_tokens") throw new Error("The reading was cut short. Try again with fewer photos.");
  return res.content.map((c) => (c.type === "text" ? c.text : "")).join("");
}
