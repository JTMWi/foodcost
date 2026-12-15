import type { Hono } from "hono";
import { InputError, type Sealer } from "@foodcost/db";
import {
  addDocument,
  hasNationalNumber,
  hasPrivateDetails,
  listDocuments,
  MAX_FILE_BYTES,
  nationalNumbers,
  privateDetails,
  putDocumentFile,
  readDocumentFile,
  removeDocument,
  removeDocumentFile,
  setBankAccount,
  setHomeAddress,
  setNationalNumber,
  setStudentYear,
  studentYears,
  updateDocument,
  type DocumentInput,
} from "@foodcost/roster";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * A person's papers (ADR 0020): documents with their dates, the uploaded contract or certificate, a student's
 * hours elsewhere and the national number. All of it is HR data: `hr read` to see, `hr write` to change, so
 * owners and admins only. Opening a paper or a national number is written to the security log.
 */
export function documentRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { allowed, refuse, changeContext, run, body, log } = k;

  app.get("/people/:id/documents", async (c) => {
    if (!allowed(c, "hr", "read")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => ({
        documents: await listDocuments(s, id),
        studentYears: (await studentYears(s, id)).map(({ year, hoursElsewhere, ordinary }) => ({ year, hoursElsewhere, ordinary })),
        hasNationalNumber: (await hasNationalNumber(s)).has(id),
        hasBankAccount: (await hasPrivateDetails(s, id)).iban,
        hasAddress: (await hasPrivateDetails(s, id)).address,
        // Without a seal key nothing personal can be kept: the screen says so instead of offering the fields.
        canSeal: sealer !== null,
      })),
    );
  });
  app.post("/people/:id/documents", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const input = await body<DocumentInput>(c);
    const ctx = changeContext(c);
    return c.json({ document: await run(c, (s) => addDocument(s, ctx, c.req.param("id"), input)), batchId: ctx.batchId }, 201);
  });
  app.put("/people/:id/documents/:documentId", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const input = await body<DocumentInput>(c);
    const ctx = changeContext(c);
    return c.json({
      document: await run(c, (s) => updateDocument(s, ctx, c.req.param("id"), c.req.param("documentId"), input)),
      batchId: ctx.batchId,
    });
  });
  app.delete("/people/:id/documents/:documentId", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => removeDocument(s, ctx, c.req.param("id"), c.req.param("documentId")));
    // Undo brings the document back, not the paper that was uploaded with it.
    return c.json({ ok: true, batchId: ctx.batchId });
  });

  /** The paper itself: the raw file as the body, its name in X-File-Name (URL-encoded). */
  app.put("/people/:id/documents/:documentId/file", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const said = Number(c.req.header("content-length"));
    if (said > MAX_FILE_BYTES) throw new InputError("That file is larger than 10 MB. Scan it smaller or split it.", "file");
    let name = "";
    try {
      name = decodeURIComponent(c.req.header("x-file-name") ?? "");
    } catch {
      // A name that can't be read: the file gets a plain one.
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const staffId = c.req.param("id");
    const documentId = c.req.param("documentId");
    const document = await run(c, (s) => putDocumentFile(s, sealer, { staffId, documentId, name, bytes, userId: c.get("member").userId }));
    await log(c, "document.uploaded", { staffId, documentId, size: bytes.length });
    return c.json({ document }, 201);
  });
  app.get("/people/:id/documents/:documentId/file", async (c) => {
    if (!allowed(c, "hr", "read")) return refuse(c);
    const staffId = c.req.param("id");
    const documentId = c.req.param("documentId");
    const file = await run(c, (s) => readDocumentFile(s, sealer, staffId, documentId));
    await log(c, "document.downloaded", { staffId, documentId });
    c.header("Content-Type", file.mime);
    // Always a download, never shown in the page: an uploaded file is not ours to trust.
    c.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "no-store");
    return c.body(file.bytes as Uint8Array<ArrayBuffer>);
  });
  app.delete("/people/:id/documents/:documentId/file", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    return c.json({ document: await run(c, (s) => removeDocumentFile(s, c.req.param("id"), c.req.param("documentId"))) });
  });

  app.put("/people/:id/student-year", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const input = await body<{ year?: unknown; hoursElsewhere?: unknown; ordinary?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json({ studentYear: await run(c, (s) => setStudentYear(s, ctx, c.req.param("id"), input)), batchId: ctx.batchId });
  });

  const NO_KEY =
    "This server has no seal key (FOODCOST_SEAL_KEY), so it can't keep national numbers safely. Ask whoever runs the server to set one.";
  app.put("/people/:id/national-number", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const input = await body<{ nationalNumber?: unknown }>(c);
    if (!sealer) throw new InputError(NO_KEY, "nationalNumber");
    const staffId = c.req.param("id");
    await run(c, (s) => setNationalNumber(s, sealer, staffId, input.nationalNumber));
    await log(c, "national_number.changed", { staffId });
    return c.json({ ok: true });
  });
  app.get("/people/:id/national-number", async (c) => {
    if (!allowed(c, "hr", "read")) return refuse(c);
    if (!sealer) throw new InputError(NO_KEY, "nationalNumber");
    const staffId = c.req.param("id");
    const numbers = await run(c, (s) => nationalNumbers(s, sealer, [staffId]));
    await log(c, "national_number.read", { staffId });
    return c.json({ nationalNumber: numbers.get(staffId) ?? null });
  });

  // Bank account and home address (ADR 0017, amendment): sealed like the national number, `hr` only, every look logged.
  const NO_KEY_PRIVATE =
    "This server has no seal key (FOODCOST_SEAL_KEY), so it can't keep bank accounts or addresses safely. Ask whoever runs the server to set one.";
  app.put("/people/:id/bank-account", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const input = await body<{ iban?: unknown }>(c);
    if (!sealer) throw new InputError(NO_KEY_PRIVATE, "iban");
    const staffId = c.req.param("id");
    await run(c, (s) => setBankAccount(s, sealer, staffId, input.iban));
    await log(c, "bank_account.changed", { staffId });
    return c.json({ ok: true });
  });
  app.put("/people/:id/address", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const input = await body<{ street?: unknown; postalCode?: unknown; city?: unknown; country?: unknown }>(c);
    if (!sealer) throw new InputError(NO_KEY_PRIVATE, "street");
    const staffId = c.req.param("id");
    await run(c, (s) => setHomeAddress(s, sealer, staffId, input));
    await log(c, "address.changed", { staffId });
    return c.json({ ok: true });
  });
  app.get("/people/:id/private-details", async (c) => {
    if (!allowed(c, "hr", "read")) return refuse(c);
    if (!sealer) throw new InputError(NO_KEY_PRIVATE, "iban");
    const staffId = c.req.param("id");
    const details = await run(c, (s) => privateDetails(s, sealer, staffId));
    await log(c, "private_details.read", { staffId });
    return c.json(details);
  });
}
