import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Browser smoke test. Run `pnpm build` first: the server hands out the built phone app.
// Each run gets an empty database, so the first visitor is the first user.
const PORT = 3100;
process.env.FOODCOST_E2E_DB ??= join(mkdtempSync(join(tmpdir(), "foodcost-e2e-")), "e2e.db");

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  webServer: {
    // The same Node that runs the tests, so it works where "node" is not on the PATH.
    command: `"${process.execPath}" --disable-warning=ExperimentalWarning apps/server/src/main.ts`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    env: {
      BASE_URL: `http://localhost:${PORT}`,
      PORT: String(PORT),
      BETTER_AUTH_SECRET: "e2e-only-secret-e2e-only-secret-0123456789",
      SQLITE_PATH: process.env.FOODCOST_E2E_DB,
      BACKUP_TIME: "off",
    },
  },
});
