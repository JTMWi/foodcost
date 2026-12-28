import { expect, test, type Page } from "@playwright/test";

// Layout rules that no screen test can see, because they need real layout: the black band (`.fc-header`) starts at
// the top and is as tall on every page of every app, a page has at most one filled main button in its bar, the
// selected item of a menu is marked, nothing scrolls sideways on a phone, and the page body keeps its width at a desk.
// Own server and empty database (port 3106). Every page is measured first and judged after, so one run lists every fault.
test.use({ baseURL: "http://localhost:3106" });
test.describe.configure({ mode: "serial", retries: 0 });

const OWNER = { name: "Lena Layout", email: "lena@example.com", password: "layout walk owner password 1" };

// The pages to look at, by app. A new screen of the main menus is added here.
const PAGES = [
  { app: "web", path: "/#home" },
  { app: "web", path: "/#recipes" },
  { app: "web", path: "/#prices" },
  { app: "web", path: "/#menu" },
  { app: "web", path: "/#stock" },
  { app: "web", path: "/#account" },
  { app: "admin", path: "/admin/" },
  { app: "admin", path: "/admin/#team" },
  { app: "admin", path: "/admin/#roles" },
  { app: "admin", path: "/admin/#screens" },
  { app: "admin", path: "/admin/#menus" },
  { app: "shifts", path: "/shifts/" },
  { app: "inventory", path: "/inventory/" },
];
const SIZES = [
  { name: "phone", width: 390, height: 844 },
  { name: "desk", width: 1280, height: 900 },
];
const TOLERANCE = 1; // pixels

type Look = {
  app: string;
  path: string;
  size: string;
  bandTop: number | null;
  bandHeight: number | null;
  filledInBar: number;
  current: number;
  sideways: number;
  backTexts: string[];
  bodyWidth: number | null;
  navs: string[];
};

async function measure(page: Page): Promise<Omit<Look, "app" | "path" | "size">> {
  return page.evaluate(() => {
    const band = document.querySelector<HTMLElement>(".fc-header");
    const r = band?.getBoundingClientRect();
    const bar = document.querySelector(".fc-header__action-menu");
    const filled = bar ? [...bar.querySelectorAll(".fc-button")].filter((b) => !b.classList.contains("fc-button--secondary")).length : 0;
    const body = document.querySelector<HTMLElement>(".fc-screen__body, main");
    const back = [...document.querySelectorAll("a:not(.fc-backlink), button:not(.fc-backlink)")]
      .map((e) => (e.textContent ?? "").trim())
      .filter((t) => /^(←\s*)?back to\b/i.test(t));
    return {
      bandTop: r ? Math.round(r.top) : null,
      bandHeight: r ? Math.round(r.height) : null,
      filledInBar: filled,
      current: document.querySelectorAll('nav [aria-current="page"], nav [aria-current="true"]').length,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      backTexts: back,
      navs: [...document.querySelectorAll("nav")].map(
        (n) =>
          `${n.getAttribute("aria-label")}: ${[...n.querySelectorAll("a,button")].map((a) => (a.textContent ?? "").trim() + (a.getAttribute("aria-current") ? "*" : "")).join(" | ")}`,
      ),
      bodyWidth: body ? Math.round(body.getBoundingClientRect().width) : null,
    };
  });
}

test("the layout rules hold on every page, on a phone and at a desk", async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto("/");
  await page.getByLabel("Your name").fill(OWNER.name);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.getByLabel("Business name").fill("Layout Bistro");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();

  // Shift planning is off in a new business: switch it on, or Shifty only shows a "switched off" page with no menu.
  const on = await page.request.put("/api/kitchen/apps", { data: { shifts: true } });
  expect(on.ok(), "switching shift planning on").toBe(true);

  const looks: Look[] = [];
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const p of PAGES) {
      await page.goto(p.path);
      await page.reload();
      // The band is drawn when the page is; wait for it, then for the page to stop loading.
      await page
        .locator(".fc-header")
        .first()
        .waitFor({ state: "attached", timeout: 10_000 })
        .catch(() => undefined);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      looks.push({ app: p.app, path: p.path, size: size.name, ...(await measure(page)) });
    }
  }
  console.log(JSON.stringify(looks, null, 1));

  for (const size of SIZES) {
    const here = looks.filter((l) => l.size === size.name);
    const bands = here.filter((l) => l.bandHeight !== null);
    const first = bands[0]?.bandHeight ?? 0;
    for (const l of here) {
      const who = `${l.app} ${l.path} (${l.size})`;
      expect.soft(l.bandHeight, `${who}: no black band`).not.toBeNull();
      if (l.bandTop !== null) expect.soft(l.bandTop, `${who}: the band starts at the top`).toBeLessThanOrEqual(TOLERANCE);
      if (l.bandHeight !== null)
        expect.soft(Math.abs(l.bandHeight - first), `${who}: band height ${l.bandHeight} against ${first}`).toBeLessThanOrEqual(TOLERANCE);
      expect.soft(l.filledInBar, `${who}: more than one filled button in the bar`).toBeLessThanOrEqual(1);
      expect.soft(l.backTexts, `${who}: a hand-written "Back to" text`).toEqual([]);
      if (size.name === "phone") expect.soft(l.sideways, `${who}: scrolls sideways`).toBeLessThanOrEqual(0);
      // The back office has its own widths for its sidebar page, so only the phone-app family is held to 840.
      if (size.name === "desk" && l.app !== "admin" && l.bodyWidth !== null)
        expect.soft(l.bodyWidth, `${who}: the page body is wider than 840`).toBeLessThanOrEqual(840 + TOLERANCE);
    }
  }
  // The selected item of a menu is marked: exactly one on the pages that have a menu (the phone's home has the bar).
  for (const l of looks)
    expect.soft(l.current, `${l.app} ${l.path} (${l.size}): no menu item is marked as selected`).toBeGreaterThanOrEqual(1);
});
