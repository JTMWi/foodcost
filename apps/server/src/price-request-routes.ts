import type { Hono } from "hono";
import {
  cancelRequest,
  closeRequest,
  compareAnswers,
  copyRequest,
  deleteRequest,
  getAnswers,
  getRequest,
  listRequests,
  markSent,
  requestPage,
  saveAnswers,
  saveRequest,
  setSupplierStatus,
  type AnswersInput,
  type RequestInput,
} from "@foodcost/requests";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Price requests to suppliers (ADR 0039, phase R1): one list of ingredients asked of several suppliers. A request holds no price of ours
 * and the page one supplier gets names no other supplier. Nothing is sent from here: the person prints the page, copies its words or
 * opens a mail, and then says it was sent. Every route needs `request` rights.
 */
export function priceRequestRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  const by = (c: Parameters<typeof allowed>[0]) => ({ userId: c.get("member").userId });

  app.get("/price-requests", async (c) => {
    if (!allowed(c, "request", "read")) return refuse(c);
    return c.json(await run(c, (s) => listRequests(s, { status: c.req.query("status") || undefined })));
  });
  app.post("/price-requests", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    const input = await body<RequestInput>(c);
    const id = await run(c, (s) => saveRequest(s, input, by(c)));
    return c.json({ id }, 201);
  });
  app.get("/price-requests/:id", async (c) => {
    if (!allowed(c, "request", "read")) return refuse(c);
    return c.json(await run(c, (s) => getRequest(s, c.req.param("id"))));
  });
  app.put("/price-requests/:id", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    const input = await body<RequestInput>(c);
    const id = c.req.param("id");
    await run(c, (s) => saveRequest(s, input, by(c), id));
    return c.json({ id });
  });
  app.delete("/price-requests/:id", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    await run(c, (s) => deleteRequest(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  // The page one supplier is sent, and the same words as text (language `nl`, `fr` or `en`, Dutch to start).
  app.get("/price-requests/:id/page/:vendorId", async (c) => {
    if (!allowed(c, "request", "read")) return refuse(c);
    return c.json(await run(c, (s) => requestPage(s, c.req.param("id"), c.req.param("vendorId"), c.req.query("language"))));
  });
  app.post("/price-requests/:id/send", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    const input = await body<{ vendorIds?: unknown; how?: unknown }>(c);
    await run(c, (s) => markSent(s, c.req.param("id"), input.vendorIds, input.how));
    return c.json({ ok: true });
  });
  app.put("/price-requests/:id/suppliers/:vendorId", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    const input = await body<{ status?: unknown; note?: unknown }>(c);
    await run(c, (s) => setSupplierStatus(s, c.req.param("id"), c.req.param("vendorId"), input));
    return c.json({ ok: true });
  });
  // What a supplier answered, typed by hand, and the answers side by side.
  app.get("/price-requests/:id/answers/:vendorId", async (c) => {
    if (!allowed(c, "request", "read")) return refuse(c);
    return c.json(await run(c, (s) => getAnswers(s, c.req.param("id"), c.req.param("vendorId"))));
  });
  app.put("/price-requests/:id/answers/:vendorId", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    const input = await body<AnswersInput>(c);
    await run(c, (s) => saveAnswers(s, c.req.param("id"), c.req.param("vendorId"), input, by(c)));
    return c.json({ ok: true });
  });
  app.get("/price-requests/:id/compare", async (c) => {
    if (!allowed(c, "request", "read")) return refuse(c);
    return c.json(await run(c, (s) => compareAnswers(s, c.req.param("id"))));
  });
  app.post("/price-requests/:id/close", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    await run(c, (s) => closeRequest(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  app.post("/price-requests/:id/cancel", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    await run(c, (s) => cancelRequest(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  app.post("/price-requests/:id/copy", async (c) => {
    if (!allowed(c, "request", "write")) return refuse(c);
    const id = await run(c, (s) => copyRequest(s, c.req.param("id"), by(c)));
    return c.json({ id }, 201);
  });
}
