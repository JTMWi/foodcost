import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { App } from "../src/App.tsx";
import { TwoStepScreen } from "../src/screens/TwoStep.tsx";
import { fakeServer } from "./server.ts";

/* An owner or admin may ask for two-step sign-in to enter the back office; someone without it is shown how to turn it on. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  window.location.hash = "";
});

describe("the Two-step sign-in screen", () => {
  it("shows the choice and who would be kept out, and sends the switch", async () => {
    const server = fakeServer({
      "GET /kitchen/backoffice/two-step": { body: { twoStep: false, mine: true, without: ["Bo", "Cy"] } },
      "PUT /kitchen/backoffice/two-step": { body: { twoStep: true } },
    });
    render(<TwoStepScreen />);
    const group = await screen.findByRole("group", { name: "Ask for two-step sign-in to enter the back office" });
    expect(screen.getByRole("heading", { name: "Who couldn't enter if you switch this on" })).toBeTruthy();
    expect(screen.getByText("Bo")).toBeTruthy();
    expect(screen.getByText("Cy")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Turn on my two-step sign-in" })).toBeNull();
    fireEvent.click(within(group).getByRole("button", { name: "On" }));
    await waitFor(() => expect(server.sent("/kitchen/backoffice/two-step").at(-1)?.body).toEqual({ twoStep: true }));
    expect(await screen.findByText("Saved. The back office now asks for two-step sign-in.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Who can't enter now" })).toBeTruthy();
  });

  it("tells someone without two-step sign-in to turn their own on first, with the way there", async () => {
    fakeServer({
      "GET /kitchen/backoffice/two-step": { body: { twoStep: false, mine: false, without: ["Ann"] } },
      "PUT /kitchen/backoffice/two-step": {
        status: 400,
        body: { error: "Turn on two-step sign-in for yourself first, so you can still enter afterwards." },
      },
    });
    render(<TwoStepScreen />);
    const link = await screen.findByRole("link", { name: "Turn on my two-step sign-in" });
    expect(link.getAttribute("href")).toBe("/#account/two-step");
    fireEvent.click(within(screen.getByRole("group")).getByRole("button", { name: "On" }));
    expect(await screen.findByText("Turn on two-step sign-in for yourself first, so you can still enter afterwards.")).toBeTruthy();
  });

  it("says so when everyone who may enter has it", async () => {
    fakeServer({ "GET /kitchen/backoffice/two-step": { body: { twoStep: true, mine: true, without: [] } } });
    render(<TwoStepScreen />);
    expect(await screen.findByText("Nobody: everyone who may enter the back office has two-step sign-in.")).toBeTruthy();
  });
});

describe("the door, when the business asks for two-step sign-in", () => {
  it("tells someone without it what to do and where, instead of the hub", async () => {
    fakeServer({
      "GET /me": {
        body: {
          user: { id: "u1", name: "Ann", email: "ann@example.com", twoFactorEnabled: false },
          companies: [{ id: "c1", name: "Bistro" }],
          activeCompany: {
            id: "c1",
            name: "Bistro",
            role: "manager",
            roles: ["manager"],
            permissions: ["backoffice.enter"],
            currency: "EUR",
          },
        },
      },
      "GET /kitchen/backoffice": { status: 403, body: { error: "This business asks for two-step sign-in.", twoStepNeeded: true } },
    });
    render(
      <AppearanceProvider>
        <App />
      </AppearanceProvider>,
    );
    expect(
      await screen.findByText(
        "This business asks for two-step sign-in to enter the back office. Turn it on for your account, then open the back office again.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Turn on two-step sign-in" }).getAttribute("href")).toBe("/#account/two-step");
    expect(screen.queryByText("Your role can't open the back office. Ask an owner or admin if you need it.")).toBeNull();
  });
});
