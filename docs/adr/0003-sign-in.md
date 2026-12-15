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

## Note, 2026-12-12 (hardening phase 3)
- Who may make a business: `allowUserToCreateOrganization` in `packages/auth/src/auth.ts` says yes only to an owner of at
  least one business, or to someone who has no business at all (the first account, or a person with nothing yet). A cook,
  manager or admin is refused. The library's default was yes for everyone. John chose to keep "no business" open so nobody is
  left without a way in; the cost is that an invited person may make a business of their own before accepting. Each creation
  is a `company.created` line in the security log.
- One door for team changes: of the library's organization routes only `create`, `set-active` and `accept-invitation` are
  reachable (`ALLOWED_ORGANIZATION_ROUTES` in `apps/server/src/app.ts`); the rest answer 404, because team changes have their
  own routes that ask for the password again. A test reads the library's route list and fails for a route nobody decided on.
- Sending a backup out (a new place, a copy to it, a new passphrase) asks for the password again like downloading one, and a
  saved password, key or token never follows a changed address (backup places and Mealie).

## Note, 2026-12-15 (the page for someone in no business)
- The rule above is narrowed: `mayCreateCompany` (`packages/auth/src/auth.ts`) says yes to an owner of at least one business, and to
  someone in no business only while the install has no business at all (the person who starts it). Someone removed from every team, or
  invited and not yet joined, is refused: before this they landed on the "Your business" form and could become the owner of a business
  of their own on somebody else's server.
- They are not left without a way in: `/api/me` sends `mayCreateCompany` for a person in no business, and the phone app then shows
  "No business" (`apps/web/src/screens/NoBusiness.tsx`): ask an owner or admin for a new invitation, with Sign out and Check again. An
  invitation link still works for them as before.
- A second, separate business on one install is made by an owner, who can then invite the other person as its owner.
