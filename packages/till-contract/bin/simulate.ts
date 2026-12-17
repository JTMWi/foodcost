import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { menuVersionSchema, problems, simulateService, tillClient, TillRefused, type TillEvent } from "../src/index.ts";

/*
 * The till simulator: a pretend till that talks to a Foodcost server over the till contract, to try the routes without a till.
 *
 *   node packages/till-contract/bin/simulate.ts <server address> [--tables 3] [--later 90] [--training] [--state till-simulator.json]
 *
 * The first run shows a code: type it in the back office under Till. The token it then gets is kept in the state file (keep that file
 * to yourself: it is the till's key), so later runs start at once. Each run reads the site and the newest menu version and sends a few
 * tables: an order for the kitchen, then the sale. It signs nothing and is no till; use it on a test server or in training mode.
 */
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? null : (args[i + 1] ?? "");
};
const server = args[0] && !args[0].startsWith("--") ? args[0] : null;
if (!server) {
  console.error("Give the address of the Foodcost server, for example: node packages/till-contract/bin/simulate.ts http://localhost:3000");
  process.exit(2);
}
const stateFile = flag("state") || "till-simulator.json";
const tables = Math.max(1, Math.min(20, Number(flag("tables")) || 3));
const training = args.includes("--training");
/** Send each order for later: the guests want it this many minutes from now (it is parked in the kitchen). */
const later = Math.max(0, Math.min(1440, Number(flag("later")) || 0));
/** What the simulator tells whoever runs it: a command's own output, not a log. */
const say = (line: string) => process.stdout.write(`${line}\n`);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const client = tillClient(server);

async function token(): Promise<string> {
  if (existsSync(stateFile)) {
    const saved = JSON.parse(readFileSync(stateFile, "utf8")) as { server?: string; token?: string };
    if (saved.server === server && saved.token) return saved.token;
  }
  const pairing = await client.pair();
  say(`Code: ${pairing.code}\nType it in the back office under Till, within 15 minutes. Waiting...`);
  for (;;) {
    await wait(3000);
    const answer = await client.poll(pairing.secret);
    if (answer.state === "expired") throw new Error("The code was not typed in time. Start again for a new code.");
    if (answer.state === "paired") {
      writeFileSync(stateFile, JSON.stringify({ server, token: answer.token }), { mode: 0o600 });
      say(`Connected. The till's key is kept in ${stateFile}.`);
      return answer.token;
    }
  }
}

try {
  const key = await token();
  const site = await client.site(key);
  say(`${site.siteName} (${site.companyName}), contract ${site.contract}, newest menu version: ${site.latestMenuVersion ?? "none"}`);
  const { staff } = await client.staff(key);
  // How many, never which: a national number is not something to print.
  say(`Staff: ${staff.length} people, ${staff.filter((p) => p.nationalNumber !== null).length} with a national number sent.`);
  const menu = await client.menu(key, "latest");
  if (!menu) throw new Error("No menu is published for this site yet. Publish one in the back office under Till.");
  const faults = problems(menuVersionSchema, menu);
  if (faults.length) throw new Error(`The menu does not fit the contract: ${faults[0]!.path} ${faults[0]!.message}`);
  say(`Menu version ${menu.number}: ${menu.products.length} products.`);
  const events: TillEvent[] = [];
  const now = Date.now();
  for (let i = 0; i < tables; i++) {
    const service = simulateService(menu, {
      at: now - (tables - i) * 60_000,
      businessDate: new Date(now).toISOString().slice(0, 10),
      random: Math.random,
      newId: randomUUID,
      training,
      ...(later ? { wantedInMinutes: later + tables } : {}),
      minutesToPay: 0,
      ticketNumber: String(now % 100_000) + String(i),
    });
    if (!service) throw new Error("The menu holds nothing this simulator can sell (a dish priced per piece for eating in).");
    if (service.order) events.push(service.order);
    events.push(service.sale);
  }
  const { results } = await client.send(key, events);
  results.forEach((r, i) => {
    const e = events[i]!;
    const what =
      e.type === "sale.closed"
        ? `sale ${e.ticketNumber}, ${(e.totalCents / 100).toFixed(2)} ${menu.currency}`
        : `order for ${"label" in e ? e.label : ""}`;
    say(`${r.status.padEnd(9)} ${what}${r.reason ? `: ${r.reason}` : ""}`);
  });
  const kitchen = await client.kitchen(key);
  say(`Kitchen: ${kitchen.orders.filter((o) => !o.closed).length} orders open, ${kitchen.soldOut.length} products sold out.`);
  if (!training) say("The orders are on the kitchen display now; marking a dish done there takes it from stock.");
} catch (e) {
  if (e instanceof TillRefused && e.status === 401) console.error(`${e.message} Delete ${stateFile} and start again to connect anew.`);
  else console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
