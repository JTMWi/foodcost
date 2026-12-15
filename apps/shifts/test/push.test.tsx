import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PushChoice } from "../src/screens/PushChoice.tsx";
import { fakeServer } from "./server.ts";

/* Notifications on this phone (ADR 0033). The browser is a stand-in: what it was asked, and what it hands back. */
const KEY = "BPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKeyBPubKey";
const ADDRESS = "https://fcm.googleapis.com/fcm/send/this-phone";
const CHROME = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1";

interface Browser {
  agent?: string;
  permission?: NotificationPermission;
  /** What the person answers when the browser asks. */
  answer?: NotificationPermission;
  subscribed?: boolean;
}
function browser({ agent = CHROME, permission = "default", answer = "granted", subscribed = false }: Browser = {}) {
  const state = { asked: 0, subscribedWith: null as unknown, on: subscribed, unsubscribed: 0 };
  const sub = {
    endpoint: ADDRESS,
    toJSON: () => ({ endpoint: ADDRESS, keys: { p256dh: "p-key", auth: "a-key" } }),
    unsubscribe: async () => {
      state.on = false;
      state.unsubscribed++;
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
  vi.stubGlobal("Notification", {
    permission,
    requestPermission: async () => {
      state.asked++;
      return answer;
    },
  });
  vi.stubGlobal("navigator", {
    userAgent: agent,
    platform: "",
    maxTouchPoints: 5,
    serviceWorker: { getRegistration: async () => ({ pushManager }), getRegistrations: async () => [{ pushManager }] },
  });
  return state;
}
const mine = (patch: object = {}) => ({ available: true, businessOn: true, publicKey: KEY, devices: [], ...patch });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("notifications on this phone", () => {
  it("shows nothing while the server can't send or the business has them off", async () => {
    browser();
    for (const patch of [{ available: false, publicKey: null }, { businessOn: false }]) {
      const server = fakeServer({ "GET /kitchen/push": { body: mine(patch) } });
      const { container } = render(<PushChoice />);
      await waitFor(() => expect(server.sent("/kitchen/push")).toHaveLength(1));
      expect(container.textContent).toBe("");
      cleanup();
    }
  });

  it("asks the browser only after a tap, sends the subscription with a name for the phone, and offers a test", async () => {
    const b = browser();
    let devices: object[] = [];
    const server = fakeServer({
      "GET /kitchen/push": () => ({ body: mine({ devices }) }),
      "POST /kitchen/push/devices": () => {
        devices = [{ id: "d1", label: "Chrome on Android" }];
        return { status: 201, body: { device: devices[0] } };
      },
      "POST /kitchen/push/test": { body: { phones: 1, sent: 1, problems: [] } },
    });
    render(<PushChoice />);
    const button = await screen.findByRole("button", { name: "Switch notifications on" });
    expect(b.asked).toBe(0);
    fireEvent.click(button);
    expect(await screen.findByText("Notifications are on for this phone.")).toBeTruthy();
    expect(b.asked).toBe(1);
    expect(b.subscribedWith).toMatchObject({ userVisibleOnly: true });
    expect(server.sent("/kitchen/push/devices")[0]!.body).toEqual({
      endpoint: ADDRESS,
      keys: { p256dh: "p-key", auth: "a-key" },
      app: "shifts",
      label: "Chrome on Android",
    });
    // This phone is not listed a second time under "Also switched on".
    expect(screen.queryByText("Also switched on")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send a test notification" }));
    expect(await screen.findByText("Sent. It should show on this phone within a few seconds.")).toBeTruthy();
  });

  it("says so when the person answers no, and sends nothing", async () => {
    const b = browser({ answer: "denied" });
    const server = fakeServer({ "GET /kitchen/push": { body: mine() } });
    render(<PushChoice />);
    fireEvent.click(await screen.findByRole("button", { name: "Switch notifications on" }));
    expect(await screen.findByText(/Notifications are blocked for this app on this phone/)).toBeTruthy();
    expect(server.sent("/kitchen/push/devices")).toEqual([]);
    expect(b.on).toBe(false);
  });

  it("ends the browser's subscription again when the server refuses it", async () => {
    const b = browser();
    fakeServer({
      "GET /kitchen/push": { body: mine() },
      "POST /kitchen/push/devices": {
        status: 400,
        body: { error: "You have notifications on for 10 phones and browsers already. Take one off the list first." },
      },
    });
    render(<PushChoice />);
    fireEvent.click(await screen.findByRole("button", { name: "Switch notifications on" }));
    expect(await screen.findByText(/Take one off the list first/)).toBeTruthy();
    expect(b.on).toBe(false);
    expect(screen.getByRole("button", { name: "Switch notifications on" })).toBeTruthy();
  });

  it("knows a phone that is already on, switches it off here and on the server, and takes another phone off after two taps", async () => {
    const b = browser({ permission: "granted", subscribed: true });
    let devices = [
      { id: "d1", label: "Chrome on Android" },
      { id: "d2", label: "Safari on iPhone" },
    ];
    const server = fakeServer({
      "GET /kitchen/push": () => ({ body: mine({ devices }) }),
      "POST /kitchen/push/here": { body: { id: "d1" } },
      "POST /kitchen/push/forget": () => {
        devices = devices.filter((d) => d.id !== "d1");
        return { body: { removed: true } };
      },
      "DELETE /kitchen/push/devices/d2": () => {
        devices = devices.filter((d) => d.id !== "d2");
        return { body: { ok: true } };
      },
    });
    render(<PushChoice />);
    expect(await screen.findByText("Notifications are on for this phone.")).toBeTruthy();
    expect(server.sent("/kitchen/push/here")[0]!.body).toEqual({ endpoint: ADDRESS });
    expect(screen.getByText("Safari on iPhone")).toBeTruthy();
    expect(screen.queryByText("Chrome on Android")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Take off the list" }));
    expect(server.sent("/kitchen/push/devices/d2")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Tap again to take it off" }));
    await waitFor(() => expect(screen.queryByText("Safari on iPhone")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Switch off on this phone" }));
    expect(await screen.findByText("Notifications are switched off on this phone.")).toBeTruthy();
    expect(b.unsubscribed).toBe(1);
    expect(server.sent("/kitchen/push/forget")[0]!.body).toEqual({ endpoint: ADDRESS });
    expect(screen.getByRole("button", { name: "Switch notifications on" })).toBeTruthy();
  });

  it("explains the Home Screen on an iPhone that shows the app in a tab, and offers no button there", async () => {
    browser({ agent: IPHONE });
    fakeServer({ "GET /kitchen/push": { body: mine() } });
    render(<PushChoice />);
    expect(await screen.findByText(/only work once this app is on your Home Screen/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Switch notifications on" })).toBeNull();
  });

  it("says what to do when notifications are blocked in the phone's settings", async () => {
    browser({ permission: "denied" });
    fakeServer({ "GET /kitchen/push": { body: mine() } });
    render(<PushChoice />);
    expect(await screen.findByText(/Allow them in the phone's or the browser's settings/)).toBeTruthy();
  });
});
