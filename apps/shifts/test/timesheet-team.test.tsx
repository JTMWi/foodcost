import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TimesheetList } from "../src/screens/Timesheets.tsx";
import { fakeServer } from "./server.ts";

/* A manager's timesheets: their own team first, and a button that leaves the rest out. */
const sheet = (staffId: string, name: string) => ({ staffId, name, status: "open", plannedMin: 0, workedMin: 0, lines: [] });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("timesheets by team", () => {
  it("puts the team first and can show only the team", async () => {
    fakeServer({
      "GET /kitchen/timesheets": { body: { sheets: [sheet("a", "Ann"), sheet("b", "Bo"), sheet("c", "Cy")] } },
      "GET /kitchen/my/team": { body: { managers: [], team: [{ id: "c", name: "Cy" }] } },
    });
    render(<TimesheetList week="2027-01-04" go={() => {}} />);
    const order = () => screen.getAllByText(/^(Ann|Bo|Cy)$/).map((e) => e.childNodes[0]?.textContent);
    await screen.findByText("Cy");
    await waitFor(() => expect(order()).toEqual(["Cy", "Ann", "Bo"]));
    fireEvent.click(screen.getByRole("button", { name: "Only my team" }));
    expect(order()).toEqual(["Cy"]);
    fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
    expect(order()).toEqual(["Cy", "Ann", "Bo"]);
  });

  it("offers no button to someone without a team", async () => {
    fakeServer({
      "GET /kitchen/timesheets": { body: { sheets: [sheet("a", "Ann")] } },
      "GET /kitchen/my/team": { body: { managers: [], team: [] } },
    });
    render(<TimesheetList week="2027-01-04" go={() => {}} />);
    await screen.findByText("Ann");
    expect(screen.queryByRole("button", { name: "Only my team" })).toBeNull();
  });
});
