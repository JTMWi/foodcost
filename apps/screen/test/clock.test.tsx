import { createHash, createHmac, pbkdf2Sync, randomBytes, webcrypto } from "node:crypto";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../src/modes/clock/Clock.tsx";
import type { Backend } from "../src/modes/clock/offline.ts";
import { fakeServer } from "./server.ts";

/* The clock kiosk: tap a name, choose what to do, type a PIN on the number pad. With offline use on it keeps punches while there is no connection. */
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("scrollTo", () => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const config = (offline = false) => ({
  name: "Front",
  mode: "clock" as const,
  siteName: "Main",
  config: { offline, clockEntry: "pin" },
  now: Date.now(),
});
const people = [
  { id: "ann", name: "Ann M.", status: "out" },
  { id: "bob", name: "Bob P.", status: "in" },
];
const type = (pin: string) => {
  for (const d of pin) fireEvent.click(screen.getByRole("button", { name: `Digit ${d}` }));
};
const ok = () => fireEvent.click(screen.getByRole("button", { name: "OK" }));
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const memory = (): Backend & { map: Map<string, unknown> } => {
  const map = new Map<string, unknown>();
  return { map, get: async (k) => map.get(k), put: async (k, v) => void map.set(k, v), del: async (k) => void map.delete(k) };
};

describe("the clock kiosk", () => {
  it("lists today's people, and offers only what makes sense for someone who is already in", async () => {
    fakeServer({ "GET /clock/people": { body: { people, offline: null, offlineOn: false } } });
    render(<Clock config={config()} />);
    expect(await screen.findByRole("button", { name: /Ann M\./ })).toBeTruthy();
    const bob = screen.getByRole("button", { name: /Bob P\./ });
    expect(within(bob).getByText("In")).toBeTruthy();
    tap(/Bob P\./);
    expect(screen.getByRole("button", { name: "Start break" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clock out" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clock in" })).toBeNull();
  });

  it("sends the name, the action, the PIN and one id per try, shows dots and never the digits, and confirms", async () => {
    const server = fakeServer({
      "GET /clock/people": { body: { people, offline: null, offlineOn: false } },
      "POST /clock/punch": { body: { ok: true, name: "Ann M.", status: { status: "in" }, shortPin: false } },
    });
    const { container } = render(<Clock config={config()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    type("90413");
    expect(screen.getByRole("status", { name: "5 digits typed" })).toBeTruthy();
    expect(container.textContent).not.toContain("90413");
    ok();
    expect(await screen.findByText("Ann M., you are clocked in.")).toBeTruthy();
    const sent = server.sent("/clock/punch");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({ staffId: "ann", pin: "90413", action: "in", eventId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    // The confirmation holds no PIN on the page.
    expect(container.textContent).not.toContain("90413");
  });

  it("will not send a PIN shorter than four digits, and deletes the last digit", async () => {
    const server = fakeServer({ "GET /clock/people": { body: { people, offline: null, offlineOn: false } } });
    render(<Clock config={config()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    type("123");
    expect((screen.getByRole("button", { name: "OK" }) as HTMLButtonElement).disabled).toBe(true);
    type("4");
    tap("Delete the last digit");
    expect(screen.getByRole("status", { name: "3 digits typed" })).toBeTruthy();
    expect(server.sent("/clock/punch")).toHaveLength(0);
  });

  it("says how many tries are left after a wrong PIN, clears the dots, and says when the person is locked", async () => {
    let answer: object = { ok: false, reason: "wrong", triesLeft: 3 };
    fakeServer({
      "GET /clock/people": { body: { people, offline: null, offlineOn: false } },
      "POST /clock/punch": () => ({ body: answer }),
    });
    render(<Clock config={config()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    type("00000");
    ok();
    expect(await screen.findByText("That PIN is not right. 3 tries left before you are locked out.")).toBeTruthy();
    expect(screen.getByRole("status", { name: "0 digits typed" })).toBeTruthy();
    answer = { ok: false, reason: "locked", lockedUntil: new Date(2027, 0, 4, 9, 30).getTime() };
    type("00000");
    ok();
    expect(await screen.findByText(/Too many wrong tries\. You are locked out until/)).toBeTruthy();
    answer = { ok: false, reason: "none" };
    type("00000");
    ok();
    expect(await screen.findByText(/You have no PIN yet/)).toBeTruthy();
  });

  it("asks for a new PIN twice when the PIN was a one-time one, then clocks in with the new PIN", async () => {
    const server = fakeServer({
      "GET /clock/people": { body: { people, offline: null, offlineOn: false } },
      "POST /clock/punch": (call) =>
        (call.body as { pin: string }).pin === "482913"
          ? { body: { ok: true, mustChange: true } }
          : { body: { ok: true, name: "Ann M.", status: { status: "in" } } },
      "POST /clock/change-pin": { body: { ok: true } },
    });
    render(<Clock config={config()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    type("482913");
    ok();
    expect(await screen.findByText("This is a one-time PIN. Choose your own PIN of 4 to 6 digits.")).toBeTruthy();
    type("7183");
    ok();
    expect(await screen.findByRole("heading", { name: "Type the new PIN again" })).toBeTruthy();
    type("7184");
    ok();
    expect(await screen.findByText("The two PINs are not the same. Try again.")).toBeTruthy();
    type("7183");
    ok();
    type("7183");
    ok();
    expect(await screen.findByText("Ann M., you are clocked in.")).toBeTruthy();
    expect(server.sent("/clock/change-pin")[0]!.body).toEqual({ staffId: "ann", pin: "482913", newPin: "7183" });
    expect(server.sent("/clock/punch").map((c) => (c.body as { pin: string }).pin)).toEqual(["482913", "7183"]);
  });

  it("says a PIN is too easy at the first typing, before it is asked twice", async () => {
    const server = fakeServer({
      "GET /clock/people": { body: { people, offline: null, offlineOn: false } },
      "POST /clock/punch": { body: { ok: true, mustChange: true } },
    });
    render(<Clock config={config()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    type("482913");
    ok();
    expect(await screen.findByText("This is a one-time PIN. Choose your own PIN of 4 to 6 digits.")).toBeTruthy();
    type("123456");
    ok();
    expect(await screen.findByText("That PIN is too easy to guess: digits in a row. Choose another.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Type the new PIN again" })).toBeNull();
    expect(server.sent("/clock/change-pin")).toHaveLength(0);
  });

  it("shows the server's own words when a punch is refused (already clocked in)", async () => {
    fakeServer({
      "GET /clock/people": { body: { people, offline: null, offlineOn: false } },
      "POST /clock/punch": { status: 400, body: { error: "You are already clocked in. Clock out first." } },
    });
    render(<Clock config={config()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    type("90413");
    ok();
    expect(await screen.findByText("That did not work: You are already clocked in. Clock out first.")).toBeTruthy();
  });

  it("refuses with a clear message when there is no connection and offline use is off, and saves nothing", async () => {
    let net = true;
    fakeServer({
      "GET /clock/people": () => (net ? { body: { people, offline: null, offlineOn: false } } : "no signal"),
      "POST /clock/punch": "no signal",
    });
    render(<Clock config={config(false)} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    net = false;
    type("90413");
    ok();
    expect(await screen.findByText("There is no connection and this screen cannot save times by itself. Tell your manager.")).toBeTruthy();
  });

  it("says offline use needs a secure address, where the screen wants it and the page is not secure", async () => {
    Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
    try {
      fakeServer({ "GET /clock/people": { body: { people, offline: null, offlineOn: true } } });
      render(<Clock config={config(true)} />);
      expect(await screen.findByText(/needs a secure \(https\) address/)).toBeTruthy();
    } finally {
      Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    }
  });
});

/** What the server gives a tablet for offline use, made the way the server makes it. */
function offlineList(pin: string) {
  const salt = randomBytes(16);
  const verifier = pbkdf2Sync(pin, salt, 1000, 32, "sha256");
  return {
    verifier,
    entries: [
      { id: "ann", salt: salt.toString("base64"), check: createHash("sha256").update(verifier).digest("base64"), iterations: 1000 },
    ],
  };
}

describe("the clock kiosk with no connection", () => {
  it("checks the PIN itself, saves the punch signed with what the PIN gives, and sends it when the connection is back", async () => {
    const { verifier, entries } = offlineList("90413");
    let net = true;
    let synced: { results: object[] } = { results: [] };
    const server = fakeServer({
      "GET /clock/people": () =>
        net
          ? {
              body: {
                people,
                offline: {
                  people: [
                    { id: "ann", name: "Ann M." },
                    { id: "bob", name: "Bob P." },
                  ],
                  entries,
                  validUntil: Date.now() + 48 * 3_600_000,
                },
                offlineOn: true,
              },
            }
          : "no signal",
      "POST /clock/punch": "no signal",
      "POST /clock/sync": (call) => ({
        body: (synced = {
          results: (call.body as { punches: { eventId: string }[] }).punches.map((p) => ({ eventId: p.eventId, state: "done" })),
        }),
      }),
    });
    const backend = memory();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Clock config={config(true)} backend={backend} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    // The list is now saved on the tablet, and unreadable there.
    await waitFor(() => expect(backend.map.has("state")).toBe(true));
    cleanup();
    net = false;
    render(<Clock config={config(true)} backend={backend} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    // A wrong PIN is refused on the tablet.
    type("11112");
    ok();
    expect(await screen.findByText("That PIN is not right. 4 tries left before you are locked out.")).toBeTruthy();
    type("90413");
    ok();
    expect(await screen.findByText(/Ann M\., you are clocked in\. Saved on this tablet/)).toBeTruthy();
    expect(screen.getByText("No connection. Times are saved on this tablet and sent when it is back.")).toBeTruthy();
    expect(screen.getByText("1 time is waiting to be sent.")).toBeTruthy();
    expect(server.sent("/clock/sync")).toHaveLength(0);
    // The connection returns: the punch goes, signed, and the queue empties.
    net = true;
    await vi.advanceTimersByTimeAsync(21_000);
    await waitFor(() => expect(server.sent("/clock/sync")).toHaveLength(1));
    const sent = (
      server.sent("/clock/sync")[0]!.body as { punches: { eventId: string; staffId: string; action: string; at: number; sig: string }[] }
    ).punches;
    expect(sent).toHaveLength(1);
    const p = sent[0]!;
    expect(p).toMatchObject({ staffId: "ann", action: "in" });
    expect(p.sig).toBe(createHmac("sha256", verifier).update(`${p.eventId}|ann|in|${p.at}`).digest("base64"));
    expect(JSON.stringify(sent)).not.toContain("90413");
    await waitFor(() => expect(screen.queryByText("1 time is waiting to be sent.")).toBeNull());
    expect(synced.results).toHaveLength(1);
    // The next contact tells the server what is still unsent: nothing.
    await vi.advanceTimersByTimeAsync(21_000);
    expect(server.calls.at(-1)!.path).toContain("pending=0");
  });

  it("shows a punch the server refused, so someone can tell a manager", async () => {
    const { entries } = offlineList("90413");
    let net = true;
    fakeServer({
      "GET /clock/people": () =>
        net
          ? {
              body: {
                people,
                offline: { people: [{ id: "ann", name: "Ann M." }], entries, validUntil: Date.now() + 3_600_000 },
                offlineOn: true,
              },
            }
          : "no signal",
      "POST /clock/punch": "no signal",
      "POST /clock/sync": (call) => ({
        body: {
          results: (call.body as { punches: { eventId: string }[] }).punches.map((p) => ({
            eventId: p.eventId,
            state: "refused",
            message: "The PIN was changed or cleared after this punch.",
          })),
        },
      }),
    });
    const backend = memory();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Clock config={config(true)} backend={backend} />);
    await waitFor(() => expect(backend.map.has("state")).toBe(true));
    net = false;
    await vi.advanceTimersByTimeAsync(21_000);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    type("90413");
    ok();
    await screen.findByText(/Saved on this tablet/);
    net = true;
    await vi.advanceTimersByTimeAsync(21_000);
    const alert = await screen.findByText("1 time could not be saved. Tell your manager.");
    expect(alert).toBeTruthy();
    expect(screen.getByText(/Ann M\., Clock in at .*: The PIN was changed or cleared after this punch\./)).toBeTruthy();
    tap("Got it");
    await waitFor(() => expect(screen.queryByText("1 time could not be saved. Tell your manager.")).toBeNull());
  });

  it("refuses to save a punch when the saved list is older than 48 hours", async () => {
    const { entries } = offlineList("90413");
    let net = true;
    fakeServer({
      "GET /clock/people": () =>
        net
          ? {
              body: {
                people,
                offline: { people: [{ id: "ann", name: "Ann M." }], entries, validUntil: Date.now() + 60_000 },
                offlineOn: true,
              },
            }
          : "no signal",
      "POST /clock/punch": "no signal",
    });
    const backend = memory();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Clock config={config(true)} backend={backend} />);
    await waitFor(() => expect(backend.map.has("state")).toBe(true));
    net = false;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    fireEvent.click(await screen.findByRole("button", { name: /Ann M\./ }));
    tap("Clock in");
    type("90413");
    ok();
    expect(await screen.findAllByText("This tablet needs a connection before it can save times. Tell your manager.")).not.toHaveLength(0);
  });
});
