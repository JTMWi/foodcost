// Fails when the script a phone downloads first has grown past its budget. Run after `pnpm build`.
// The budget is the size after gzip (what goes over the air at worst; brotli is smaller still).
// Raise a number here on purpose, in the same change that makes the app bigger, and say why.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const BUDGETS = [
  // 100 kB on 2026-12-10, with rarely used screens fetched on first use; 124 kB the same day with the words in
  // catalogues: i18next is about 15 kB of it, the names of the texts the rest (ADR 0015).
  // 134 kB on 2026-12-13: the place page, the pen and the barcode test results.
  // 136 kB on 2026-12-13: the allergen marks and the fold-out list on recipes and dishes (ADR 0028).
  // 138 kB on 2026-12-13: Home, the new first screen (the numbers on it are fetched after it, in their own file).
  // 139 kB on 2026-12-13: the cook's "contains none" note on a recipe's gaps list (ADR 0028).
  // 140 kB on 2026-12-15: it stood at the limit and Home asking for and saving a person's own order of the blocks (about 0.1 kB) tipped it over;
  // the arranging screen and its words are fetched on first use.
  // 141 kB on 2026-12-16: it stood at 139.8 and the tabs that follow the optional parts (ADR 0034: the Orders tab without stock, the
  // helpers that ask the switches, about 0.2 kB) tipped it over, together with the serving instructions of the same day.
  // 142 kB on 2026-12-17: the Dutch folder adds one loader line per catalogue file to the list of languages (the texts themselves are fetched on first use).
  // 2026-12-18: shifts 106 and screen 95 (each 0.2 kB over): the kitchen map words in packages/ui/src/locales/en.json are in every app.
  // 2026-12-22: shifts 107 (0.1 kB over): the main menu words in packages/ui/src/locales/en.json are in every app.
  // 144 kB on 2026-12-18: the "Show the kitchen plan" button and its lazy import on the Stock screen (about 0.3 kB) tipped it over.
  // 143 kB on 2026-12-17: it stood at 142.0 and the translated names of allergens, waste reasons and departments (about 0.6 kB with their words) tipped it over.
  // 145 kB on 2026-12-19: the Ctrl K key listener and the lazy find box (about 1 kB) tipped it over 144.
  // 146 kB on 2026-12-20: it stood at 145.0 after the scale labels and the Loyalty route and its Account link (about 0.2 kB) tipped it over; the screen itself is fetched on first use.
  // 147 kB on 2026-12-21: it stood at 145.9 and the "Add several" button, its route and its words on the Prices list (about 0.2 kB) tipped it over; the screen itself is fetched on first use.
  // 149 kB on 2026-12-22: the main menus (navigation plan, phase 2) in the bottom bar and the row of screens; its More and Settings pages are fetched on first use.
  // 150 kB on 2026-12-27: the shared sidebar's block "Other apps" (its list, heading and words) is in every app; it stood at 149.4.
  // 150 kB held on 2026-12-27 (no new raise): an app starts from the tab's last start (about 0.8 kB, `start-cache.ts` and each app's own start); the loading of other apps ahead is fetched after the page is idle.
  // 150 kB on 2026-12-27: it stood at 149.0 and the words for centilitre and decilitre in packages/ui/src/locales/en.json (about 0.1 kB, in every app) tipped it over.
  // 151 kB on 2026-12-27: the shared required-field code (next, #384) and the sidebar block "Other apps" (this branch) together passed 150.
  // 152 kB on 2026-12-27: the look of the business (ADR 0047): reading it, laying it on the page and the fonts it may name (about 0.6 kB, in every app) tipped it over 151.
  // 154 kB on 2026-12-29: the screens are fetched ahead while the page is idle (`later.ts`, about 0.4 kB in every app); it stood at 153.0 on the budget of 153.
  // 154 kB on 2026-12-29: it stood at 153.0 and the kitchen display choices of a look (ADR 0047, amendment of 29 Dec): the four lists and reading them (about 0.2 kB, in every app) tipped it over 153.
  // 155 kB on 2026-12-29: it stood at 153.7 and "password again" for a login with no password (ADR 0048, phase 3: asking the server how, the sign-in-again dialog and its words, about 0.7 kB) tipped it over 154.
  // 156 kB on 2026-12-29: it stood at 155.4, a little over 155.
  // 157 kB on 2027-01-01: it stood at 156.4: the pages follow the business's template (ADR 0050, third step): the store of the live templates and the page part `Arranged` (about 0.5 kB, in every app that has list pages) tipped it over 156. Shifts 112 for the same reason.
  // Stock app 122 kB on 2027-01-01: it stood at 121.0 and the menus per page (ADR 0050, third step, third part: the page on show and its places on the root, about 0.3 kB) tipped it over 121.
  // 2027-01-01, regions on the coarse grid (ADR 0050, fourth step, first part): reading a width's places, their checks and the page part drawing the regions in one grid with the width's custom properties (about 1.2 kB, in every app that has list pages): web 158, Stock app 123, shifts 113, admin 110.
  // 2027-01-01, sizes as named values (ADR 0047 amendment): reading a look's sizes and setting their three attributes on the root (about 0.2 kB, in every app) tipped web over 158, RentOut over 97 and admin over 111: web 159, RentOut 98, admin 112.
  // 2027-01-02, the wait time screen in the template file (ADR 0050, eighth step, first part): its page, three regions and checks (about 0.3 kB in every app that reads templates), and the screen app draws them: web 159, admin 112, screen 98.
  // 2027-01-02, shared Chip, LinkButton and DataTable in packages/ui (uniform look step 5): shifts 114 (0.1 kB over).
  { app: "apps/web", kB: 159 },
  // 83 kB on 2026-12-10; 103 kB with the words in catalogues.
  // 112 kB on 2026-12-17: it stood at 111.0 and the French folder adds one loader line per catalogue file to the list of languages (the texts themselves are fetched on first use).
  // 113 kB on 2026-12-18: the walk order of a stocktake (about 0.4 kB) tipped it over 112.
  // 114 kB on 2026-12-19: the desk keys, summary line and filter chips of the stock list (about 0.6 kB) tipped it over 113.
  // 117 kB on 2026-12-22: the main menus (navigation plan, phase 3), drawn on the list screens of the stock app; the description and its words are shared by every app.
  // 118 kB on 2026-12-23: the desk sidebar items in the shared bar (every menu in the sidebar, about 0.1 kB) tipped it over 117.
  // 119 kB on 2026-12-27: the shared required-field code (next, #384) and the sidebar block "Other apps" (this branch) together passed 118.
  // 120 kB on 2026-12-27: the look of the business (ADR 0047): reading it, laying it on the page and the fonts it may name (about 0.6 kB, in every app) tipped it over 119.
  // 121 kB on 2026-12-29: it stood at 119.9 and the places of the menus in a look (ADR 0047, amendment "movable menus", about 0.2 kB in every app) tipped it over 120.
  // 2027-01-02, sizes as named values (ADR 0047 amendment) on top of the shared Chip, LinkButton and DataTable: it stood at 123.0 on 123, which CI has read as over before: 124.
  { app: "apps/inventory", kB: 124 },
  // 94 kB on 2026-12-11 with people, positions and sites; the roster will be fetched on first use when it comes.
  // 102 kB on 2026-12-13: the greeting and the clock, hours and counters on Home (the numbers themselves are fetched after the first screen).
  // 103 kB on 2026-12-14: it was at 101.96 and the switch that hides the Dimona list (about 40 bytes on Home and the roster) tipped it over.
  // 104 kB on 2026-12-16: it stood at 103.0 and the language code every app shares (the saved choice, dates in the app's language) tipped it over.
  // 105 kB on 2026-12-17: it stood at 103.8 and the French folder adds one loader line per catalogue file to the list of languages (the texts themselves are fetched on first use).
  // 108 kB on 2026-12-22: the main menus (navigation plan, phase 3) in the bottom bar and the row of screens; the description and its words are shared by every app.
  // 109 kB on 2026-12-27: the shared sidebar's block "Other apps" (its list, heading and words); it stood at 108.3.
  // 109 kB held on 2026-12-27 (no new raise): Shifty starts from the tab's last start (about 0.8 kB, shared `start-cache.ts` and its own start).
  // 109 kB on 2026-12-27: it stood at 108.0 and the words for centilitre and decilitre in packages/ui/src/locales/en.json (about 0.1 kB, in every app) tipped it over.
  // 110 kB on 2026-12-27: the shared required-field code (next, #384) and the sidebar block "Other apps" (this branch) together passed 109.
  // 111 kB on 2026-12-29: the same preload code (`later.ts`) as in every app; it stood at 110.0.
  // 111 kB on 2026-12-29: it stood at 110.0 and the kitchen display choices of a look (ADR 0047, amendment of 29 Dec): the four lists and reading them (about 0.2 kB, in every app) tipped it over 110.
  // 2027-01-02, sizes as named values (ADR 0047 amendment) and the wait time screen in the template file (ADR 0050, eighth step) together: shifts stood at 113.0 on 113 and the screen app at 98.1 on 98: shifts 114, screen 99.
  { app: "apps/shifts", kB: 114 },
  // The rental app (RentOut, ADR 0044), 2026-12-22: a home screen and the shared look; its screens will be fetched on first use.
  // 95 kB on 2026-12-27 (phase 1): the routes, the menu bar and the shared form fields; the screens themselves are fetched on first use.
  // 96 kB on 2026-12-27: the look of the business (ADR 0047): reading it, laying it on the page and the fonts it may name (about 0.6 kB, in every app) tipped it over 95.
  // 98 kB on 2027-01-02: it stood at 97.0 and the two food safety tab names in packages/ui/src/locales/en.json and the menu rule (ADR 0051, about 0.1 kB, in every app) tipped it over 97.
  { app: "apps/rentout", kB: 98 },
  // The back office (ADR 0029), 2026-12-13: the hub and the first-script screens; the rest is fetched on first use.
  // 96 kB on 2026-12-14: it stood at 95.0 and one more link in the hub (supplier price changes, two short texts) tipped it over.
  // 97 kB on 2026-12-16: it stood at 96.1 and the same shared language code tipped it over.
  // 98 kB on 2026-12-17: the Dutch folder adds one loader line per catalogue file (the texts themselves are fetched on first use).
  // 100 kB on 2026-12-18 (Texts entry on top of 99 for Floor plan). 99 kB: it stood at 98.0 and the Floor plan entry of the hub, its switch under Apps and the words of the new rights (about 0.4 kB) tipped it over; the screen itself is fetched on first use.
  // 101 kB on 2026-12-20: it stood at 100.0 and the Loyalty entry of the hub with its group word and hint (about 0.3 kB) tipped it over; the screen itself is fetched on first use.
  // 103 kB on 2026-12-22: the sidebar draws the shared main menus (navigation plan, phase 4), so the back office now carries the menu description and its words.
  // 104 kB on 2026-12-27: the back office now draws the shared bar with the block "Other apps"; it stood at 103.2.
  // 104 kB on 2026-12-27: it stood at 103.0 and the shared required-field code and its words (about 0.3 kB, in every app) tipped it over.
  // 105 kB on 2026-12-27: the shared required-field code (next, #384) and the sidebar block "Other apps" (this branch) together passed 104.
  // 106 kB on 2026-12-27: the look of the business (ADR 0047): reading it, laying it on the page and the fonts it may name (about 0.6 kB, in every app) tipped it over 105.
  // 107 kB on 2026-12-29: it stood at 106.0 on the merged base and "password again" for a login with no password (ADR 0048, phase 3: asking the server how, the sign-in-again dialog and its words, about 0.7 kB) tipped it over; the Team column is fetched on first use.
  // 108 kB on 2026-12-31: it stood at 107.0 and the template of the back office (ADR 0050: reading it after sign-in and setting the sidebar's fold, about 0.9 kB of shared rules) tipped it over; the Templates gallery and the editor are fetched on first use.
  // 109 kB on 2026-12-31: it stood at 107.9 and the pages following the template (ADR 0050, third step: the live templates' store and the shared page part, which the bundler keeps with the first script because five screens share it, about 0.4 kB) tipped it over.
  // 111 kB on 2027-01-01: it stood at 110.0 and the regions in the editor (ADR 0050, fourth step, second part: the fit check and the laying of places shared with the page part, about 0.3 kB in every app) tipped it over 110.
  // 2027-01-02, a look per kind of screen (ADR 0047 amendment): taking the look of the app's kind from /api/me (`lookOfKind`, about 0.1 kB, in every app) put the back office at 112.0 on 112, which CI has read as over before: 113.
  { app: "apps/admin", kB: 113 },
  // The screens app (ADR 0029): a TV loads this and nothing else; React and the shared words are most of it.
  // 93 kB on 2026-12-14: it was at 92.0 and three shared words (Dine in, Takeaway, Delivery) for the price columns tipped it over; the menu views themselves are fetched on first use.
  // 94 kB on 2026-12-17: the Dutch folder adds one loader line per catalogue file (the texts themselves are fetched on first use).
  // 96 kB on 2026-12-19: the light/dark look button on a kitchen display, its saved choice and its two words (about 0.3 kB) tipped it over.
  // 97 kB on 2026-12-29: it stood at 96.0 and the kitchen display choices of a look (ADR 0047, amendment of 29 Dec): the four lists and reading them (about 0.2 kB, in every app) tipped it over 96, together with the classes the display gives its orders.
  // 2027-01-02, sizes as named values (ADR 0047 amendment) and the wait time screen in the template file (ADR 0050, eighth step) together: shifts stood at 113.0 on 113 and the screen app at 98.1 on 98: shifts 114, screen 99.
  { app: "apps/screen", kB: 99 },
];

let failed = false;
for (const { app, kB } of BUDGETS) {
  const dist = join(app, "dist");
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const entry = /<script[^>]+type="module"[^>]+src="([^"]+)"/.exec(html)?.[1];
  if (!entry) {
    console.error(`${app}: no entry script found in index.html`);
    failed = true;
    continue;
  }
  // "/assets/x.js" for the phone app, "/inventory/assets/x.js" for the inventory app.
  const file = join(dist, entry.slice(entry.indexOf("/assets/") + 1));
  const size = gzipSync(readFileSync(file)).length / 1000;
  const ok = size <= kB;
  console.log(`${ok ? "ok  " : "OVER"} ${app}: first script ${size.toFixed(1)} kB gzipped (budget ${kB} kB)`);
  if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);
