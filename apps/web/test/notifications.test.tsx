import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Notifications } from "../src/screens/Notifications.tsx";
import { fakeServer } from "./server.ts";

/* Notifications of the food costing side on this phone (ADR 0033, phase 4). The browser is a stand-in. */
const KEY = "BPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKey";
const ADDRESS = "https://fcm.googleapis.com/fcm/send/this-phone";
const CHROME = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";

function browser({ subscribed = false, permission = "default" as NotificationPermission } = {}) {
  const state = { subscribedWith: null as unknown, on: subscribed };
  const sub = {
    endpoint: ADDRESS,
    toJSON: () => ({ endpoint: ADDRESS, keys: { p256dh: "p-key", auth: "a-key" } }),
    unsubscribe: async () => {
      state.on = false;
      return true;
    },
  };
  const pushManager = {
    getSubscription: async () => (state.on ? sub : null),
    subscribe: async (options: unknown) => {
      state.subscribedWith = options;
      state.on = true;
      return sub;
    },
  };
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission, requestPermission: async () => "granted" });
  vi.stubGlobal("navigator", {
    userAgent: CHROME,
    platform: "",
    maxTouchPoints: 5,
    serviceWorker: { getRegistration: async () => ({ pushManager }), getRegistrations: async () => [{ pushManager }] },
  });
  return state;
}
const mine = (patch: object = {}) => ({ available: true, businessOn: true, publicKey: KEY, devices: [], ...patch });
const choices = (offered: string[], push: object = {}) => ({
  choices: { push: { backup: true, orderdue: true, allergen: true, ...push }, mail: {} },
  offered: { push: offered, mail: [] },
  reminder: 0,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("notifications of the food costing side", () => {
  it("says so while the business has them off", async () => {
    browser();
    fakeServer({ "GET /kitchen/push": { body: mine({ businessOn: false }) }, "GET /kitchen/push/choices": { body: choices([]) } });
    render(<Notifications />);
    expect(await screen.findByText(/not switched on for this business/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Switch notifications on" })).toBeNull();
  });

  it("switches this phone on for the phone app, then offers a box only for the kinds this person gets", async () => {
    const b = browser();
    let devices: object[] = [];
    let off = false;
    const server = fakeServer({
      "GET /kitchen/push": () => ({ body: mine({ devices }) }),
      "GET /kitchen/push/choices": () => ({ body: choices(["published", "backup", "orderdue"], off ? { orderdue: false } : {}) }),
      "PUT /kitchen/push/choices": () => {
        off = true;
        return { body: choices(["published", "backup", "orderdue"], { orderdue: false }) };
      },
      "POST /kitchen/push/devices": () => {
        devices = [{ id: "d1", label: "Chrome on Android" }];
        return { status: 201, body: { device: devices[0] } };
      },
    });
    render(<Notifications />);
    fireEvent.click(await screen.findByRole("button", { name: "Switch notifications on" }));
    expect(await screen.findByText("Notifications are on for this phone.")).toBeTruthy();
    expect(b.subscribedWith).toMatchObject({ userVisibleOnly: true });
    expect(server.sent("/kitchen/push/devices")[0]!.body).toMatchObject({ endpoint: ADDRESS, app: "web", label: "Chrome on Android" });
    // The shift kinds are Shifty's; here only the three of this side, and only those that are offered.
    const order = await screen.findByRole("checkbox", { name: "An order that has to go out today" });
    expect(screen.getByRole("checkbox", { name: "A nightly backup that failed" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /allergens need a second look/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /shift/i })).toBeNull();
    fireEvent.click(order);
    await waitFor(() =>
      expect(server.sent("/kitchen/push/choices").find((c) => c.method === "PUT")!.body).toEqual({ push: { orderdue: false } }),
    );
    expect(await screen.findByText("Saved.")).toBeTruthy();
  });

  it("switches off here and sends a test, naming nothing but the phone's own address to the server", async () => {
    const b = browser({ permission: "granted", subscribed: true });
    const server = fakeServer({
      "GET /kitchen/push": { body: mine({ devices: [{ id: "d1", label: "Chrome on Android" }] }) },
      "GET /kitchen/push/choices": { body: choices(["backup"]) },
      "POST /kitchen/push/here": { body: { id: "d1" } },
      "POST /kitchen/push/test": { body: { phones: 1, sent: 1, problems: [] } },
      "POST /kitchen/push/forget": { body: { removed: true } },
    });
    render(<Notifications />);
    fireEvent.click(await screen.findByRole("button", { name: "Send a test notification" }));
    expect(await screen.findByText("Sent. It should show on this phone within a few seconds.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch off on this phone" }));
    expect(await screen.findByText("Notifications are switched off on this phone.")).toBeTruthy();
    expect(b.on).toBe(false);
    expect(server.sent("/kitchen/push/forget")[0]!.body).toEqual({ endpoint: ADDRESS });
  });
});
