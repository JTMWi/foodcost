import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "@foodcost/ui";
import { NotificationsScreen } from "../src/screens/Notifications.tsx";
import { fakeServer } from "./server.ts";

/* The business's switch for notifications (ADR 0033). */
afterEach(() => {
  cleanup();
  clearToasts();
  vi.unstubAllGlobals();
});
const answer = (patch: object = {}) => ({
  available: true,
  enabled: false,
  people: 0,
  devices: 0,
  queued: 0,
  sentLastWeek: 0,
  failedLastWeek: 0,
  ...patch,
});

describe("the Notifications screen", () => {
  it("shows the switch and the figures, and sends the choice", async () => {
    const server = fakeServer({
      "GET /kitchen/push/settings": { body: answer({ people: 3, devices: 4, sentLastWeek: 12, failedLastWeek: 1, queued: 2 }) },
      "PUT /kitchen/push/settings": { body: { enabled: true } },
    });
    render(<NotificationsScreen />);
    const group = await screen.findByRole("group", { name: "Let people get notifications on their phone" });
    expect(screen.getByText("3 people have notifications on, on 4 phones and browsers.")).toBeTruthy();
    expect(screen.getByText("12 notifications were sent in the last 7 days.")).toBeTruthy();
    expect(screen.getByText("1 could not be delivered.")).toBeTruthy();
    expect(screen.getByText("2 are waiting to be sent.")).toBeTruthy();
    fireEvent.click(within(group).getByRole("button", { name: "On" }));
    await waitFor(() => expect(server.sent("/kitchen/push/settings").at(-1)?.body).toEqual({ enabled: true }));
    expect((await screen.findAllByText("Saved. People can now switch notifications on for their phone.")).length).toBeGreaterThan(0);
  });

  it("says why there is no switch on a server without an https address", async () => {
    fakeServer({ "GET /kitchen/push/settings": { body: answer({ available: false }) } });
    render(<NotificationsScreen />);
    expect(await screen.findByText(/browsers only allow them when the app is opened at an https address/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Let people get notifications on their phone" })).toBeNull();
  });
});
