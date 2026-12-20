# 0035 Accounting: the books

Date: 2026-12-16 · Status: accepted (phases 1 to 4 built; phase 5 and later wait for John's answer)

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

## Phase 4: bank and cash
- **Statement files only** (A6): `bank-read.ts` reads CODA, CAMT.053 (XML) and CSV into lines (date, signed amount in cents, the other side,
  message). Pure and size-limited (12 MB, 20,000 lines); a line it cannot read is listed as skipped with the reason, never guessed. CAMT
  files with their own entity declarations are refused; pending and foreign-currency lines are left out and said so. The CODA and CAMT layouts
  follow the published formats but were checked here only against hand-made files, not a real bank file: try one early.
- **Bank lines** (`ledger_bank_lines`, migration 0068): kept as `open`, `booked` or `ignored`; a fingerprint (own account, date, amount, other
  side, message, and a count for identical lines in one file) makes a second or overlapping file add nothing. Upload route: raw body,
  Content-Length required, 12 MB.
- **Suggest, never book**: `listBankLines` suggests a bill (money out), an invoice (money in) or a credit note by the number in the message,
  the name, and the amount; and an account for words like card payout (clearing 580), bank charges (656) and interest. A person books each line
  (`bookBankLine`): against a bill or an invoice (through `payBillEntry` and `receiveSaleEntry`, so it counts as paid) or against an account
  (bank entry on 550). A booked line is final; a mistake is corrected by reversing its entry. A line can be set aside and put back.
- **Cash book**: the cash account (570) with a running balance for a period, plain moves (`cashMove`: a deposit to the bank, a withdrawal, a
  small expense, cash received) in the cash journal, and a count (`ledger_cash_counts`): what was counted beside what the books expected on
  that day; a difference is its own entry, a shortage on 613 and a surplus on 740 unless another account is typed.
- **Not yet**: matching card payouts on 580 to the days' card takings, matching by the supplier's IBAN, VAT on a cash expense, a bank
  balance check against a statement's closing balance, a bank feed (A6), books in the backup file.

## Phases (John, A4 and A12)
Phases 1 (books) and 2 (purchases and payables) are built in a row; then John is asked again. Phases 3 to 4 (sales and
customers, bank and cash) follow on his go per step; phases 5 to 8 are decided after phase 4.

## Phase 5: VAT return

`vat-return.ts` works a month or quarter out from posted lines: net sales by VAT code to grids 03/02/01/00 (A/B/C/D), VAT on 451 to grid 54 and on 411 to 59, credit notes (found through `ledger_sales` and `ledger_bills` of kind credit) to 49/64 and 85/63, purchases to 81 (goods), 82 (other) and 83 (investments) by account, results 71 and 72. Settlement entries (source `vat-return`) are left out so a filed period still reads the same. `fileVatReturn` posts one entry in the miscellaneous journal on the last day of the period (451 and 411 to 450 or 412) and writes `ledger_vat_returns` (migration 0069); a period is filed once, and only when it is over. `intervatFile` writes the Intervat XML in ISO-8859-1 from declarant details typed each time and never kept. Decision A8 stands: the file is uploaded by hand.

Doubts, listed on the screen and in the changelog: the XML structure comes from vendor documentation and is unverified; grids 44-48, 55-57, 61, 62, 86-88 and 91 are not computed; sales under code X are in no grid.

## Phase 6: wages

A10 stands: no pay engine. `wages.ts` reads the social secretariat's accounting file (CSV; account, debit and credit or one signed amount, optional date and description), adds lines per account, and saves one balanced draft in the miscellaneous journal (`source` `wages`, `source_id` = a hash of date and amounts, so the same file is refused twice and no table or migration is needed). A person posts it. Accounts are matched by code, a six-digit code to its three-digit account when the rest is zeros; an unknown account refuses the file. Doubt: the real files of Partena, Securex, Acerta or SD Worx were not seen, so the layout is a guess to be corrected with a sample.

## Phase 7: year end

`year-end.ts`: `yearEndCheck` lists blockers (drafts, earlier years open) and things to look at (open bank lines, unpaid bills and invoices, months with VAT lines no filing covers) with the year's income (class 7), costs (class 6) and result. `closeAndCarry` posts one opening entry on the first day of the next year (made with `addYear` when missing; source `opening`, `source_id` the closed year): balances of classes 1 to 5, and the result to 140 or 141, then `closeYear`. The closed year is not zeroed (posted entries are locked), so the P&L accounts of the next year start empty and the old year stays readable as it was. The password is asked again. Not built: depreciation and accruals, appropriation of the result, annual accounts and the tax return (the accountant's, A2).

## Phase 8: figures across the parts

`figures.ts` reads only. `monthlyFigures` gives income (class 7), food and drink (600, 601, 604), staff (62x), other costs and result per month from posted entries. `tillAgainstBooks` sets the `till.sale` events (refunds off, training left out) against the entries with source `takings`, per month, and lists days with till sales and no takings entry. The till part is its own route (`/books/figures/till`, `appsOfPath` names accounting and the till) so the books' own figures work with the till off, and a case in `optional-parts.test.ts` checks it. Not built: roster labour cost against sales and recipe cost against the books (labour money has its own `hr read` rules, and the books' staff cost already follows the wage journal); a reversal of a takings entry is not netted against the till.

## The books in the business backup

A new part `books` (letter `b`) joins the seven backup parts, so a hand-made backup can be of the books alone and "everything" now means eight. All `ledger_*` tables are in the file except `ledger_supplier_details` (a supplier's VAT number and address beside a sealed IBAN that would not open on another server, and a row with no id of its own; the nightly copy of the whole database holds it, and the bills carry the supplier's name). Rules at restore (`restore.ts`): only into the business the file came from (as production plans), and only while this business's books are empty (no entry, customer, bill, sale, bank line, cash count or VAT return); then the starting chart made by set-up is replaced by the file's chart, entries go in as drafts with their lines and are posted last (the database refuses lines for a posted entry and any change to a posted one), and the records that name an entry follow. Otherwise the books are left as they are and the restore says so. There is no merging of books: a posted entry can never be written again. A bill whose supplier is not here keeps the supplier's name and loses the link. Written with plain statements, not in the change history: Undo leaves them, the safety copy before a restore holds them.

## The invoice as a document

A sales invoice is shown as a page from what the books already hold: the lines are the posted entry's lines that carry a VAT code (description, net amount, VAT from the rate on that date). No new table. The seller's details are the company setting `books.seller` (`invoice.ts`: `getSeller`, `setSeller`, `invoiceOf`), part of the books in the backup. The page is printed or saved as PDF by the person; mailing it waits until the mailer can carry an attachment. Amounts only: no quantity or unit price, no structured payment message.

## The Peppol file (amendment, 20 December, John: "Go ahead and build that")

An issued invoice or credit note can be downloaded as a Peppol file (`peppol.ts`; `GET /books/sales/:id/peppol`, `books read`; `?reference=` sets the buyer reference, default the invoice number). Foodcost sends nothing and is no access point (step B of the plan: A the printed invoice for private customers, B this file, C an access point only if companies are invoiced often). Choices:

- Format: Peppol BIS Billing 3.0 in UBL 2.1. Customization `urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0`, profile `urn:fdc:peppol.eu:2017:poacc:billing:01:1.0`. Invoice type 380, credit note 381 (its own `CreditNote` root).
- Addressing: scheme `0208` (the Belgian enterprise number: the ten digits of the BE VAT number) for both parties. Foreign customers and other schemes are not built.
- Addresses are typed as free text, so the file reads them: the street on the first lines, the postcode and town on the last ("1000 Brussels"). An address that does not read that way is refused with a sentence.
- One line per invoice line with quantity 1 (unit C62) and the net amount; the books hold no quantity or unit price. VAT category S only. A line without VAT is refused (it needs an exemption reason that is not built).
- VAT is worked out again per rate (net times percent, rounded). The books round VAT per line, so the two can differ by a cent; the file is then refused with a message rather than written wrong. Issue the invoice again with a cent moved.
- Payment: bank transfer (code 30) with the seller's IBAN and the invoice number as the payment reference; without an IBAN, code 1 (not defined).
- The buyer reference (required by the Belgian profile) defaults to the invoice number.
- Company quotes (ADR 0038) are invoiced once the contact has a Belgian VAT number.

**Not verified:** the file was written from our own reading of the specification and tested only against our own checks. It was not run through the official Peppol/EN 16931 validation rules (schematron) or sent through an access point. Before relying on it, validate one real invoice with your access point's validator and tell us what it says.

