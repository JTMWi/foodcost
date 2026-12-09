# 0008 One API, reached by the app and by personal API tokens

Date: 2026-12-08 · Status: accepted

## Context
The old app had `/api/v1` with personal tokens (read or write) for scripts and other tools. The rewrite needs the
same, and later apps (scheduling, inventory, POS) will want to reuse company data without a second set of rules.

## Decision
- `/api/v1` serves the same routes as the app's `/api/kitchen` (`kitchenRoutes`), so there is one set of handlers and
  one place where `can()` decides. Only who is asking differs: a session for the app, `Authorization: Bearer fct_…`
  for the API.
- A token belongs to one person in one company (`api_tokens`, only the SHA-256 kept, shown once). Each request
  looks up that person's current role there: a role change applies at once, and a person who leaves the company
  takes their tokens' access with them. A cook's token never sees prices or costs.
- Scope `read` allows GET only; `write` allows what the role allows. Optional expiry (1 to 730 days); 25 live
  tokens per person per company. Making one asks for the password again; owners and admins can revoke anyone's.
- Never by token: backups, password confirmation, the security log, token management and settings that hold keys
  (`APP_ONLY` in `apps/server/src/api-v1.ts`). These need a person in the app.
- 300 requests per minute per token; 20 wrong tokens per minute per address, then refused for the rest of the minute.
  Token creation, revocation and refusals go to the security log.
- `/api/v1/openapi.json` describes the API without a token. The response shapes are the app's own; a change
  that breaks a field the API returns needs a `/api/v2` or a compatible addition.

## Consequences
- New app routes appear in the API automatically, with the same rights. A route that must stay in the app goes
  into `APP_ONLY`, and one that is meant for API users goes into the OpenAPI list.
- Device tokens (`fcd_…`, ADR 0003) stay separate: they stand for a screen or till, not a person.
