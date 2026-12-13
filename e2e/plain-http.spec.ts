import { expect, test } from "@playwright/test";
import { PLAIN_HTTP } from "../playwright.config";

// A kitchen that opens Foodcost at an address like http://192.168.1.10:8081 is on plain http: the browser
// gives no crypto.randomUUID, no camera and no service worker there. Recording stock must still work, and
// the scanner must say why the camera is off.
test.use({ baseURL: PLAIN_HTTP });

test("on plain http: stock use is recorded and the scanner says it needs https", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your name").fill("Plain Http");
  await page.getByLabel("Email").fill("plain@example.com");
  await page.getByLabel("Password", { exact: true }).fill("plain http only password 42");
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.getByLabel("Business name").fill("Cellar Kitchen");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();

  // This really is the situation the test is about.
  expect(
    await page.evaluate(() => ({ secure: window.isSecureContext, uuid: typeof crypto.randomUUID, camera: !!navigator.mediaDevices })),
  ).toEqual({ secure: false, uuid: "undefined", camera: false });

  // Set up through the API, from the page itself (only the browser knows the name foodcost.test).
  const post = (path: string, data: unknown) =>
    page.evaluate(
      async ([p, d]) => {
        const res = await fetch(`/api/kitchen${p}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(d),
        });
        return { status: res.status, body: (await res.json()) as { id: string } };
      },
      [path, data] as const,
    );
  const flour = await post("/ingredients", { name: "Flour", pack: { priceCents: 1250, qty: 25, unit: "kg" } });
  const bread = await post("/recipes", { name: "Bread", servings: 10, lines: [{ ingredientId: flour.body.id, qty: 500, unit: "g" }] });
  expect(bread.status).toBe(201);

  await page.goto("/#stock/used");
  await expect(page.getByRole("heading", { name: "Take stock off" })).toBeVisible();
  await page.getByLabel("Recipe").selectOption({ label: "Bread" });
  await page.getByRole("button", { name: "Take it off stock" }).click();
  await expect(page.getByText(/Made 1 Bread\./)).toBeVisible();

  await page.goto("/#stock/scan");
  await page.getByRole("button", { name: /camera/i }).click();
  await expect(page.getByText(/only works when Foodcost is opened over https/)).toBeVisible();
});
