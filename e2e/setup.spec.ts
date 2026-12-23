import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

// A server started with nothing set (no address, no secrets; port 3105): it shows the set-up wizard, takes the
// code it printed, writes its settings file and becomes the real server, where the first account is made. Then
// the owner finds the server settings in the back office. One walk, in order.
const BASE = "http://localhost:3105";
const DIR = process.env.FOODCOST_E2E_SETUP_DIR!;
test.use({ baseURL: BASE, viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", retries: 0 });

test("an empty server is set up in the browser and opens as Shifty", async ({ page }) => {
  // Nothing but the wizard answers.
  expect((await page.request.get("/api/kitchen/recipes")).status()).toBe(503);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Set up this server" })).toBeVisible();
  await expect(page.getByLabel("Address people open")).toHaveValue(BASE);

  await page.getByLabel("Set-up code").fill("AAAA-AAAA");
  await page.getByRole("button", { name: "Shift planning" }).click();
  await page.getByRole("button", { name: "Set up this server" }).click();
  await expect(page.getByLabel("Set-up code")).toHaveAttribute("aria-invalid", "true");

  // The code is in the server's log, and in a file in its data folder.
  await page.getByLabel("Set-up code").fill(readFileSync(join(DIR, "setup-code.txt"), "utf8").trim());
  await page.getByRole("button", { name: "Set up this server" }).click();
  await expect(page.getByRole("heading", { name: "The server is set up" })).toBeVisible();
  const settings = readFileSync(join(DIR, "foodcost.env"), "utf8");
  expect(settings).toMatch(/^BASE_URL=http:\/\/localhost:3105$/m);
  expect(settings).toMatch(/^BETTER_AUTH_SECRET=[0-9a-f]{64}$/m);
  expect(settings).toMatch(/^START_APP=shifts$/m);
  // The seal key on screen is the one in the file.
  const sealKey = /^FOODCOST_SEAL_KEY=(.+)$/m.exec(settings)![1]!;
  await expect(page.getByText(sealKey)).toBeVisible();
  // The code is thrown away a moment after the answer.
  await expect.poll(() => existsSync(join(DIR, "setup-code.txt"))).toBe(false);

  await page.getByRole("button", { name: "I saved the key, continue" }).click();
  // The real server: the first account, under the product's name.
  await expect(page.getByRole("heading", { name: "Set up Shifty" })).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Your name").fill("Wil Wizard");
  await page.getByLabel("Email").fill("wil@example.com");
  await page.getByLabel("Password", { exact: true }).fill("wizard walk password 51");
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.getByLabel("Business name").fill("Corner Bar");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page).toHaveURL(/\/shifts\/$/);
});

test("the wizard is gone for good, and the owner finds the server settings in the back office", async ({ page }) => {
  const again = await page.request.post("/api/setup/server", { data: { code: "AAAA-AAAA" } });
  expect(again.status()).toBe(404);
  await page.goto("/");
  await page.getByLabel("Email").fill("wil@example.com");
  await page.getByLabel("Password", { exact: true }).fill("wizard walk password 51");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/shifts\/$/);
  await page.goto("/#account");
  await page.getByRole("link", { name: "Open the back office" }).click();
  const sidebar = page.getByRole("navigation", { name: "Back office menu" });
  await sidebar.getByRole("link", { name: "Management" }).click();
  await page.getByRole("navigation", { name: "Screens of this menu" }).getByRole("link", { name: "Server", exact: true }).click();
  await expect(page.getByLabel("Address people open")).toHaveValue(BASE);
  await expect(page.getByLabel("App the front page opens")).toHaveValue("shifts");

  await page.getByLabel("Name on the screens").fill("Corner Shifts");
  await page.getByRole("button", { name: "Save" }).click();
  // A change needs the password again.
  const ask = page.getByRole("dialog", { name: "Type your password again" });
  await ask.getByLabel("Password", { exact: true }).fill("wizard walk password 51");
  await ask.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText(/The settings file has changed since the server started/).first()).toBeVisible();
  expect(readFileSync(join(DIR, "foodcost.env"), "utf8")).toMatch(/^PRODUCT_NAME=Corner Shifts$/m);
});
