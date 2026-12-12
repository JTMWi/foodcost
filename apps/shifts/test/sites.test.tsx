import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Site } from "../src/api.ts";
import { PositionList } from "../src/screens/Positions.tsx";
import { SiteForm, SiteList } from "../src/screens/Sites.tsx";
import { fakeServer } from "./server.ts";

/* Sites with their opening hours, and the list of positions. */
const closed = { mon: "", tue: "", wed: "", thu: "", fri: "", sat: "", sun: "" };
const main: Site = {
  id: "s1",
  name: "Main",
  timeZone: "Europe/Brussels",
  establishmentNumber: "2.123.456.789",
  hours: { ...closed, wed: "11:30-14:30, 18:00-23:00", thu: "18:00-23:00", fri: "18:00-01:00" },
  archived: false,
  staffSeeColleagues: true,
};
const owner = { id: "co1", name: "Bistro", role: "owner", currency: "EUR" };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("sites", () => {
  it("lists each site with the days it is open", async () => {
    fakeServer({ "GET /kitchen/sites": { body: [main, { ...main, id: "s2", name: "Terrace", hours: closed }] } });
    render(<SiteList company={owner} go={vi.fn()} />);
    // Wednesday, Thursday and Friday.
    expect((await screen.findByRole("link", { name: /^Main/ })).textContent).toMatch(/Europe\/Brussels.*Open 3 days a week$/);
    expect(screen.getByRole("link", { name: /^Terrace/ }).textContent).toMatch(/No hours yet$/);
  });

  it("sends the hours as typed, one text per day", async () => {
    const server = fakeServer({ "GET /kitchen/sites": { body: [main] }, "PATCH /kitchen/sites/s1": { body: main } });
    const go = vi.fn();
    render(<SiteForm id="s1" go={go} />);
    expect(((await screen.findByLabelText("Wednesday")) as HTMLInputElement).value).toBe("11:30-14:30, 18:00-23:00");
    fireEvent.change(screen.getByLabelText("Saturday"), { target: { value: "12-23" } });
    fireEvent.change(screen.getByLabelText("Thursday"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("sites"));
    expect(server.calls.find((c) => c.method === "PATCH")?.body).toEqual({
      name: "Main",
      timeZone: "Europe/Brussels",
      establishmentNumber: "2.123.456.789",
      hours: { ...closed, wed: "11:30-14:30, 18:00-23:00", fri: "18:00-01:00", sat: "12-23" },
      staffSeeColleagues: true,
    });
  });

  it("lets staff see their colleagues' shifts unless the switch is off", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ ...main, staffSeeColleagues: false }] },
      "PATCH /kitchen/sites/s1": { body: main },
    });
    const go = vi.fn();
    render(<SiteForm id="s1" go={go} />);
    const box = (await screen.findByLabelText(/^Staff see when their colleagues work/)) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("sites"));
    expect(server.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ staffSeeColleagues: true });
  });

  it("puts what is wrong with a day under that day", async () => {
    fakeServer({
      "GET /kitchen/sites": { body: [main] },
      "PATCH /kitchen/sites/s1": { status: 400, body: { error: '"25-26" isn\'t a period.', field: "hours.tue" } },
    });
    const go = vi.fn();
    render(<SiteForm id="s1" go={go} />);
    fireEvent.change(await screen.findByLabelText("Tuesday"), { target: { value: "25-26" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByLabelText("Tuesday").getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByLabelText("Monday").getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });

  it("archives a site with one tap on its own button, sending nothing else", async () => {
    const server = fakeServer({ "GET /kitchen/sites": { body: [main] }, "PATCH /kitchen/sites/s1": { body: main } });
    const go = vi.fn();
    render(<SiteForm id="s1" go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("sites"));
    expect(server.calls.find((c) => c.method === "PATCH")?.body).toEqual({ archived: true });
  });
});

describe("positions", () => {
  it("offers the usual five to a business without positions, and counts people per position after", async () => {
    let made = false;
    const usual = ["Bartender", "Busser", "Cook", "Runner", "Server"].map((name, i) => ({
      id: `p${i}`,
      name,
      archived: false,
      people: i === 0 ? 1 : 0,
    }));
    const server = fakeServer({
      "GET /kitchen/positions": () => ({ body: made ? usual : [] }),
      "POST /kitchen/positions/usual": () => {
        made = true;
        return { status: 201, body: usual };
      },
    });
    render(<PositionList company={owner} go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add the usual five" }));
    expect((await screen.findByRole("link", { name: /^Bartender/ })).textContent).toMatch(/1 person$/);
    expect(screen.getByRole("link", { name: /^Cook/ }).textContent).toMatch(/0 people$/);
    expect(server.sent("/kitchen/positions/usual")).toHaveLength(1);
    // With positions in the list the shortcut is gone.
    expect(screen.queryByRole("button", { name: "Add the usual five" })).toBeNull();
  });

  it("lets an owner tick positions and delete them on the second tap, and says which were archived instead", async () => {
    const list = [
      { id: "p1", name: "Barista", archived: false, people: 0 },
      { id: "p2", name: "Cook", archived: false, people: 2 },
      { id: "p3", name: "Runner", archived: false, people: 0 },
    ];
    let left = list;
    const server = fakeServer({
      "GET /kitchen/positions": () => ({ body: left }),
      "POST /kitchen/positions/delete": () => {
        left = [list[2]!];
        return { body: { deleted: ["Barista"], archived: ["Cook"] } };
      },
    });
    render(<PositionList company={owner} go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Select positions to delete" }));
    // The list is now for ticking, not for opening; nothing can be deleted until something is ticked.
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    fireEvent.click(screen.getByLabelText(/^Barista/));
    fireEvent.click(screen.getByLabelText(/^Cook/));
    fireEvent.click(screen.getByLabelText(/^Runner/));
    fireEvent.click(screen.getByLabelText(/^Runner/));
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 positions" }));
    expect(server.calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete 2 positions" }));
    expect(await screen.findByText("1 position deleted. Cook is still in use and was archived instead.")).toBeTruthy();
    expect(server.calls.find((c) => c.method === "POST")!.body).toEqual({ ids: ["p1", "p2"] });
    // Back to the list as it is now.
    expect(await screen.findByRole("link", { name: /^Runner/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Barista/ })).toBeNull();
  });

  it("leaves the list alone on Cancel, and offers no deleting to someone who can't change positions", async () => {
    const server = fakeServer({ "GET /kitchen/positions": { body: [{ id: "p1", name: "Barista", archived: false, people: 0 }] } });
    render(<PositionList company={owner} go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Select positions to delete" }));
    fireEvent.click(screen.getByLabelText(/^Barista/));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("link", { name: /^Barista/ })).toBeTruthy();
    expect(server.calls.every((c) => c.method === "GET")).toBe(true);
    cleanup();
    render(<PositionList company={{ ...owner, role: "manager" }} go={vi.fn()} />);
    await screen.findByText("Barista");
    expect(screen.queryByRole("button", { name: "Select positions to delete" })).toBeNull();
  });
});
