import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Announcements } from "../src/screens/Announcements.tsx";
import { AttendanceScreen } from "../src/screens/Attendance.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const person = (staffId: string, name: string) => ({
  staffId,
  name,
  shifts: 1,
  cancelled: 0,
  noShow: 0,
  sick: 0,
  other: 0,
  earlyIn: 0,
  lateIn: 0,
  earlyOut: 0,
  lateOut: 0,
});

describe("attendance by team", () => {
  it("asks only for the team when the button is tapped", async () => {
    const server = fakeServer({
      "GET /kitchen/attendance": { body: { lateMinutes: 5, people: [person("a", "Ann")] } },
      "GET /kitchen/my/team": { body: { managers: [], team: [{ id: "a", name: "Ann" }] } },
    });
    render(<AttendanceScreen from="2027-01-04" role="manager" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Only my team" }));
    await waitFor(() => expect(server.calls.some((c) => c.path.includes("/kitchen/attendance") && c.path.includes("team=1"))).toBe(true));
    expect(screen.getByRole("button", { name: "Show everyone" })).toBeTruthy();
  });
});

describe("announcements to a team", () => {
  it("lets someone who plans for everyone choose, and sends the audience", async () => {
    const server = fakeServer({
      "GET /kitchen/announcements": { body: { announcements: [], canWrite: true, canTeam: true } },
      "POST /kitchen/announcements": { status: 201, body: { announcement: {}, told: 1 } },
    });
    render(<Announcements go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("What you want to tell everyone"), { target: { value: "Prep list changed." } });
    fireEvent.change(screen.getByLabelText("Who to tell"), { target: { value: "team" } });
    fireEvent.click(screen.getByRole("button", { name: "Tell my team" }));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, tell my team now" }));
    await waitFor(() => expect(server.sent("/kitchen/announcements").some((c) => c.method === "POST")).toBe(true));
    expect(server.calls.find((c) => c.method === "POST")?.body).toMatchObject({ text: "Prep list changed.", audience: "team" });
  });

  it("tells only the team when that is all the person may do", async () => {
    fakeServer({ "GET /kitchen/announcements": { body: { announcements: [], canWrite: false, canTeam: true } } });
    render(<Announcements go={() => {}} />);
    expect(await screen.findByRole("button", { name: "Tell my team" })).toBeTruthy();
    expect(screen.queryByLabelText("Who to tell")).toBeNull();
  });
});
