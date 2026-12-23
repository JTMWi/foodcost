import { expect, test } from "@playwright/test";

// The shortest useful walk through the phone app: the first person signs up,
// names their business and adds one ingredient with a price.
test("sign up, create a business, add an ingredient", async ({ page }) => {
  // Nothing the page asks for on load is missing: the icon and the manifest it names are there.
  const missing: string[] = [];
  page.on("response", (r) => {
    if (r.status() === 404 && !r.url().includes("/api/")) missing.push(r.url());
  });
  await page.goto("/");

  // An empty server asks the first visitor to create the first account.
  await expect(page.getByRole("heading", { name: "Set up Foodcost" })).toBeVisible();
  await page.getByLabel("Your name").fill("Smoke Tester");
  await page.getByLabel("Email").fill("smoke@example.com");
  await page.getByLabel("Password", { exact: true }).fill("smoke test only password 42");
  await page.getByRole("button", { name: "Create my account" }).click();

  expect(missing).toEqual([]);
  await expect(page.getByRole("heading", { name: "Your business" })).toBeVisible();
  await page.getByLabel("Business name").fill("Smoke Kitchen");
  await page.getByRole("button", { name: "Start" }).click();

  // Signed in: Home greets, then the recipe list, still empty.
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Kitchen" }).click();
  await page.getByRole("navigation", { name: "Screens of this menu" }).getByRole("link", { name: "Recipes" }).click();
  await expect(page.getByRole("heading", { name: "Recipes" })).toBeVisible();
  await expect(page.getByText("No recipes yet.")).toBeVisible();

  await page.getByRole("navigation", { name: "Screens of this menu" }).getByRole("link", { name: "Ingredients" }).click();
  await expect(page.getByText("No ingredients yet. Add the first thing you buy.")).toBeVisible();
  await page.getByRole("button", { name: "Add an ingredient" }).click();

  await expect(page.getByRole("heading", { name: "New ingredient" })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Flour");
  await page.getByLabel("Price of one pack").fill("12.50");
  await page.getByLabel("How much is in the pack").fill("25");
  await page.getByLabel("Unit", { exact: true }).selectOption("kg");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  // Back on the list: one ingredient, with its price per kg (12.50 / 25 = 0.50).
  await expect(page.getByText("1 ingredient", { exact: true })).toBeVisible();
  const line = page.getByRole("link", { name: /Flour/ });
  await expect(line).toBeVisible();
  await expect(line).toContainText("12.50");
  await expect(line).toContainText("/ kg");

  // It is really saved: still there after a reload.
  await page.reload();
  await expect(page.getByRole("link", { name: /Flour/ })).toBeVisible();

  // At a desk width the buttons of a row sit level: Cancel is not lower than the button beside it.
  await page.setViewportSize({ width: 1200, height: 900 });
  for (const hash of ["#prices/invoices", "#prices/new", "#recipes/new"]) {
    await page.goto(`/${hash}`);
    const row = page.locator(".fc-actions:visible").last();
    await expect(row).toBeVisible();
    const tops = await row.locator(".fc-button").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(tops.length).toBeGreaterThan(1);
    expect(new Set(tops).size, `${hash}: ${tops.join(", ")}`).toBe(1);
  }

  // A phone on its side is short: the navigation takes less than before (it was 72px) and nothing overflows.
  await page.setViewportSize({ width: 667, height: 375 });
  const nav = await page.getByRole("navigation", { name: "Main" }).boundingBox();
  expect(nav!.height).toBeLessThan(56);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // The keyboard's first stop is "Skip to content", which moves focus into the page.
  await page.setViewportSize({ width: 375, height: 700 });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
});
