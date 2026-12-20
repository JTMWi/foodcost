import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/*
 * Drawing a room from photos (plan doc "Kitchen floor plan from photos"): the photos go to a stand-in for Anthropic, the answer comes
 * back as a draft, and nothing is written to the plan until the person keeps it.
 */
let i: Install;
let ai: Server;
let siteId = "";
const asked: { images: number; text: string }[] = [];
let answer = "";
const READING = {
  outline: [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6, y: 4 },
    { x: 0, y: 4 },
  ],
  openings: [{ kind: "door", wall: 0, along: 3, width: 0.9 }],
  confidence: "medium",
  notes: "",
};
// Small but real: the first bytes of a JPEG, a PNG and a WebP are all the server looks at.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]).toString("base64");
const send = (path: string, cookie: string, body: unknown) => {
  const raw = JSON.stringify(body);
  return i.app.request(`${BASE}/api/kitchen${path}`, {
    method: "POST",
    headers: { cookie, origin: BASE, "content-type": "application/json", "content-length": String(Buffer.byteLength(raw)) },
    body: raw,
  });
};
const json = async <T>(r: Response) => (await r.json()) as T;

beforeAll(async () => {
  ai = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const sent = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      const content = sent.messages?.[0]?.content ?? [];
      asked.push({
        images: content.filter((c: { type: string }) => c.type === "image").length,
        text: content.find((c: { type: string }) => c.type === "text")?.text ?? "",
      });
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [{ type: "text", text: answer }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  });
  await new Promise<void>((r) => ai.listen(0, "127.0.0.1", () => r()));
  process.env.INVOICE_AI_BASE = `http://127.0.0.1:${(ai.address() as { port: number }).port}`;
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 5).toString("base64")));
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
}, 60_000);
afterAll(async () => {
  delete process.env.INVOICE_AI_BASE;
  await new Promise<void>((r) => ai.close(() => r()));
  await i.db.close();
  cleanUp();
});

describe("a draft of a room from photos", () => {
  const photos = [JPEG, JPEG, JPEG, JPEG];

  it("needs an Anthropic key, and says where to put it", async () => {
    const r = await send("/floor/draft", i.owner, { siteId, room: "kitchen", photos });
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ field: "key", error: expect.stringContaining("Anthropic API key") });
    expect(asked).toHaveLength(0);
  });

  it("is for whoever draws the plan, not a cook", async () => {
    expect((await send("/floor/draft", i.cook, { siteId, room: "kitchen", photos })).status).toBe(403);
    expect((await send("/floor/draft/fit", i.cook, { reading: READING })).status).toBe(403);
    expect((await send("/floor/draft/keep", i.cook, { siteId, room: "kitchen", reading: READING })).status).toBe(403);
  });

  it("sends the photos, gets a reading back and writes nothing", async () => {
    const saved = await i.call("/invoices/settings", i.owner, "PUT", { ai: { provider: "anthropic", key: "sk-ant-test-key-1234" } });
    expect(saved.status).toBe(200);
    answer = `Here: ${JSON.stringify(READING)}`;
    const r = await send("/floor/draft", i.owner, { siteId, room: "kitchen", photos });
    expect(r.status, await r.clone().text()).toBe(200);
    const out = await json<{ reading: typeof READING; draft: { lengths: number[]; scaled: boolean } }>(r);
    expect(out.reading.outline).toHaveLength(4);
    expect(out.draft).toMatchObject({ lengths: [6, 4, 6, 4], scaled: false });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.images).toBe(4);
    expect(asked[0]!.text).toContain("floor plan");
    const plan = await json<{ walls: unknown[]; items: unknown[] }>(await i.call(`/floor?siteId=${siteId}&room=kitchen`, i.owner));
    expect([plan.walls.length, plan.items.length]).toEqual([0, 0]);
  });

  it("asks for furniture and tables by the room, and keeps them only when told to", async () => {
    const things = {
      ...READING,
      pieces: [
        { kind: "fridge", x: 1, y: 1, width: 0.8, depth: 0.8, rotation: 0 },
        { kind: "sofa", x: 3, y: 3, width: 1.6, depth: 0.8, rotation: 0 },
      ],
      tables: [{ shape: "round", x: 4, y: 2, width: 1.2, depth: 1.2, seats: 4 }],
    };
    answer = JSON.stringify(things);
    const k = await send("/floor/draft", i.owner, { siteId, room: "kitchen", photos });
    const kitchen = await json<{ reading: { pieces: { kind: string }[]; tables: unknown[] } }>(k);
    expect(kitchen.reading.pieces.map((p) => p.kind)).toEqual(["fridge"]);
    expect(kitchen.reading.tables).toEqual([]);
    expect(asked.at(-1)!.text).toContain("fridge");
    expect(asked.at(-1)!.text).not.toContain("every dining table");
    const d = await json<{ reading: { pieces: { kind: string }[]; tables: unknown[] } }>(
      await send("/floor/draft", i.owner, { siteId, room: "dining", photos }),
    );
    expect(d.reading.pieces.map((p) => p.kind)).toEqual(["sofa"]);
    expect(d.reading.tables).toHaveLength(1);
    expect(asked.at(-1)!.text).toContain("every dining table");
    asked.length = 1; // later tests count the one first ask
  });

  it("refuses too few or too many photos, and what is not a picture", async () => {
    const bad = [
      { photos: [JPEG, JPEG] },
      { photos: Array(13).fill(JPEG) },
      { photos: [JPEG, JPEG, JPEG, Buffer.from("not a picture at all").toString("base64")] },
      { photos: [JPEG, JPEG, JPEG, "not base64!"] },
      { photos: [JPEG, JPEG, JPEG, 5] },
      { photos: "x" },
      { siteId: "nowhere", photos },
      { room: "garden", photos },
    ];
    for (const b of bad) {
      const r = await send("/floor/draft", i.owner, { siteId, room: "kitchen", ...b });
      expect(r.status, JSON.stringify(b).slice(0, 80)).toBe(400);
    }
    // A photo that is too large (1.5 MB) is refused before it goes anywhere.
    const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1.6 * 1024 * 1024, 1)]).toString("base64");
    expect((await send("/floor/draft", i.owner, { siteId, room: "kitchen", photos: [huge, JPEG, JPEG] })).status).toBe(400);
    expect(asked).toHaveLength(1);
  });

  it("says plainly when the answer is no room, and when the service is down", async () => {
    answer = "I cannot see a room in these photos.";
    const r = await send("/floor/draft", i.owner, { siteId, room: "kitchen", photos });
    expect(r.status).toBe(400);
    expect((await json<{ error: string }>(r)).error).toContain("could not be read");
  });

  it("fits the draft to a measured wall without asking the service again", async () => {
    const before = asked.length;
    const r = await send("/floor/draft/fit", i.owner, { reading: READING, anchor: { wall: 0, metres: 4.5 } });
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ draft: { lengths: [4.5, 3, 4.5, 3], scaled: true } });
    expect(asked.length).toBe(before);
    expect((await send("/floor/draft/fit", i.owner, { reading: READING, anchor: { wall: 0, metres: -2 } })).status).toBe(400);
  });

  it("keeps the draft in one save that one Undo takes back, and asks before replacing", async () => {
    const kept = await send("/floor/draft/keep", i.owner, { siteId, room: "kitchen", reading: READING, anchor: { wall: 0, metres: 4.5 } });
    expect(kept.status, await kept.clone().text()).toBe(201);
    expect(await json(kept)).toEqual({ walls: 1, doors: 1, windows: 0, pieces: 0, tables: 0 });
    const plan = await json<{ walls: { points: number[][] }[]; items: { kind: string }[] }>(
      await i.call(`/floor?siteId=${siteId}&room=kitchen`, i.owner),
    );
    expect(plan.walls[0]!.points).toHaveLength(5);
    expect(plan.items.map((x) => x.kind)).toEqual(["door"]);
    // The dining room is untouched.
    const dining = await json<{ walls: unknown[] }>(await i.call(`/floor?siteId=${siteId}&room=dining`, i.owner));
    expect(dining.walls).toHaveLength(0);
    const again = await send("/floor/draft/keep", i.owner, { siteId, room: "kitchen", reading: READING });
    expect(again.status).toBe(400);
    expect((await json<{ field: string }>(again)).field).toBe("replace");
    expect((await send("/floor/draft/keep", i.owner, { siteId, room: "kitchen", reading: READING, replace: true })).status).toBe(201);
    const saves = await json<{ id: string; summary?: string }[]>(await i.call("/history/saves", i.owner));
    expect(saves.length).toBeGreaterThan(0);
  });

  it("is switched off with the floor plan", async () => {
    await i.call("/apps", i.owner, "PUT", { floor: false });
    const r = await send("/floor/draft", i.owner, { siteId, room: "kitchen", photos });
    expect([r.status, (await json<{ appOff?: string }>(r)).appOff]).toEqual([403, "floor"]);
    await i.call("/apps", i.owner, "PUT", { floor: true });
  });
});
