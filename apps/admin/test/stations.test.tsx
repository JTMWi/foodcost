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
    { id: "m1", name: "Penne", category: "Pasta dishes", stationId: "st1", course: "main", plateMinutes: 12 },
    { id: "m2", name: "Ravioli", category: "Pasta dishes", stationId: null, course: null, plateMinutes: null },
    { id: "m3", name: "Bread", category: null, stationId: null, course: null, plateMinutes: null },
  ],
  courses: [
    { id: "starter", name: "Starter" },
    { id: "main", name: "Main course" },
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
    render(<StationsScreen role="owner" />);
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
    render(<StationsScreen role="owner" />);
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

  it("adds the usual stations in one tap", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": { body: { ...main, stations: [] } },
      "POST /kitchen/stations/defaults": { status: 201, body: { added: 5 } },
    });
    render(<StationsScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add the usual stations" }));
    expect(await screen.findByText("5 stations are added. Give them their dishes below.")).toBeTruthy();
    expect(server.sent("/kitchen/stations/defaults")[0]?.body).toEqual({
      siteId: "s1",
      names: ["Hot kitchen", "Grill", "Cold kitchen", "Pastry", "Bar"],
    });
  });

  it("sets up a bar in one tap and says what was added", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": { body: { ...main, stations: [] } },
      "POST /kitchen/stations/bar": { status: 201, body: { stations: 1, menuGroups: 5, wasteReasons: 3 } },
    });
    render(<StationsScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up a bar" }));
    expect(
      await screen.findByText(
        "The bar is set up: the Bar station is here, with 5 menu groups and 3 reasons for throwing a drink away added. Give each drink its menu group and the Bar station.",
      ),
    ).toBeTruthy();
    expect(server.sent("/kitchen/stations/bar")[0]?.body).toEqual({ siteId: "s1" });
  });

  it("gives one dish a station, takes it away, and gives a whole category one", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": { body: main },
      "PUT /kitchen/stations/dish": { body: { ok: true } },
      "PUT /kitchen/stations/category": { body: { changed: 1 } },
    });
    render(<StationsScreen role="owner" />);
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
    render(<StationsScreen role="viewer" />);
    expect(await screen.findByText(/An owner, an admin or a manager changes them/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add the station" })).toBeNull();
    expect(screen.queryByLabelText("Station of Penne")).toBeNull();
    expect(screen.getByText("Penne")).toBeTruthy();
  });

  it("gives a dish its course and its minutes to plate, and a whole category a course", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": { body: main },
      "PUT /kitchen/stations/dish": { body: { ok: true } },
      "PUT /kitchen/stations/category": { body: { changed: 2 } },
    });
    render(<StationsScreen role="owner" />);
    expect(((await screen.findByLabelText("Course of Penne")) as HTMLSelectElement).value).toBe("main");
    expect((screen.getByLabelText("Minutes to plate for Penne") as HTMLInputElement).value).toBe("12");
    // Nothing to save until the number changes.
    expect(screen.queryByRole("button", { name: "Save the minutes of Penne" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Course of Ravioli"), { target: { value: "starter" } });
    expect(await screen.findByText("Ravioli is now served as Starter.")).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Minutes to plate for Ravioli"), { target: { value: "1.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the minutes of Ravioli" }));
    expect(await screen.findByText(/Type a whole number of minutes from 1 to 240/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Minutes to plate for Ravioli/), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the minutes of Ravioli" }));
    expect(await screen.findByText("Ravioli takes 9 minutes to plate.")).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Minutes to plate for Penne"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the minutes of Penne" }));
    expect(await screen.findByText("Penne has no minutes to plate now.")).toBeTruthy();
    expect(server.sent("/kitchen/stations/dish").map((c) => c.body)).toEqual([
      { siteId: "s1", menuItemId: "m2", course: "starter" },
      { siteId: "s1", menuItemId: "m2", plateMinutes: 9 },
      { siteId: "s1", menuItemId: "m1", plateMinutes: null },
    ]);
    fireEvent.change(await screen.findByLabelText("Course for all of Pasta dishes"), { target: { value: "main" } });
    expect(await screen.findByText("2 dishes changed.")).toBeTruthy();
    expect(server.sent("/kitchen/stations/category")[0]!.body).toEqual({ siteId: "s1", category: "Pasta dishes", course: "main" });
  });

  it("changes the list of courses with one save: a new name, a new order, one taken out and one added", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": { body: main },
      "PUT /kitchen/stations/courses": { body: { courses: [] } },
    });
    render(<StationsScreen role="owner" />);
    expect(await screen.findByText("Starter, Main course")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change the courses" }));
    fireEvent.change(screen.getByLabelText("Course 2"), { target: { value: "Mains" } });
    fireEvent.click(screen.getByRole("button", { name: "Move Mains up" }));
    fireEvent.click(screen.getByRole("button", { name: "Take out Starter" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a course" }));
    fireEvent.change(screen.getByLabelText("Course 2"), { target: { value: "Cheese" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the courses" }));
    expect(await screen.findByText("The courses are saved.")).toBeTruthy();
    expect(server.sent("/kitchen/stations/courses")[0]!.body).toEqual({ courses: [{ id: "main", name: "Mains" }, { name: "Cheese" }] });
  });
});

describe("add-ons and messages from the kitchen", () => {
  it("gives a dish add-ons that name an ingredient and an amount, saved as one list", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const cheese = { id: "a1", name: "Extra cheese", ingredientId: "i1", qty: 30, unit: "g" };
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": {
        body: {
          ...main,
          dishes: [{ ...main.dishes[0], addons: [cheese] }, main.dishes[1]],
          ingredients: [
            { id: "i1", name: "Cheese" },
            { id: "i2", name: "Bacon" },
          ],
          units: ["g", "kg", "each"],
          noticeMinutes: 2,
        },
      },
      "PUT /kitchen/stations/dish": { body: { ok: true } },
    });
    render(<StationsScreen role="owner" />);
    expect(await screen.findByText("Add-ons: Extra cheese")).toBeTruthy();
    expect(screen.getAllByText("No add-ons.")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Change the add-ons of Penne" }));
    expect((screen.getByLabelText("Quantity of add-on 1") as HTMLInputElement).value).toBe("30");
    // A second one without an amount is not sent.
    fireEvent.click(screen.getByRole("button", { name: "Add an add-on" }));
    fireEvent.change(screen.getByLabelText("Name of add-on 2"), { target: { value: " Bacon " } });
    fireEvent.change(screen.getByLabelText("Ingredient of add-on 2"), { target: { value: "i2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the add-ons of Penne" }));
    expect(await screen.findByText("Give every add-on a name, an ingredient, a quantity above 0 and a unit.")).toBeTruthy();
    expect(server.sent("/kitchen/stations/dish")).toHaveLength(0);
    // A decimal comma is read as it is meant.
    fireEvent.change(screen.getByLabelText("Quantity of add-on 2"), { target: { value: "1,5" } });
    fireEvent.change(screen.getByLabelText("Unit of add-on 2"), { target: { value: "each" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the add-ons of Penne" }));
    expect(await screen.findByText("The add-ons of Penne are saved.")).toBeTruthy();
    expect(server.sent("/kitchen/stations/dish")[0]!.body).toEqual({
      siteId: "s1",
      menuItemId: "m1",
      addons: [cheese, { name: "Bacon", ingredientId: "i2", qty: 1.5, unit: "each" }],
    });
  });

  it("sets how long the person who booked an order has to confirm a message before the others get it", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [sites[0]] },
      "GET /kitchen/stations": { body: { ...main, noticeMinutes: 2 } },
      "PUT /kitchen/stations/notice": { body: { noticeMinutes: 5 } },
    });
    render(<StationsScreen role="owner" />);
    const field = (await screen.findByLabelText("Minutes to confirm before the others get it")) as HTMLInputElement;
    expect(field.value).toBe("2");
    expect(screen.queryByRole("button", { name: "Save the minutes" })).toBeNull();
    fireEvent.change(field, { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the minutes" }));
    expect(await screen.findByText("Give a whole number of minutes from 1 to 30.")).toBeTruthy();
    fireEvent.change(field, { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the minutes" }));
    expect(await screen.findByText("The others now get a message after 5 minutes.")).toBeTruthy();
    expect(server.sent("/kitchen/stations/notice")[0]!.body).toEqual({ minutes: 5 });
  });
});
