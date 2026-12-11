import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Browser tests. Run `pnpm build` first: the server hands out the built phone app.
// Each run gets empty databases, so the first visitor is the first user. Each spec file that needs its own
// first user gets its own server (and database): the smoke test on 3100, the team and editing walk on 3101,
// plain http on 3102, the inventory app on 3103, and an install that only plans shifts (START_APP=shifts) on 3104.
// The third is opened as http://foodcost.test:3102, the way a kitchen opens it on its own network
// (plain http, not localhost), where browsers hold back randomUUID, the camera and service workers.
export const PLAIN_HTTP = "http://foodcost.test:3102";
const SERVERS = [
  { port: 3100, db: process.env.FOODCOST_E2E_DB, base: "http://localhost:3100" },
  { port: 3101, db: process.env.FOODCOST_E2E_DB_BASICS, base: "http://localhost:3101" },
  { port: 3102, db: undefined, base: PLAIN_HTTP },
  { port: 3103, db: undefined, base: "http://localhost:3103" },
  { port: 3104, db: undefined, base: "http://localhost:3104", shiftsOnly: true },
];
const dir = mkdtempSync(join(tmpdir(), "foodcost-e2e-"));

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
    // A Chromium already on the machine, when it isn't the one this Playwright version downloads.
    launchOptions: {
      // foodcost.test is this machine, by name: not a secure origin, unlike localhost.
      args: ["--host-resolver-rules=MAP foodcost.test 127.0.0.1"],
      ...(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {}),
    },
  },
  webServer: SERVERS.map(({ port, db, base, shiftsOnly }) => ({
    // The same Node that runs the tests, so it works where "node" is not on the PATH.
    command: `"${process.execPath}" --disable-warning=ExperimentalWarning apps/server/src/main.ts`,
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    env: {
      BASE_URL: base,
      PORT: String(port),
      BETTER_AUTH_SECRET: "e2e-only-secret-e2e-only-secret-0123456789",
      SQLITE_PATH: db ?? join(dir, `e2e-${port}.db`),
      // No nightly backup in the middle of a walk-through: off, except where the walk-through sets how many are kept
      // (3101), and there it is due only in the last minute of the day.
      BACKUP_TIME: port === 3101 ? "23:59" : "off",
      ...(shiftsOnly ? { START_APP: "shifts" } : {}),
    },
  })),
});
