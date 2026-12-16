# 0035 Accounting: the books

Date: 2026-12-16 · Status: accepted (phase 1 built; later phases wait for John's go)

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

## Phases (John, A4 and A12)
Phases 1 (books) and 2 (purchases and payables) are built in a row; then John is asked again. Phases 3 to 4 (sales and
customers, bank and cash) follow on his go per step; phases 5 to 8 are decided after phase 4.
