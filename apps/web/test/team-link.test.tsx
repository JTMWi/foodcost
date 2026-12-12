import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TeamScreen } from "../src/screens/Team.tsx";
import { fakeServer } from "./server.ts";

/* Sending an invitation link where the browser won't copy (plain http). */
const team = { members: [], invitations: [], roles: ["cook", "manager"] };
const link = "http://192.168.1.5:3000/#join/inv1";
const invitation = { id: "inv1", email: "ana@example.com", role: "cook", expiresAt: Date.now() + 86_400_000, link };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function makeInvitation() {
  fakeServer({
    "GET /kitchen/team": { body: team },
    "POST /kitchen/team/invitations": { body: invitation },
  });
  // No clipboard and no copy command, as on http at a network address.
  document.execCommand = () => false;
  render(<TeamScreen company="Cafe" go={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Their email"), { target: { value: "ana@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Make an invitation link" }));
  await screen.findByText(link);
}

describe("sending an invitation link without copy", () => {
  it("on a computer, selects the link and says to copy it with the keyboard", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q }));
    await makeInvitation();
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByText(/The link is selected: press Ctrl\+C/)).toBeTruthy();
    expect(window.getSelection()?.toString()).toBe(link);
    expect(screen.queryByText(/Press and hold/)).toBeNull();
  });

  it("on a touch screen, still says to press and hold", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("coarse"), media: q }));
    await makeInvitation();
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByText(/Press and hold the link/)).toBeTruthy();
  });
});
