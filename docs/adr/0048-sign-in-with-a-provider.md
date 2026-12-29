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
- Later phases (see the plan): "password again" for a person with no password, Microsoft, Apple, passkeys.

## Costs

- Every owner makes a Google client and needs an https address (Google refuses plain http for a server).
- A Google account without two-step sign-in is as weak a door to the back office as its owner makes it.
