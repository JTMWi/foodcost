# 0035 Accounting: the books

Date: 2026-12-16 · Status: accepted (phases 1 to 3 built; phase 4 waits for John's go)

## Context
John wants Accounting as an optional component: double-entry books with personnel, VAT, invoices, reconciliation,
payables and customers, switchable like the other parts and joined to them without set-up. The plan doc "Plan the
Accounting component" (16 December 2026) holds the research and his answers A1 to A12. The Belgian law texts on
inalterability, invoice mentions and software approval were not readable (the government sites gave a CAPTCHA), so
everything below that touches them is unconfirmed and says so.

## Decision
- **A part with its own switch, off until chosen** (`apps.accounting`, no need on any other part; `/books` routes closed
  with 403 `appOff`, behind the back office door, never reachable with an API token). It is a section of the back
  office (Books), shown only while the switch is on and the role may read the books.
- **Rights**: `books.read`, `books.write` (entries and accounts), `books.close` (set up the books, add and close a
  financial year, which asks for the password again). Owners and admins hold them; no ready-made role does. The small
  preset `keep_books` gives read and write.
- **Tables** `ledger_accounts`, `ledger_journals`, `ledger_years`, `ledger_entries`, `ledger_lines`. A starting
  restaurant chart in the numbering of the Belgian standard chart (classes 1 to 7) and five journals (PUR, SAL, BNK,
  CSH, MISC) are made at set-up; the accountant should confirm the numbers.
- **Posted entries are locked.** An entry is a draft until posted. Posting gives the next number of its journal and
  year without gaps (one lock, highest number plus one, unique index). The database refuses any change to a posted
  entry or its lines (triggers on SQLite, functions on PostgreSQL). A mistake is put right by a reversal (once, never
  of a reversal) and a new entry. A closed year takes no entries.
- **Money** is whole cents; an entry must balance to post. VAT codes A/B/C/D/X (21, 12, 6, 0, none) are dated data
  in `VAT_RATES`, to be checked against the law text.
- **Not yet in the business backup file.** Restoring locked, numbered entries needs rules of its own, so the five
  tables are `NOT_BACKED_UP` for now; the nightly copy of the whole database holds them. A decision for a later phase.
- **Foodcost prepares; the accountant's package stays the official books** (A2b), with the option that Foodcost
  becomes the official books after 2 to 4 quarters side by side, at the start of a financial year (A11).
- **Package** `@foodcost/accounting`, depending on `@foodcost/db` only.

## Phase 2: purchases and payables
- **A bill** (`ledger_bills`, migration 0066) is a supplier's invoice or credit note, booked and posted at once in the purchase journal:
  costs on the accounts chosen, VAT to recover on 411, what is owed on 440. A credit note goes the other way round. The same
  supplier and number is refused unless asked again. VAT is worked out per line from the dated rates (the printed VAT may differ
  by a cent a line). The due date is the vendor's payment days, else 30 days.
- **Paying** writes a bank entry (440 against 550) and adds to `paid_cents`; payments are parts or whole. `payables` gives what is
  owed per supplier by lateness, credit notes taken off.
- **Supplier details** (`ledger_supplier_details`): VAT number, address and the bank account, sealed with context
  `ledger_supplier_details.iban:<vendor id>`, checked by the IBAN check digits. A reader without `books.write` sees the last four
  characters only. A server with no seal key refuses to keep one.
- **SEPA file** (`POST /books/payments/sepa`, password again, logged): pain.001.001.03 for chosen open invoices, which pays nothing
  by itself; the person records payments afterwards. Own bank account typed each time, not stored.
- **Link with food costing** appears only while both parts are on: `GET /books/from-invoice/:id` (`appsOfPath` names accounting and
  food costing) gives the supplier, number, date and the net amount of an imported invoice, and a bill made from it remembers the
  invoice and cannot be made twice. Without food costing the same bill is typed. The accounting package reads the invoice table
  only and does not import the importer.
- **Not yet built in phase 2**: screens for a supplier's details and the SEPA file (the routes exist), reading a Peppol or PDF
  invoice into a bill by itself, matching a bill to a bank line (phase 4).

## Phase 3: sales and customers
- **Customers** (`ledger_customers`, migration 0067): name, VAT number, address, email, days to pay. Archived, never removed.
- **Invoices and credit notes to customers** (`ledger_sales`): posted at once in the sales journal (customers on 400, income on the
  chosen accounts, VAT payable on 451). The invoice number runs without gaps per financial year (`2027/0001`, a lock and a unique
  index) and is its own series, apart from the entry numbers of the sales journal. Money received writes a bank entry (550
  against 400). Receivables are listed by customer and lateness, credit notes taken off. Nothing is sent to the customer: the
  invoice goes by hand for now, and the legal mentions on an invoice are not checked (the law text was not readable).
- **Daily takings** (A9: typed first): by VAT code (VAT included) and by how it was paid, booked as one entry in the sales
  journal (cash on 570; card, voucher and other on the clearing account 580; income by rate on 7000 to 7003; VAT on 451). Both
  sides must add up to the same amount, a day is booked once (take the entry back to book it again), and a day not yet over is
  refused. No table: the entries carry source `takings` and the day.
- **Link with the till** appears only while both parts are on: `GET /books/takings/from-till` (`appsOfPath` names accounting
  and the till) reads the closed sales of the till for a business day, refunds taken off and training left out, and the screen
  fills the figures in to check and book. It changes nothing by itself. With the till off, takings are typed.
- **Not yet in phase 3**: sending an invoice (Peppol or mail), a printed or PDF invoice, matching card payments on 580 to the bank
  (phase 4), a cash difference line.

## Phases (John, A4 and A12)
Phases 1 (books) and 2 (purchases and payables) are built in a row; then John is asked again. Phases 3 to 4 (sales and
customers, bank and cash) follow on his go per step; phases 5 to 8 are decided after phase 4.
