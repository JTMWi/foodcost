# 0001 Keep companies apart in code and in the database

Date: 2026-12-08 · Status: accepted

## Context
One installation can hold several companies (John's restaurant and coffeeshop today, paying customers later).
A missing `where company_id = ?` in one query would show one company's prices or recipes to another.
The app must run on SQLite (small self-hosted installs) and PostgreSQL.

## Decision
- Every table that holds a company's data has a `company_id` column. Only tables listed in `SHARED_TABLES`
  (`packages/db/src/schema.ts`) are exempt. A test fails if a new table breaks this rule.
- Feature code reaches company data only through `withCompany(db, companyId, fn)`. Its helpers add the company
  filter to every read, update and delete, and set `company_id` on every insert.
- On PostgreSQL, `withCompany` also sets `app.company_id` for the transaction, and every company table has a
  row-level security policy (forced, so it applies to the table owner too) that only matches that company.
  With no company set, queries see no rows. A test checks that every company table has the policy.
- The app must connect to PostgreSQL as a normal role. Superusers and BYPASSRLS roles skip the policies, so
  `isolationWarning()` reports that to the admin.

## Consequences
- SQLite installs rely on the code wall only. That is acceptable for single-company self-hosting; a hosted
  multi-company service should run on PostgreSQL.
- Migrations that add a company table must call `enableCompanyIsolation` on PostgreSQL.
- Queries that legitimately span companies (sign-in, admin reports) go through the shared tables or a
  dedicated, reviewed function, never through `withCompany`.
