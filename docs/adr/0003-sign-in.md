# 0003 Sign-in with Better Auth, wrapped in our own package

Date: 2026-12-08 · Status: accepted

## Context
Sign-in, sessions, two-factor and invitations are easy to get subtly wrong, and the target is OWASP ASVS 5.0
Level 2. Several future apps (scheduling, inventory, KDS, POS) must share one sign-in and one list of companies.

## Decision
- Use Better Auth with its organization plugin (organizations are our companies) and two-factor plugin,
  configured only in `packages/auth`. Apps import `@foodcost/auth`, never `better-auth` directly, so the
  library can be swapped behind the same functions.
- Better Auth's tables use our names (`users`, `sessions`, `memberships`, `invitations`, ...) but keep its
  camelCase columns. It shares the `companies` table with our schema and adds `createdAt`, `logo` and
  `metadata` to it. `migrateAuth()` runs after our own migrations.
- Roles are the current app's (admin, manager, cook, viewer) plus owner. `can(role, resource, action)` is the
  one place permissions are decided; a cook never gets prices or costs.
- Only the first person can sign up freely; everyone after that needs an open invitation.
- Passwords 12 to 128 characters, optional breached-password check (needs internet). Sign-in, sign-up and 2FA
  codes are limited to 5 tries a minute per address, stored in the database so limits survive restarts.
  Sessions last 14 days, and sensitive changes need a sign-in from the last 15 minutes.
- Kitchen screens, tills and terminals use device tokens (`fcd_...`, 256 bits, stored as SHA-256), one per
  device, revocable, tied to a site.
- People who work for a company live in `staff`, separate from login accounts, so scheduling and payroll can
  cover staff who never sign in.

## Consequences
- Better Auth's column names differ from ours (camelCase). Queries on its tables go through its API.
- Upgrading Better Auth can add columns; `migrateAuth()` handles that, and CI runs the full sign-in tests on
  SQLite and PostgreSQL.
- Email for invitations is not wired yet: `sendInvitation` is a hook the server will connect to SMTP, with
  the invitation link shown to the admin as a fallback.
