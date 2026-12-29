import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { Join } from "../src/screens/Join.tsx";
import { fakeServer } from "./server.ts";

/* The invitation page next to a password: "Continue with Google" is there only where the server has Google's credentials. */
const invitation = {
  email: "sam@example.com",
  role: "cook",
  companyName: "Brasserie",
  inviterName: "John",
  expiresAt: 0,
  hasAccount: false,
};
const show = () =>
  render(
    <AppearanceProvider>
      <Join id="inv1" me={null} onDone={() => {}} />
    </AppearanceProvider>,
  );

beforeEach(() => window.history.replaceState(null, "", "/"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("joining with Google", () => {
  it("offers Google only when the server says it can", async () => {
    fakeServer({ "GET /invitations/inv1": { body: invitation }, "GET /setup": { body: { signInWith: [] } } });
    show();
    expect(await screen.findByLabelText("Choose a password")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
  });

  it("sends the person to Google and back to this invitation", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, href: "http://localhost/" });
    const server = fakeServer({
      "GET /invitations/inv1": { body: invitation },
      "GET /setup": { body: { signInWith: ["google"] } },
      "POST /auth/sign-in/social": { body: { url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" } },
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1"));
    expect(server.sent("/auth/sign-in/social")[0]!.body).toMatchObject({
      provider: "google",
      callbackURL: "/#join/inv1",
      errorCallbackURL: "/?join_error=1#join/inv1",
    });
  });

  it("says why Google turned the person away", async () => {
    vi.stubGlobal("location", { ...window.location, href: "http://localhost/?join_error=1&error=not_invited#join/inv1" });
    fakeServer({ "GET /invitations/inv1": { body: invitation }, "GET /setup": { body: { signInWith: ["google"] } } });
    show();
    expect(await screen.findByText(/not the one this invitation was sent to/)).toBeTruthy();
  });
});
