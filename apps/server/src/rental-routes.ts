import type { Hono } from "hono";
import { InputError, type Sealer } from "@foodcost/db";
import {
  addBlock,
  addDamage,
  addFile,
  checklistFor,
  closeBooking,
  getDeposit,
  getFile,
  getHandover,
  handOut,
  listChecklists,
  listDamage,
  listFiles,
  markFixed,
  openDamageCount,
  rentalReport,
  reportCsv,
  removeChecklist,
  removeFile,
  returnedCount,
  saveChecklist,
  setDeposit,
  settleDeposit,
  takeBack,
  takeDeposit,
  type DamageInput,
  type InspectionInput,
  assetCalendar,
  assetCount,
  bookingFigures,
  checkAvailability,
  deleteAsset,
  deleteBooking,
  eraseCustomer,
  getAsset,
  getBooking,
  getCustomer,
  listAssets,
  listBlocks,
  listBookings,
  listCustomers,
  removeBlock,
  saveAsset,
  saveBooking,
  saveCustomer,
  setArchived,
  setBookingStatus,
  setCustomerArchived,
  type AssetInput,
  type BlockInput,
  type BookingInput,
  type CustomerInput,
} from "@foodcost/rental";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Equipment rental, the product RentOut (ADR 0044). Phase 1: the items, their rate cards, blocks that take items out of use, and
 * the question "what is free from here to there". Rental stands alone: this file and the package behind it import nothing of food
 * costing. Whoever may read rental sees the items; what an item is worth and what it costs to rent come with `rental price`, so rental
 * staff get neither. Phase 2: customers (contact details sealed, opened only for `rental write`) and bookings with the price worked out from the rate card. Hand-over and invoices are the next phases.
 */
export function rentalRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { allowed, refuse, run, body, passwordAgain } = k;
  const sealed = (): Sealer => {
    if (!sealer) throw new InputError("This install has no key for sealed details yet. Ask whoever runs the server.");
    return sealer;
  };
  // Money on a booking goes to whoever takes bookings or sets prices; a reader sees who, what and when.
  const money = (c: Parameters<typeof allowed>[0]) => allowed(c, "rental", "write") || allowed(c, "rental", "price");
  const prices = (c: Parameters<typeof allowed>[0]) => allowed(c, "rental", "price");
  const asNumber = (v: string | undefined) => (v === undefined || v === "" ? Number.NaN : Number(v));

  // Per item over a period: counts for readers, money only for whoever sees booking money. `format=csv` downloads it.
  app.get("/rental/reports", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const withMoney = money(c);
    const report = await run(c, (s) =>
      rentalReport(
        s,
        { from: asNumber(c.req.query("from")), to: asNumber(c.req.query("to")), siteId: c.req.query("siteId") || undefined },
        { withMoney },
      ),
    );
    if (c.req.query("format") !== "csv") return c.json(report);
    return c.body(reportCsv(report), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="rental-report.csv"',
    });
  });

  app.get("/rental/overview", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const out = await run(c, async (s) => ({
      assets: await assetCount(s),
      ...(await bookingFigures(s)),
      toClose: await returnedCount(s),
      damageOpen: await openDamageCount(s),
    }));
    return c.json(out);
  });

  app.get("/rental/assets", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const withPrices = prices(c);
    return c.json(
      await run(c, (s) =>
        listAssets(s, { siteId: c.req.query("siteId") || undefined, archived: c.req.query("archived") === "1", withPrices }),
      ),
    );
  });
  app.post("/rental/assets", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<AssetInput>(c);
    const mayPrice = prices(c);
    const id = await run(c, (s) => saveAsset(s, input, { mayPrice }));
    return c.json({ id }, 201);
  });
  app.get("/rental/assets/:id", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const withPrices = prices(c);
    return c.json(await run(c, (s) => getAsset(s, c.req.param("id"), { withPrices })));
  });
  app.put("/rental/assets/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<AssetInput>(c);
    const mayPrice = prices(c);
    const id = c.req.param("id");
    await run(c, (s) => saveAsset(s, input, { mayPrice }, id));
    return c.json({ id });
  });
  app.post("/rental/assets/:id/archive", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => setArchived(s, c.req.param("id"), true));
    return c.json({ ok: true });
  });
  app.post("/rental/assets/:id/restore", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => setArchived(s, c.req.param("id"), false));
    return c.json({ ok: true });
  });
  app.delete("/rental/assets/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => deleteAsset(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  // What is free for a period (times in milliseconds), and the days of one item.
  app.get("/rental/availability", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const from = asNumber(c.req.query("from"));
    const to = asNumber(c.req.query("to"));
    return c.json(
      await run(c, (s) =>
        checkAvailability(s, { from, to, siteId: c.req.query("siteId") || undefined, category: c.req.query("category") || undefined }),
      ),
    );
  });
  app.get("/rental/assets/:id/calendar", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const days = c.req.query("days") === undefined ? 31 : asNumber(c.req.query("days"));
    return c.json(await run(c, (s) => assetCalendar(s, c.req.param("id"), c.req.query("from") ?? "", days)));
  });

  app.get("/rental/assets/:id/blocks", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    return c.json(await run(c, (s) => listBlocks(s, c.req.param("id"), { since: Date.now() })));
  });
  app.post("/rental/assets/:id/blocks", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<BlockInput>(c);
    const userId = c.get("member").userId;
    const id = await run(c, (s) => addBlock(s, c.req.param("id"), input, { userId }));
    return c.json({ id }, 201);
  });
  app.delete("/rental/blocks/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => removeBlock(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  // Customers. The list has names only; the details are sealed and come back one customer at a time for whoever takes bookings.
  app.get("/rental/customers", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    return c.json(
      await run(c, (s) => listCustomers(s, { search: c.req.query("search") || undefined, archived: c.req.query("archived") === "1" })),
    );
  });
  app.post("/rental/customers", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<CustomerInput>(c);
    const id = await run(c, (s) => saveCustomer(s, sealed(), input));
    return c.json({ id }, 201);
  });
  app.get("/rental/customers/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    return c.json(await run(c, (s) => getCustomer(s, sealed(), c.req.param("id"))));
  });
  app.put("/rental/customers/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<CustomerInput>(c);
    const id = c.req.param("id");
    await run(c, (s) => saveCustomer(s, sealed(), input, id));
    return c.json({ id });
  });
  app.post("/rental/customers/:id/archive", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => setCustomerArchived(s, c.req.param("id"), true));
    return c.json({ ok: true });
  });
  app.post("/rental/customers/:id/restore", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => setCustomerArchived(s, c.req.param("id"), false));
    return c.json({ ok: true });
  });
  // Erasing removes the personal details for good, so it asks for the password again.
  app.delete("/rental/customers/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const bad = passwordAgain(c);
    if (bad) return bad;
    return c.json({ result: await run(c, (s) => eraseCustomer(s, c.req.param("id"))) });
  });

  // Bookings. `from` and `to` on the list keep the bookings that overlap that window (milliseconds).
  app.get("/rental/bookings", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const num = (v: string | undefined) => (v === undefined || v === "" ? undefined : Number(v));
    const withMoney = money(c);
    return c.json(
      await run(c, (s) =>
        listBookings(s, {
          status: c.req.query("status") || undefined,
          from: num(c.req.query("from")),
          to: num(c.req.query("to")),
          customerId: c.req.query("customerId") || undefined,
          siteId: c.req.query("siteId") || undefined,
          withMoney,
        }),
      ),
    );
  });
  app.post("/rental/bookings", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<BookingInput>(c);
    const mayPrice = prices(c);
    const userId = c.get("member").userId;
    const id = await run(c, (s) => saveBooking(s, input, { mayPrice }, { userId }));
    return c.json({ id }, 201);
  });
  app.get("/rental/bookings/:id", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const withMoney = money(c);
    return c.json(await run(c, (s) => getBooking(s, c.req.param("id"), { withMoney })));
  });
  app.put("/rental/bookings/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<BookingInput>(c);
    const mayPrice = prices(c);
    const userId = c.get("member").userId;
    const id = c.req.param("id");
    await run(c, (s) => saveBooking(s, input, { mayPrice }, { userId }, id));
    return c.json({ id });
  });
  app.post("/rental/bookings/:id/status", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<{ status?: unknown }>(c);
    await run(c, (s) => setBookingStatus(s, c.req.param("id"), input.status));
    return c.json({ ok: true });
  });
  app.delete("/rental/bookings/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => deleteBooking(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  // Phase 3: deposit, hand-over, take-back, damage, pictures and the checklists. Handing over and taking back need `rental handover`.
  const handover = (c: Parameters<typeof allowed>[0]) => allowed(c, "rental", "handover") || allowed(c, "rental", "write");
  app.get("/rental/bookings/:id/deposit", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    if (!money(c)) return refuse(c);
    return c.json(await run(c, (s) => getDeposit(s, c.req.param("id"))));
  });
  app.put("/rental/bookings/:id/deposit", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<{ cents?: unknown }>(c);
    await run(c, (s) => setDeposit(s, c.req.param("id"), input.cents));
    return c.json({ ok: true });
  });
  app.post("/rental/bookings/:id/deposit/take", async (c) => {
    if (!handover(c)) return refuse(c);
    await run(c, (s) => takeDeposit(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  app.post("/rental/bookings/:id/deposit/settle", async (c) => {
    if (!handover(c)) return refuse(c);
    const input = await body<{ keptCents?: unknown; note?: unknown }>(c);
    await run(c, (s) => settleDeposit(s, c.req.param("id"), input));
    return c.json({ ok: true });
  });
  app.get("/rental/bookings/:id/handover", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    return c.json(await run(c, (s) => getHandover(s, c.req.param("id"))));
  });
  app.post("/rental/bookings/:id/hand-out", async (c) => {
    if (!handover(c)) return refuse(c);
    const input = await body<InspectionInput>(c);
    const userId = c.get("member").userId;
    await run(c, (s) => handOut(s, c.req.param("id"), input, { userId }));
    return c.json({ ok: true });
  });
  app.post("/rental/bookings/:id/take-back", async (c) => {
    if (!handover(c)) return refuse(c);
    const input = await body<InspectionInput>(c);
    const userId = c.get("member").userId;
    await run(c, (s) => takeBack(s, c.req.param("id"), input, { userId }));
    return c.json({ ok: true });
  });
  app.post("/rental/bookings/:id/close", async (c) => {
    if (!handover(c)) return refuse(c);
    await run(c, (s) => closeBooking(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  // Pictures: the raw file as the body, ?phase=out|back and ?damageId=. Type read from the bytes.
  app.get("/rental/bookings/:id/files", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    return c.json(await run(c, (s) => listFiles(s, c.req.param("id"))));
  });
  app.post("/rental/bookings/:id/files", async (c) => {
    if (!handover(c)) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const phase = c.req.query("phase");
    const userId = c.get("member").userId;
    const id = await run(c, (s) =>
      addFile(
        s,
        {
          bookingId: c.req.param("id"),
          damageId: c.req.query("damageId") || null,
          phase: phase === "out" || phase === "back" ? phase : null,
          bytes,
        },
        { userId },
      ),
    );
    return c.json({ id }, 201);
  });
  app.get("/rental/files/:id", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const f = await run(c, (s) => getFile(s, c.req.param("id")));
    c.header("Content-Type", f.mime);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "private, no-store");
    return c.body(f.bytes as Uint8Array<ArrayBuffer>);
  });
  app.delete("/rental/files/:id", async (c) => {
    if (!handover(c)) return refuse(c);
    await run(c, (s) => removeFile(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  // Damage. What it will cost is money, so it goes only to those who see booking money.
  app.get("/rental/damage", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const withCost = money(c);
    return c.json(
      await run(c, (s) => listDamage(s, { open: c.req.query("open") === "1", bookingId: c.req.query("bookingId") || undefined, withCost })),
    );
  });
  app.post("/rental/damage", async (c) => {
    if (!handover(c)) return refuse(c);
    const input = await body<DamageInput>(c);
    if (input.costCents !== undefined && input.costCents !== null && !money(c)) return refuse(c);
    const userId = c.get("member").userId;
    const id = await run(c, (s) => addDamage(s, input, { userId }));
    return c.json({ id }, 201);
  });
  app.post("/rental/damage/:id/fixed", async (c) => {
    if (!handover(c)) return refuse(c);
    await run(c, (s) => markFixed(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  // Checklists per category; the entry with no category is for every other item.
  app.get("/rental/checklists", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const category = c.req.query("category");
    if (category !== undefined) return c.json(await run(c, (s) => checklistFor(s, category || null)));
    return c.json(await run(c, (s) => listChecklists(s)));
  });
  app.put("/rental/checklists", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<{ category?: unknown; items?: unknown }>(c);
    await run(c, (s) => saveChecklist(s, input.category, input.items));
    return c.json({ ok: true });
  });
  app.delete("/rental/checklists", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const category = c.req.query("category");
    await run(c, (s) => removeChecklist(s, category || null));
    return c.json({ ok: true });
  });
}
