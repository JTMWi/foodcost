import { expect, test, type Page } from "@playwright/test";

// The inventory app (/inventory/) on a phone-sized screen, against its own server and empty database (port 3103):
// a delivery is put in stock, a stocktake is started, one place is counted without signal (the count waits on
// the phone and is sent when the signal is back), and the stocktake is finished. One walk, in order.
test.use({ baseURL: "http://localhost:3103", viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", retries: 0 });

let page: Page;
let dryStore = "";

/** Types an amount into a stepper's field, the way a thumb does: tap, type, tap elsewhere. */
async function setAmount(name: string, value: string) {
  const field = page.getByRole("textbox", { name, exact: true });
  await field.click();
  await field.fill(value);
  await field.blur();
}

test.beforeAll(async ({ browser }) => {
  // A phone set to another time zone than the server's: the new business takes the phone's.
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/Toronto" })).newPage();
  await page.goto("/");
  await page.getByLabel("Your name").fill("Ines Inventory");
  await page.getByLabel("Email").fill("ines@example.com");
  await page.getByLabel("Password", { exact: true }).fill("inventory walk password 31");
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.getByLabel("Business name").fill("Cellar Bar");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();

  // Flour at 12.50 for 25 kg (0.50 a kg), counted in bags of 25 kg, in two places.
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(`/api/kitchen${path}`, { data });
    expect(res.status(), `${path}: ${await res.text()}`).toBe(201);
    return (await res.json()) as { id: string };
  };
  expect(await (await page.request.get("/api/kitchen/options")).json()).toEqual({
    historyKeepMonths: 12,
    timeZone: "America/Toronto",
    vatNumber: "",
    numberFormat: "",
    allergenDisplay: false,
    lookAheadDays: 7,
  });
  const flour = await post("/ingredients", { name: "Flour", pack: { priceCents: 1250, qty: 25, unit: "kg" } });
  const dry = await post("/stock/locations", { name: "Dry store" });
  const cellar = await post("/stock/locations", { name: "Cellar" });
  dryStore = dry.id;
  await post("/stock/items", { ingredientId: flour.id, unit: "kg", packName: "bag", packSize: 25, locationIds: [dry.id, cellar.id] });
});

test("a delivery is put in stock", async () => {
  await page.goto("/inventory/");
  await expect(page.getByRole("heading", { name: "Stock", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "A delivery came in" }).click();
  await expect(page.getByRole("heading", { name: "A delivery came in" })).toBeVisible();

  await expect(page.getByRole("button", { name: "Put it in stock" })).toBeDisabled();
  await page.getByLabel("Item").selectOption({ label: "Flour" });
  await page.getByRole("button", { name: "Put it in stock" }).click();
  await expect(page.getByText("Enter how much.").first()).toBeVisible();

  // The places are listed with what they hold now ("Dry store (0 kg)").
  await expect(page.getByLabel("Put in").locator("option", { hasText: "Dry store" })).toHaveCount(1);
  await page.getByLabel("Put in").selectOption(dryStore);
  await setAmount("bags", "2");
  await page.getByRole("button", { name: "Put it in stock" }).click();
  await expect(page.getByText("2 bags Flour put in Dry store.").first()).toBeVisible();

  // 2 bags of 25 kg at 0.50 a kg: 25.00 on the shelf.
  await page.getByRole("button", { name: "See Flour" }).click();
  await expect(page.getByRole("heading", { name: "Flour" })).toBeVisible();
  await expect(page.locator(".fc-line", { hasText: "In all" })).toContainText("2 bags");
  await page.goto("/inventory/");
  await expect(page.getByText(/25[.,]00/)).toBeVisible();
  // The inventory app shows what stock is worth to those who may see it, and never a price per item.
  await expect(page.getByText(/12[.,]50/)).toHaveCount(0);
});

test("a place counted without signal is kept on the phone, sent later, and the stocktake is finished", async () => {
  await page.goto("/inventory/");
  await page.getByRole("button", { name: "Start a stocktake" }).click();
  await expect(page.getByText(/0 of 2 counted/)).toBeVisible();
  await page.getByRole("button", { name: "Dry store 0/1" }).click();
  await expect(page.getByRole("heading", { name: "Dry store" })).toBeVisible();

  // Down in the cellar: no signal.
  await page.context().setOffline(true);
  await page.getByRole("button", { name: /^Flour/ }).click();
  await setAmount("Flour, bags", "1");
  await setAmount("Flour, loose kg", "20");
  await expect(page.getByText("45 kg in all")).toBeVisible();
  await page.getByRole("button", { name: "Save count" }).click();
  await expect(page.getByRole("button", { name: /^Flour/ })).toContainText("counted");
  await expect(page.getByRole("status")).toContainText("1 count kept on this phone. No signal: they'll be sent when it's back.");

  // The page is opened again without signal: the app and the waiting count are still there.
  await page.reload();
  await expect(page.getByRole("status")).toContainText("1 count kept on this phone.");

  await page.context().setOffline(false);
  await expect(page.getByRole("status")).toHaveCount(0, { timeout: 15_000 });

  // 50 kg expected, 45 counted: 5 kg short, 2.50 at 0.50 a kg. The cellar was not counted and keeps its amount.
  await page.getByRole("button", { name: "Review and finish" }).click();
  await expect(page.getByRole("heading", { name: "Check and finish" })).toBeVisible();
  await expect(page.getByText("1 of 2 places counted.")).toBeVisible();
  await expect(page.getByText("expected 50, counted 45 kg")).toBeVisible();
  await expect(page.locator(".fc-figure")).toContainText(/2[.,]50/);
  await expect(page.locator(".fc-figure")).toContainText("less than expected");
  await expect(page.getByText("Not counted (1)")).toBeVisible();
  await page.getByRole("button", { name: "Finish stocktake" }).click();
  await expect(page.getByRole("heading", { name: "Finished" })).toBeVisible();

  await page.getByRole("button", { name: "Back to the start" }).click();
  await expect(page.getByRole("heading", { name: "Earlier stocktakes" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start a stocktake" })).toBeVisible();
  // Stock is now what was counted: 45 kg at 0.50.
  await expect(page.getByText(/22[.,]50/)).toBeVisible();
});
