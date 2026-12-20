# 0038 Quotes for customers

Date: 2026-12-19 · Status: accepted (phase Q1, the core and the back office screen, built; the customer's page, backup, turning a quote into work and invoices come next)

## Context
John wants quotes for groups, events and catering, and later quote requests to suppliers. The plan doc "Customer and supplier
quotes: plan" (19 December 2026) holds the phases (Q0 to Q4 for customers, R1 to R4 for suppliers) and the decisions Q1 to Q12.
This record covers the customer side, phases Q0 and Q1.

## Decision
- **One optional part, `quotes`** (ADR 0034): `apps.quotes`, off until a business chooses it, needs food costing (`APP_NEEDS`).
  Off closes `/quotes` and `/quote-contacts` (403 `appOff`); data stays. Supplier quote requests will be a second part, `requests`.
- **Rights** `quote read`, `quote write`, `quote send` (owner, admin, manager; preset `handle_quotes`). Sending and recording the
  customer's answer are their own switch, so a person can prepare quotes without sending them. Costs show only with `cost read`.
- **A quote is an offer, never a sale.** It moves no stock, touches no till and no books, and is not a GKS event (ADR 0010, 0011).
  Turning it into work is a later, separate button press (Q8), never automatic.
- **Tables** (migration 0086): `quote_contacts`, `quotes` (numbered `Q<year>-<n>`), `quote_lines`, `quote_versions`, `quote_answers`.
  Each send writes an immutable version (database triggers refuse update and delete) holding a customer-safe snapshot and its
  SHA-256; the snapshot never has a cost (a test lists its keys). `expired` is worked out on read. Written with plain statements,
  not through the change history: what was sent is kept in the versions.
- **VAT is worked out once per rate on the sum of the lines.** A quote for a private person has prices with VAT, one for a business
  has them without (the menu's prices follow the channel of the service: collected = takeaway, delivered = delivery, served = dine in).
  The deposit is a percentage of the total, recorded on the quote (Q9: it will be invoiced as its own invoice, with the rest as a second).
- **Not yet in the backup** (the five tables are in `NOT_BACKED_UP` with that reason): they join the business backup with the customer's
  page in phase Q2. The nightly copy of the whole database holds them.
- **Invoices (phase Q4), John, 19 December:** A first (an invoice for private customers, a CSV for companies), then B (a Peppol UBL
  file) when the first company quote comes, C (an access point) only if companies are invoiced often. Business-to-business invoices
  between Belgian VAT-registered companies must be Peppol invoices since 1 January 2026; this rests on non-official sources and goes to the
  accountant and the certifier. The catering VAT rate is also unconfirmed: the rate is typed per line, never fixed in code.

## Phase Q2, first part: the customer's page
- **The address** is `/api/quote/<business id>.<secret>`, the calendar-address pattern (ADR 0026): 256 bits of randomness, only its hash kept (`quote_links`, migration 0087), a new address ends the old one, and an unknown, replaced, removed or switched-off address gets the same plain 404. Made only for a quote that was sent, by whoever may send quotes; shown once. At most 30 asks a minute from one client address.
- **The page** is plain HTML with no script and no inline style (the policy allows only the server's own files), built from the sent version's snapshot, so it can never show a cost or a draft. Dutch, French or English by the quote's language. A yes or no is an ordinary form that posts back (the origin check refuses another site) and is recorded as an answer from the link, once per version.
- **Seller details** (`quotes.seller`, a company setting apart from the books') are copied into each version when it is sent.
- **Backup** (phase Q2, rest): the five quote tables (not `quote_links`) are in the business backup with the menu part. A restore brings back only what is gone, only into the business the file came from: contacts first, then quotes (when their site and contact are here), their lines (a dish that is gone leaves the line with its name and price and no dish), the sent versions (inserted whole; the database still refuses any change) and the answers. A quote that is here is never touched, and "replace everything" never removes one. There is no address after a restore: the owner makes a new one.
- **Home**: a block `quotes` (counts only: waiting for an answer, accepted and not finished, events within a week) for whoever may read quotes while the part is on; it links to the back office.
- **Push**: kind `quote`, to everyone who may send quotes, once per answer from the page: only "A customer accepted/declined a quote." (never a name, number or price). Phone only, with a tick box.

## Phase Q3: turning an accepted quote into work
- A button on an accepted quote (back office, Quotes, "Turn into work"; `GET`/`POST /quotes/:id/work`, `apps/server/src/quote-work-routes.ts`), never automatic. It needs `quote write`, `stock setup` and `order book`, and Stock switched on.
- It makes **drafts only**, all things the kitchen can change or remove on their own: a planned batch for each recipe the dishes use (servings = the dish's part of the recipe times the quantity, on the day of the event, noted "For quote ..."); a parked kitchen order with the dishes, waiting until a little before the event (needs the day and the time of the event, and the event within a year); and draft supplier orders, one per supplier, from the order suggestions that name one of those plans (whole supplier packs, as everywhere).
- Nothing is sent to a supplier, nothing is recorded as made or sold, and no stock moves. A dish made of plain ingredients only has no recipe to plan and is said so.
- The quote remembers what it made (`quotes.plan_ids` and `quotes.work`, migration 0091, plain ids): a second press is refused. Later changes to the quote do not change the work.
- Not in this phase: the paid-at-till mark and asking suppliers for prices (R phases).

## Phase Q4: invoices from an accepted quote
- A button on an accepted quote (back office, Quotes, "Invoices"; `GET`/`POST /quotes/:id/invoice`, `apps/server/src/quote-invoice-routes.ts`), never automatic. It needs `quote write` and `books write`, and Accounting switched on. This server file is the only place that joins quotes and books; `@foodcost/accounting` and `@foodcost/quotes` do not know each other.
- With a deposit (chosen when the quote was made, John 19 Dec) there are two invoices: the deposit invoice first, then the one for the rest; without, one for the whole price. Each is an ordinary `issueSale` invoice (gapless number, posted, on the receivables list) with a line for each VAT rate of the quote, on the sales account of that VAT code. The customer of the books is the one with the contact's name (business name first), or a new one made from the contact. The quote keeps only the ids (`quotes.deposit_sale_id`, migration 0092, and `sale_id` for the rest or the whole price), one of each; a second press is refused.
- The books work VAT out from the net amount of each line, so each piece is the net amount whose own VAT makes the gross amount the quote asked for (`piecesOf`, pure). Where no whole cent does, a piece is a cent off, so the invoices together can differ from the quote by a few cents; the preview says how many (`differenceCents`) and nothing hides it.
- **Private customers only** at first; since 20 December (John) a quote for a company is invoiced too once its contact has a Belgian VAT number, and each invoice is downloaded as a Peppol file from the books (ADR 0035, amendment "The Peppol file"; John 19 Dec: A first, B, C only if companies are invoiced often). Nothing is sent to the customer; the invoice is printed from the books.
- Not in this phase: the Peppol file, the paid-at-till mark, asking suppliers for prices (R phases).

## Consequences
- A new link between quotes and another part gets a case in `optional-parts.test.ts`, and `part-combinations.test.ts` already probes `/quotes`.
- The seller's own details on the quote (name, address, VAT number) come with the customer's page; until then a quote carries none.
