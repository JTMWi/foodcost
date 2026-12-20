import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InviteScreen, TeamScreen } from "../src/screens/Team.tsx";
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
const options = {
  mailOn: false,
  roles: team.roles,
  people: [{ id: "p-lou", name: "Lou Janssens", email: "lou@example.com" }],
  positions: [{ id: "pos-bar", name: "Bar" }],
  managers: [
    { id: "p-me", name: "Olga Owner" },
    { id: "p-lou", name: "Lou Janssens" },
  ],
  me: "p-me",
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
    "GET /kitchen/team/invite-options": { body: options },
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
      "GET /kitchen/team/invite-options": { body: options },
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

describe("an invitation that makes the person", () => {
  it("sends the name, phone, positions and manager typed with the email, and says the person is in the list", async () => {
    const server = fakeServer({
      "GET /kitchen/team/invite-options": { body: options },
      "POST /kitchen/team/invitations": { body: { ...invitation, person: { id: "p-new", name: "Sam Peeters" } } },
    });
    render(<InviteScreen company="Cafe" />);
    fireEvent.change(await screen.findByLabelText("Their email"), { target: { value: "sam@example.com" } });
    fireEvent.change(screen.getByLabelText("Their name (optional)"), { target: { value: "Sam Peeters" } });
    fireEvent.change(screen.getByLabelText("Their phone (optional)"), { target: { value: "0470 12 34 56" } });
    fireEvent.click(screen.getByRole("button", { name: "Bar" }));
    fireEvent.change(screen.getByLabelText("Their manager"), { target: { value: "p-lou" } });
    fireEvent.click(screen.getByRole("button", { name: "Make an invitation link" }));
    expect(await screen.findByText(/Sam Peeters is now in the people list/)).toBeTruthy();
    expect(server.sent("/kitchen/team/invitations").map((c) => c.body)).toEqual([
      {
        email: "sam@example.com",
        roles: ["cook"],
        name: "Sam Peeters",
        phone: "0470 12 34 56",
        positionIds: ["pos-bar"],
        managerId: "p-lou",
      },
    ]);
  });

  it("invites someone who is already in the list: their address is filled in and only the person is sent", async () => {
    const server = fakeServer({
      "GET /kitchen/team/invite-options": { body: options },
      "POST /kitchen/team/invitations": { body: invitation },
    });
    render(<InviteScreen company="Cafe" />);
    fireEvent.change(await screen.findByLabelText("Who is this?"), { target: { value: "p-lou" } });
    expect((screen.getByLabelText("Their email") as HTMLInputElement).value).toBe("lou@example.com");
    expect(screen.queryByLabelText("Their name (optional)")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Make an invitation link" }));
    await screen.findByText(link);
    expect(server.sent("/kitchen/team/invitations").map((c) => c.body)).toEqual([
      { email: "lou@example.com", roles: ["cook"], staffId: "p-lou" },
    ]);
  });

  it("opens with the person chosen when it is reached from their page", async () => {
    fakeServer({ "GET /kitchen/team/invite-options": { body: options } });
    render(<InviteScreen company="Cafe" person="p-lou" />);
    expect(((await screen.findByLabelText("Who is this?")) as HTMLSelectElement).value).toBe("p-lou");
    expect((screen.getByLabelText("Their email") as HTMLInputElement).value).toBe("lou@example.com");
  });
});

describe("a member who is not in the list of people", () => {
  const member = {
    id: "m3",
    userId: "u3",
    name: "Lena Vos",
    email: "lena@example.com",
    role: "cook",
    roles: ["cook"],
    you: false,
    joinedAt: 0,
  };

  it("can be added as a person with one tap, and the button goes once they are", async () => {
    let added = false;
    const server = fakeServer({
      "GET /kitchen/team": () => ({
        body: { ...team, shiftsOn: true, members: [{ ...member, person: added ? { id: "p-lena", name: "Lena Vos" } : null }] },
      }),
      "GET /kitchen/team/invite-options": { body: options },
      "POST /kitchen/team/members/m3/person": () => {
        added = true;
        return { status: 201, body: { id: "p-lena", name: "Lena Vos", created: true } };
      },
    });
    render(<TeamScreen company="Cafe" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add Lena Vos as a person" }));
    expect(await screen.findByText("Lena Vos is now in the list of people.")).toBeTruthy();
    expect(server.sent("/kitchen/team/members/m3/person")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Add Lena Vos as a person" })).toBeNull();
  });

  it("offers nothing while shift planning is off", async () => {
    fakeServer({
      "GET /kitchen/team": { body: { ...team, shiftsOn: false, members: [{ ...member, person: null }] } },
      "GET /kitchen/team/invite-options": { body: options },
    });
    render(<TeamScreen company="Cafe" go={() => {}} />);
    await screen.findByRole("button", { name: "Change Lena Vos" });
    expect(screen.queryByRole("button", { name: /as a person/ })).toBeNull();
  });
});
