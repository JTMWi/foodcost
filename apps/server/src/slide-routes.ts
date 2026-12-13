import type { Context, Hono } from "hono";
import { InputError } from "@foodcost/db";
import { addSlides, listSlides, moveSlide, prepareUpload, removeSlide, slidePicture, updateSlide } from "@foodcost/media";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Pictures on a paired screen, from the back office (ADR 0029, phase 5): upload a PNG, JPG or PDF (a PDF becomes one picture a page, drawn
 * on the server), say how long each shows and between which days, put them in order, take them off. `device write`, as the screens
 * themselves. The file is read and drawn before the company transaction opens.
 */
export const SLIDE_PICTURE_HEADERS = {
  "Cache-Control": "private, max-age=31536000, immutable",
  "X-Content-Type-Options": "nosniff",
} as const;

export function servePicture(c: Context, picture: { mime: string; data: Uint8Array }) {
  // Only picture types are served as such; anything else (a damaged row) is a plain download.
  const safe = ["image/jpeg", "image/png", "image/webp"].includes(picture.mime);
  for (const [k, v] of Object.entries(SLIDE_PICTURE_HEADERS)) c.header(k, v);
  c.header("Content-Type", safe ? picture.mime : "application/octet-stream");
  if (!safe) c.header("Content-Disposition", "attachment");
  return c.body(picture.data as Uint8Array<ArrayBuffer>);
}

export function slideRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, log } = k;
  app.get("/screens/:id/slides", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    return c.json({ slides: await run(c, (s) => listSlides(s, c.req.param("id"))) });
  });
  app.post("/screens/:id/slides", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length === 0) throw new InputError("Choose a file first.", "file");
    const pictures = await prepareUpload(bytes);
    const slides = await run(c, (s) => addSlides(s, c.req.param("id"), pictures, { userId: c.get("member").userId }));
    await log(c, "screen.slides", { id: c.req.param("id"), added: slides.length });
    return c.json({ slides }, 201);
  });
  app.patch("/screens/:id/slides/:slideId", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ seconds?: unknown; fit?: unknown; from?: unknown; until?: unknown }>(c);
    return c.json({ slide: await run(c, (s) => updateSlide(s, c.req.param("slideId"), input)) });
  });
  app.post("/screens/:id/slides/:slideId/move", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ direction?: unknown }>(c);
    if (input.direction !== "up" && input.direction !== "down") throw new InputError("Move it up or down.", "direction");
    const direction = input.direction;
    return c.json({ slides: await run(c, (s) => moveSlide(s, c.req.param("slideId"), direction)) });
  });
  app.delete("/screens/:id/slides/:slideId", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    if (!(await run(c, (s) => removeSlide(s, c.req.param("slideId")))))
      return c.json({ error: "That picture isn't on the screen any more." }, 404);
    await log(c, "screen.slides", { id: c.req.param("id"), removed: 1 });
    return c.json({ ok: true });
  });
  app.get("/screens/:id/slides/:slideId/picture", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const picture = await run(c, (s) => slidePicture(s, c.req.param("slideId"), c.req.param("id")));
    if (!picture) return c.json({ error: "That picture isn't here." }, 404);
    return servePicture(c, picture);
  });
}
