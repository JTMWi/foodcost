import type { Hono } from "hono";
import { InputError, type Sealer } from "@foodcost/db";
import {
  addBlock,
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

  app.get("/rental/overview", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const out = await run(c, async (s) => ({ assets: await assetCount(s), ...(await bookingFigures(s)) }));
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
}
