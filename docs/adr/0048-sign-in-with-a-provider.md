# 0048. Sign in with a provider (Google first), through an invitation

Status: Accepted (John, 28 and 29 Dec 2026)

## Context

Staff sign up from an invitation link with an email address and a password. John asked whether they could use Google (later
Microsoft, Apple) instead. Better Auth, which ADR 0003 chose, already supports these providers, so nothing is replaced. The rules
around it are ours: until now the invitation check ran only on `/sign-up/email`, "password again" and two-step sign-in assume a
password, and each self-hosted server needs its own registration with the provider.

## Decision

- Optional per server: Google is offered only where `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set (`.env` or the settings
  file; the secret is listed in `SECRETS`). `GET /api/setup` names the offered providers in `signInWith`; the join page shows
  "Continue with Google" only then.
- The invitation rule holds for a provider too. `user.validateUserInfo` (`packages/auth/src/auth.ts`) refuses, and writes
  `sign_up.refused` to the security log, when the provider does not vouch for the email address, when no one is invited at that
  address (open, not expired), or when the server has no account yet (the first account is made with an email and a password).
  It throws on any mistake, so a bug refuses and never lets anyone in. Sign-ins and links of an existing person need a verified address too.
- A person who already has a password account is the same person when Google vouches for the same address (`accountLinking`, Google only).
- A Google sign-in alone counts as the back office second step: no Foodcost 6-digit code is asked after it (John, 28 Dec). The
  library asks for that code only on password sign-in, so a person who turned it on is not asked when they use Google.
- Owners and admins keep a password (John): an invitation for the role `owner` or `admin` is refused for a provider
  (`needs_password`) and the join page says to choose a password.
- Phase 3, "password again" for a person with no password: `signInMethodsOf` (`packages/auth/src/sign-in-methods.ts`) says whether a
  login has a password account (`credential`) and which providers. `GET /confirm-password` answers `method` (`password` or
  `provider`), `provider` and `fresh`; `POST /confirm-password` with `{ provider: true }` confirms a login that has a provider and
  no password when its session is a new one made in the last 5 minutes (`PROVIDER_FRESH_MS`; a new sign-in is a new session, so an
  older session or a stolen cookie never counts). Otherwise the app sends the person to the provider again and back to the same
  page, and the next try is confirmed at once. Confirmed for 10 minutes like a typed password, logged as `password_confirm.ok`
  with `with: google`; a refusal is `password_confirm.failed` with `reason` `provider_stale` or `has_password`. A person with a password is always
  asked for it. `hasTwoStep` (back office door) is true for a login with no password at all, which can only get in through the provider.
  The Team screen shows how each person signs in (`signIn` on `GET /team`).
- Later phases (see the plan): Microsoft, Apple, typing the Google secret on Server settings, passkeys.

## Costs

- Every owner makes a Google client and needs an https address (Google refuses plain http for a server).
- A Google account without two-step sign-in is as weak a door to the back office as its owner makes it.
