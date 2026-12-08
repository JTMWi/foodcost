# Foodcost (rewrite, `next` branch)

This branch holds the rewrite of Foodcost as a TypeScript monorepo. The current app
still runs from `main`; on this branch its code lives in [`legacy/`](legacy/) for reference
and for the characterisation tests that guard the port.

| Folder | What it is |
| --- | --- |
| `packages/ui` | Design system: theme tokens (3 themes × light, dark, high contrast), shared components |
| `packages/db` | Database layer: Kysely on SQLite or PostgreSQL, migrations, per-company isolation, event log |
| `packages/auth` | Sign-in: Better Auth with companies, roles, invitations, two-factor; device tokens |
| `apps/preview` | A small page to try every theme on a phone, with sample data |
| `legacy/` | The current app, unchanged |
| `docs/adr` | Architecture decision records |

## Working on it

Needs Node 24 and pnpm (`corepack enable` picks the version from `package.json`).

```sh
pnpm install
pnpm check      # type check and tests (set FOODCOST_TEST_PG_URL to also test on PostgreSQL)
pnpm build
pnpm --filter @foodcost/preview dev
```

After changing `packages/ui/src/tokens.ts`, run `pnpm --filter @foodcost/ui tokens` to regenerate
`tokens.css`; a test fails if you forget.

Licensed under GPL-3.0, see [LICENSE](LICENSE).
