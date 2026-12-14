import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { StationsScreen } from "../src/screens/Stations.tsx";
import { fakeServer } from "./server.ts";

/* Kitchen stations in the back office: the stations of a site, and the station that makes each dish there. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sites = [
  { id: "s1", name: "Main" },
  { id: "s2", name: "Second" },
];
const main = {
  stations: [
    { id: "st1", siteId: "s1", name: "Pasta", dishes: 1 },
    { id: "st2", siteId: "s1", name: "Desserts", dishes: 0 },
  ],
  dishes: [
    { id: "m1", name: "Penne", category: "Pasta dishes", stationId: "st1" },
    { id: "m2", name: "Ravioli", category: "Pasta dishes", stationId: null },
    { id: "m3", name: "Bread", category: null, stationId: null },
  ],
};

describe("the Kitchen stations screen", () => {
  it("lists the stations of the first site with their dishes, and reads another site when it is chosen", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: sites },
      "GET /kitchen/stations": (call) =>
        call.path.includes("siteId=s2") ? { body: { stations: [], dishes: main.dishes } } : { body: main },
    });
    render(<StationsScreen role="owner" go={() => {}} />);
    expect(await screen.findByRole("button", { name: "Rename Pasta" })).toBeTruthy();
    expect(screen.getByText("1 dish")).toBeTruthy();
    expect(screen.getByText("0 dishes")).toBeTruthy();
    expect((screen.getByLabelText("Station of Penne") as HTMLSelectElement).value).toBe("st1");
    expect((screen.getByLabelText("Station of Bread") as HTMLSelectElement).value).toBe("");
    expect(screen.getByRole("heading", { name: "Dishes without a category" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Site"), { target: { value: "s2" } });
    expect(await screen.findByText(/This site has no stations yet/)).toBeTruthy();
    // Without stations there is nothing to give a dish.
    expect(screen.queryByLabelText("Station of Penne")).toBeNull();
    expect(server.sent("/kitchen/stations").map((c) => c.path)).toEqual(["/kitchen/stations?siteId=s1", "/kitchen/stations?siteId=s2"]);
  });

  it("adds a station, renames one and removes one after asking", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": { body: main },
      "POST /kitchen/stations": { status: 201, body: { id: "st3" } },
      "PATCH /kitchen/stations/st1": { body: { ok: true } },
      "DELETE /kitchen/stations/st2": { body: { ok: true } },
    });
    render(<StationsScreen role="owner" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText(/^New station/), { target: { value: "Grill" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the station" }));
    await waitFor(() =>
      expect(server.sent("/kitchen/stations").find((c) => c.method === "POST")?.body).toEqual({ siteId: "s1", name: "Grill" }),
    );
    expect(await screen.findByText(/Grill is added/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Rename Pasta" }));
    fireEvent.change(screen.getByLabelText(/^Name of the station/), { target: { value: "Fresh pasta" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the name" }));
    await waitFor(() => expect(server.sent("/kitchen/stations/st1")[0]?.body).toEqual({ name: "Fresh pasta" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove Desserts" }));
    // The first tap only asks.
    expect(server.sent("/kitchen/stations/st2")).toHaveLength(0);
    expect(screen.getByText(/Its dishes will have no station/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove Desserts" }));
    await waitFor(() => expect(server.sent("/kitchen/stations/st2").map((c) => c.method)).toEqual(["DELETE"]));
  });

  it("gives one dish a station, takes it away, and gives a whole category one", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": { body: main },
      "PUT /kitchen/stations/dish": { body: { ok: true } },
      "PUT /kitchen/stations/category": { body: { changed: 1 } },
    });
    render(<StationsScreen role="owner" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Station of Bread"), { target: { value: "st2" } });
    expect(await screen.findByText("Bread is now made at Desserts.")).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Station of Penne"), { target: { value: "" } });
    expect(await screen.findByText(/Penne has no station now/)).toBeTruthy();
    expect(server.sent("/kitchen/stations/dish").map((c) => c.body)).toEqual([
      { siteId: "s1", menuItemId: "m3", stationId: "st2" },
      { siteId: "s1", menuItemId: "m1", stationId: null },
    ]);
    fireEvent.change(await screen.findByLabelText("All of Pasta dishes"), { target: { value: "st1" } });
    expect(await screen.findByText("1 dish changed.")).toBeTruthy();
    expect(server.sent("/kitchen/stations/category")[0]!.body).toEqual({ siteId: "s1", category: "Pasta dishes", stationId: "st1" });
  });

  it("shows a cook the list without anything to change", async () => {
    rememberAccess("viewer", ["device.read"]);
    fakeServer({ "GET /kitchen/sites": { body: [sites[0]] }, "GET /kitchen/stations": { body: main } });
    render(<StationsScreen role="viewer" go={() => {}} />);
    expect(await screen.findByText(/An owner, an admin or a manager changes them/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add the station" })).toBeNull();
    expect(screen.queryByLabelText("Station of Penne")).toBeNull();
    expect(screen.getByText("Penne")).toBeTruthy();
  });
});
