import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TeamScreen } from "../src/screens/Team.tsx";
import { fakeServer } from "./server.ts";

/* Sending an invitation link where the browser won't copy (plain http). */
const team = {
  members: [],
  invitations: [],
  roles: [
    { key: "cook", name: null, builtIn: true, canGive: true },
    { key: "manager", name: null, builtIn: true, canGive: true },
  ],
};
const link = "http://192.168.1.5:3000/#join/inv1";
const invitation = {
  id: "inv1",
  email: "ana@example.com",
  role: "cook",
  roles: ["cook"],
  expiresAt: Date.now() + 86_400_000,
  link,
  mail: { status: "off", reason: null, language: null, at: null },
};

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
    await waitFor(() => expect(window.getSelection()?.toString()).toBe(link));
    expect(screen.queryByText(/Press and hold/)).toBeNull();
  });

  it("on a touch screen, still says to press and hold", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("coarse"), media: q }));
    await makeInvitation();
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByText(/Press and hold the link/)).toBeTruthy();
  });
});

describe("reset link for a person", () => {
  it("is shown once, selected, with a way to copy it", async () => {
    const member = {
      id: "m2",
      userId: "u2",
      name: "Sam",
      email: "sam@example.com",
      role: "cook",
      roles: ["cook"],
      you: false,
      joinedAt: 0,
    };
    const resetLink = "http://192.168.1.5:3000/#reset/tok";
    const server = fakeServer({
      "GET /kitchen/team": { body: { ...team, members: [member] } },
      "POST /kitchen/team/members/m2/reset-link": { body: { link: resetLink, expiresAt: Date.now() + 3_600_000 } },
    });
    document.execCommand = () => false;
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q }));
    render(<TeamScreen company="Cafe" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Sam" }));
    fireEvent.click(screen.getByRole("button", { name: "Or make a link to choose a new password" }));
    expect(await screen.findByText("Reset link for Sam")).toBeTruthy();
    expect(server.sent("/kitchen/team/members/m2/reset-link")).toHaveLength(1);
    await waitFor(() => expect(window.getSelection()?.toString()).toBe(resetLink));
    fireEvent.click(screen.getByRole("button", { name: "Copy the link" }));
    expect(await screen.findByText(/The link is selected: press Ctrl\+C/)).toBeTruthy();
  });
});
