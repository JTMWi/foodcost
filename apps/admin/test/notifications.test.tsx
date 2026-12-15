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
  taskLateMinutes: null,
  people: 0,
  devices: 0,
  queued: 0,
  sentLately: 0,
  failedLately: 0,
  kinds: [],
  failures: [],
  ...patch,
});

describe("the Notifications screen", () => {
  it("shows the switch and the figures, and sends the choice", async () => {
    const server = fakeServer({
      "GET /kitchen/push/settings": {
        body: answer({
          people: 3,
          devices: 4,
          sentLately: 12,
          failedLately: 1,
          queued: 2,
          kinds: [
            { kind: "published", sent: 9, failed: 1 },
            { kind: "asks", sent: 2, failed: 0 },
            { kind: "test", sent: 1, failed: 0 },
          ],
          failures: [{ reason: "The push service answered 403", count: 1, lastAt: Date.UTC(2027, 0, 4, 12) }],
        }),
      },
      "PUT /kitchen/push/settings": { body: { enabled: true } },
    });
    render(<NotificationsScreen />);
    const group = await screen.findByRole("group", { name: "Let people get notifications on their phone" });
    expect(screen.getByText("3 people have notifications on, on 4 phones and browsers.")).toBeTruthy();
    expect(screen.getByText("12 notifications were sent.")).toBeTruthy();
    expect(screen.getByText("1 could not be delivered.")).toBeTruthy();
    expect(screen.getByText("2 are waiting to be sent.")).toBeTruthy();
    // Per kind, with a name for each kind the screen knows and "Other" for the rest (the test notification).
    expect(screen.getByText("Roster published: 9 sent, 1 not delivered.")).toBeTruthy();
    expect(screen.getByText("Requests for planners: 2 sent, 0 not delivered.")).toBeTruthy();
    expect(screen.getByText("Other: 1 sent, 0 not delivered.")).toBeTruthy();
    expect(screen.getByText(/^1 time, last on .+: The push service answered 403$/)).toBeTruthy();
    // No tasks in this business: nothing about late tasks.
    expect(screen.queryByLabelText("Minutes of room a task needs besides its own time")).toBeNull();
    fireEvent.click(within(group).getByRole("button", { name: "On" }));
    await waitFor(() => expect(server.sent("/kitchen/push/settings").at(-1)?.body).toEqual({ enabled: true }));
    expect((await screen.findAllByText("Saved. People can now switch notifications on for their phone.")).length).toBeGreaterThan(0);
  });

  it("lets a business that uses tasks say how long after its time a task counts as late", async () => {
    const server = fakeServer({
      "GET /kitchen/push/settings": { body: answer({ enabled: true, taskLateMinutes: 30 }) },
      "PUT /kitchen/push/settings": { body: { enabled: true, taskLateMinutes: 45 } },
    });
    render(<NotificationsScreen />);
    const field = (await screen.findByLabelText("Minutes of room a task needs besides its own time")) as HTMLInputElement;
    expect(field.value).toBe("30");
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "45" } });
    fireEvent.click(save);
    await waitFor(() => expect(server.sent("/kitchen/push/settings").at(-1)?.body).toEqual({ taskLateMinutes: 45 }));
    expect((await screen.findAllByText("Saved.")).length).toBeGreaterThan(0);
  });

  it("says why there is no switch on a server without an https address", async () => {
    fakeServer({ "GET /kitchen/push/settings": { body: answer({ available: false }) } });
    render(<NotificationsScreen />);
    expect(await screen.findByText(/browsers only allow them when the app is opened at an https address/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Let people get notifications on their phone" })).toBeNull();
  });
});
