import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { MenusScreen } from "../src/screens/Menus.tsx";
import { ScreensScreen } from "../src/screens/Screens.tsx";
import { fakeServer } from "./server.ts";

/* An owner or manager lays out menus for the screens (ADR 0029, phase 6): look, preview, schedules, logo, fonts. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.head.querySelectorAll("link[data-menu-font]").forEach((l) => l.remove());
});
const look = {
  style: "list",
  theme: "light",
  brand: null,
  headingFont: null,
  bodyFont: null,
  title: "",
  textSize: 2,
  showPrices: true,
  showAllergens: true,
  showLogo: true,
  priceColumns: [],
  priceHeaders: "words",
};
const fonts = [
  { id: "lora", name: "Lora", mood: "serif" },
  { id: "inter", name: "Inter", mood: "sans" },
  { id: "pacifico", name: "Pacifico", mood: "script" },
];
const lunch = { id: "m1", name: "Lunch", channel: "dine_in", categories: [], look: { ...look, style: "cards", theme: "dark" } };
const dinner = { id: "m2", name: "Dinner", channel: "dine_in", categories: ["Mains"], look };
const loaded = (extra: object = {}) => ({
  menus: [lunch, dinner],
  schedules: [],
  logo: null,
  categories: ["Mains", "Starters"],
  fonts,
  ...extra,
});
const answer = (extra: object = {}) => ({
  kind: "built",
  menuName: "Lunch",
  version: "v",
  currency: "EUR",
  logo: null,
  look,
  fontStacks: { heading: null, body: null },
  categories: [
    {
      name: "Starters",
      items: [
        {
          id: "1",
          name: "Tomato soup",
          description: null,
          priceCents: 700,
          soldOut: false,
          allergens: { known: true, contains: [], mayContain: [] },
        },
      ],
    },
  ],
  ...extra,
});
const owner = () => rememberAccess("owner", ["device.read", "device.write"]);

describe("menus on screens", () => {
  it("lists the menus with their style and colours, and says when there are none", async () => {
    owner();
    fakeServer({ "GET /kitchen/menus": { body: loaded() } });
    render(<MenusScreen role="owner" />);
    expect(await screen.findByText("Lunch")).toBeTruthy();
    expect(screen.getByText("Cards, Dark")).toBeTruthy();
    expect(screen.getByText("List, Light")).toBeTruthy();
    cleanup();
    fakeServer({ "GET /kitchen/menus": { body: loaded({ menus: [] }) } });
    render(<MenusScreen role="owner" />);
    expect(await screen.findByText("No menus yet.")).toBeTruthy();
    expect(screen.getByText("Add a menu first, then a schedule.")).toBeTruthy();
  });

  it("makes a menu from a style, colours, fonts and categories, and sends exactly what was chosen", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded({ menus: [] }) },
      "POST /kitchen/menus/preview": { body: answer() },
      "POST /kitchen/menus": { status: 201, body: { menu: lunch } },
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a menu" }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Lunch" } });
    fireEvent.click(screen.getByRole("button", { name: "Starters" }));
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    fireEvent.change(screen.getByLabelText(/^Brand colour/), { target: { value: "#f5d38a" } });
    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "lora" } });
    fireEvent.change(screen.getByLabelText("Text font"), { target: { value: "inter" } });
    fireEvent.click(screen.getByRole("button", { name: "Large" }));
    // The font choices say the feel as well as the name.
    expect(within(screen.getByLabelText("Heading font")).getByRole("option", { name: "Pacifico (script and handwritten)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/menus").find((c) => c.method === "POST")!.body).toEqual({
      name: "Lunch",
      channel: "dine_in",
      categories: ["Starters"],
      dishIds: null,
      look: { ...look, style: "board", theme: "dark", brand: "#f5d38a", headingFont: "lora", bodyFont: "inter", textSize: 3 },
    });
    expect(await screen.findByText("Saved “Lunch”.")).toBeTruthy();
  });

  it("puts the dishes of a menu in order with the grip: Space picks one up, the arrow keys move it, Space puts it down, and Save sends the order", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded({ menus: [{ ...lunch, dishIds: ["d1", "d2", "d3"] }] }) },
      "GET /kitchen/menus/m1/dishes": {
        body: {
          dishes: [
            { id: "d1", name: "Tomato soup", category: "Starters" },
            { id: "d2", name: "Steak", category: "Mains" },
            { id: "d3", name: "Pie", category: "Desserts" },
          ],
        },
      },
      "POST /kitchen/menus/preview": { body: answer() },
      "PUT /kitchen/menus/m1": { body: { menu: lunch } },
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Lunch" }));
    const grip = await screen.findByRole("button", { name: /^Move Tomato soup:/ });
    fireEvent.keyDown(grip, { key: " " });
    expect(await screen.findByText(/Tomato soup picked up/)).toBeTruthy();
    fireEvent.keyDown(grip, { key: "ArrowDown" });
    expect(await screen.findByText("Tomato soup is now number 2 of 3.")).toBeTruthy();
    fireEvent.keyDown(grip, { key: " " });
    expect(screen.getByText("Tomato soup put down at number 2 of 3.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus/m1").some((c) => c.method === "PUT")).toBe(true));
    expect((server.sent("/kitchen/menus/m1").find((c) => c.method === "PUT")!.body as { dishIds: string[] }).dishIds).toEqual([
      "d2",
      "d1",
      "d3",
    ]);
  });

  it("offers price columns for dine in, takeaway and delivery, headed by words or icons, and sends what was ticked", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded({ menus: [] }) },
      "POST /kitchen/menus/preview": { body: answer() },
      "POST /kitchen/menus": { status: 201, body: { menu: lunch } },
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a menu" }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Lunch" } });
    // Words or icons are asked only once there is a column to head.
    expect(screen.queryByRole("group", { name: "Above the price columns" })).toBeNull();
    const columns = screen.getByRole("group", { name: "Price columns" });
    fireEvent.click(within(columns).getByRole("button", { name: "Dine in" }));
    fireEvent.click(within(columns).getByRole("button", { name: "Delivery" }));
    fireEvent.click(screen.getByRole("button", { name: "Icons" }));
    // Every Show/Hide says what it shows or hides, and the hint about categories names categories.
    for (const word of ["prices", "allergens", "logo", "Style", "Colours", "Text size"]) expect(screen.getByText(word)).toBeTruthy();
    expect(screen.getByText("Tap the categories this menu shows. With none chosen, it shows every category.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus").some((c) => c.method === "POST")).toBe(true));
    expect((server.sent("/kitchen/menus").find((c) => c.method === "POST")!.body as { look: object }).look).toEqual({
      ...look,
      priceColumns: ["dine_in", "delivery"],
      priceHeaders: "icons",
    });
  });

  it("previews what is typed at TV size, from the same answer a screen gets, and says when a colour can't be read", async () => {
    owner();
    let refuse = false;
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded() },
      "POST /kitchen/menus/preview": () =>
        refuse
          ? { status: 400, body: { error: "That colour is hard to read on the dark background. Choose a lighter colour.", field: "brand" } }
          : { body: answer() },
    });
    const { container } = render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Lunch" }));
    expect(await screen.findByText("Tomato soup")).toBeTruthy();
    expect(container.querySelector(".mb-frame .mb")).toBeTruthy();
    // The preview can be seen as a TV standing up: the same menu in a 9:16 box.
    expect(container.querySelector(".mb-frame--standing")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Standing up" }));
    expect(container.querySelector(".mb-frame.mb-frame--standing .mb")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "On its side" }));
    const first = server.sent("/kitchen/menus/preview")[0]!.body as { look: { style: string } };
    expect(first.look.style).toBe("cards");
    refuse = true;
    fireEvent.change(screen.getByLabelText(/^Brand colour/), { target: { value: "#101030" } });
    expect(await screen.findByText(/hard to read on the dark background/)).toBeTruthy();
  });

  it("shows the server's message beside the colour when saving is refused, and keeps what was typed", async () => {
    owner();
    fakeServer({
      "GET /kitchen/menus": { body: loaded() },
      "POST /kitchen/menus/preview": { body: answer() },
      "PUT /kitchen/menus/m1": {
        status: 400,
        body: {
          error: "That colour is hard to read on the white background (contrast 1.3 to 1; it needs 4.5 to 1). Choose a darker colour.",
          field: "brand",
        },
      },
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Lunch" }));
    fireEvent.change(await screen.findByLabelText(/^Brand colour/), { target: { value: "#fafafa" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/contrast 1.3 to 1/)).toBeTruthy();
    expect((screen.getByLabelText(/^Brand colour/) as HTMLInputElement).value).toBe("#fafafa");
  });

  it("removes a menu in two taps, and shows why when a screen still uses it", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded() },
      "POST /kitchen/menus/preview": { body: answer() },
      "DELETE /kitchen/menus/m1": {
        status: 400,
        body: { error: 'That menu is still used by the screen "Window TV". Change those first.', field: "menu" },
      },
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Lunch" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(server.sent("/kitchen/menus/m1")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove it" }));
    expect(await screen.findByText(/still used by the screen "Window TV"/)).toBeTruthy();
  });

  it("lets a person who may only read look, and not change", async () => {
    rememberAccess("viewer", ["device.read"]);
    fakeServer({ "GET /kitchen/menus": { body: loaded() } });
    render(<MenusScreen role="viewer" />);
    expect(await screen.findByText("Lunch")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a menu" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change Lunch" })).toBeNull();
    expect(screen.queryByLabelText("Logo picture")).toBeNull();
  });
});

describe("extra fonts", () => {
  const josefin = { id: "josefin-sans", name: "Josefin Sans", mood: "sans", added: true };
  it("adds a Google font by the name typed, says so, and shows the server's reason when a name is refused", async () => {
    owner();
    let refuse = true;
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded() },
      "POST /kitchen/menus/fonts": () =>
        refuse
          ? {
              status: 400,
              body: { error: "No Google font with that name was found. Check the spelling on fonts.google.com.", field: "name" },
            }
          : { status: 201, body: { font: josefin } },
    });
    render(<MenusScreen role="owner" />);
    const fontsPart = within(await screen.findByRole("region", { name: "Extra fonts" }));
    // Three fonts come with this stand-in server; none was added yet.
    expect(fontsPart.getByText(/^Menus come with 3 fonts\./)).toBeTruthy();
    expect(fontsPart.getByText("No extra fonts yet.")).toBeTruthy();
    const add = fontsPart.getByRole("button", { name: "Add this font" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(fontsPart.getByLabelText(/^Name of the Google font/), { target: { value: "Josefine Sans" } });
    fireEvent.click(add);
    expect(await screen.findByText(/No Google font with that name was found/)).toBeTruthy();
    expect((screen.getByLabelText(/^Name of the Google font/) as HTMLInputElement).value).toBe("Josefine Sans");
    refuse = false;
    fireEvent.change(screen.getByLabelText(/^Name of the Google font/), { target: { value: "Josefin Sans" } });
    fireEvent.click(screen.getByRole("button", { name: "Add this font" }));
    expect(await screen.findByText("Josefin Sans is added. Choose it as the font of a menu.")).toBeTruthy();
    expect(server.sent("/kitchen/menus/fonts").map((c) => c.body)).toEqual([{ name: "Josefine Sans" }, { name: "Josefin Sans" }]);
    // The list is read again after a font was added.
    await waitFor(() => expect(server.sent("/kitchen/menus")).toHaveLength(2));
  });

  it("lists an added font with its licence text, offers it for a menu, loads it from this server, and removes it", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded({ fonts: [...fonts, josefin] }) },
      "POST /kitchen/menus/preview": {
        body: answer({
          look: { ...look, headingFont: "josefin-sans", bodyFont: "lora" },
          fontStacks: { heading: '"Josefin Sans", sans-serif', body: '"Lora", serif' },
          ownFonts: ["josefin-sans"],
        }),
      },
      "DELETE /kitchen/menus/fonts/josefin-sans": { body: { ok: true } },
    });
    render(<MenusScreen role="owner" />);
    const licence = await screen.findByRole("link", { name: "Licence text of Josefin Sans" });
    expect(licence.getAttribute("href")).toBe("/api/kitchen/menus/fonts/josefin-sans/LICENSE.txt");
    fireEvent.click(screen.getByRole("button", { name: "Change Lunch" }));
    const heading = (await screen.findByLabelText("Heading font")) as HTMLSelectElement;
    expect([...heading.options].map((o) => o.textContent)).toContain("Josefin Sans (modern sans)");
    // The added font comes from the business's own font address, the built-in one from the screen app's folder.
    await waitFor(() =>
      expect(document.head.querySelector('link[data-menu-font="josefin-sans"]')?.getAttribute("href")).toBe(
        "/api/kitchen/menus/fonts/josefin-sans/faces.css",
      ),
    );
    expect(document.head.querySelector('link[data-menu-font="lora"]')?.getAttribute("href")).toBe("/screen/fonts/lora/faces.css");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove the font Josefin Sans" }));
    expect(await screen.findByText("Josefin Sans is removed.")).toBeTruthy();
    expect(server.sent("/kitchen/menus/fonts/josefin-sans").map((c) => c.method)).toEqual(["DELETE"]);
  });

  it("shows a person who may only read the added fonts, with nothing to add or remove", async () => {
    rememberAccess("viewer", ["device.read"]);
    fakeServer({ "GET /kitchen/menus": { body: loaded({ fonts: [...fonts, josefin] }) } });
    render(<MenusScreen role="viewer" />);
    expect(await screen.findByRole("link", { name: "Licence text of Josefin Sans" })).toBeTruthy();
    expect(screen.queryByLabelText(/^Name of the Google font/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove the font Josefin Sans" })).toBeNull();
  });
});

describe("schedules", () => {
  it("makes a schedule from lines of menu, days and times, and what to show outside them", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded() },
      "POST /kitchen/menu-schedules": { status: 201, body: { schedule: { id: "s1" } } },
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a schedule" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Week" } });
    fireEvent.change(screen.getByLabelText("Line 1: times"), { target: { value: "11:30-14:30" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Line 1: days" })).getByRole("button", { name: "Sat" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Line 1: days" })).getByRole("button", { name: "Sun" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    fireEvent.change(screen.getByLabelText("Line 2: menu"), { target: { value: "m2" } });
    fireEvent.change(screen.getByLabelText("Line 2: times"), { target: { value: "18:00-23:00" } });
    fireEvent.click(screen.getByRole("button", { name: "A notice" }));
    fireEvent.change(screen.getByLabelText(/^Notice/), { target: { value: "Closed. Back at 18:00." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menu-schedules").length).toBe(1));
    const days = ["mon", "tue", "wed", "thu", "fri"];
    expect(server.sent("/kitchen/menu-schedules")[0]!.body).toEqual({
      name: "Week",
      entries: [
        { menuId: "m1", days, windows: "11:30-14:30" },
        { menuId: "m2", days: [...days, "sat", "sun"], windows: "18:00-23:00" },
      ],
      outside: { kind: "notice", notice: "Closed. Back at 18:00." },
    });
    expect(await screen.findByText("Saved the schedule “Week”.")).toBeTruthy();
  });

  it("names a menu to show when nothing is scheduled, which then takes the place of the notice", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded() },
      "POST /kitchen/menu-schedules": { status: 201, body: { schedule: { id: "s1" } } },
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a schedule" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Week" } });
    expect(screen.getByRole("group", { name: "Outside every time" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Menu to show when nothing is scheduled/), { target: { value: "m2" } });
    expect(screen.queryByRole("group", { name: "Outside every time" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menu-schedules").length).toBe(1));
    expect((server.sent("/kitchen/menu-schedules")[0]!.body as { outside: unknown }).outside).toEqual({
      kind: "nothing",
      notice: "",
      menuId: "m2",
    });
  });
});

describe("a picture for when nothing is scheduled", () => {
  it("saves the schedule first and then sends the picture to it as the body", async () => {
    owner();
    const fetched: { path: string; init?: RequestInit }[] = [];
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded() },
      "POST /kitchen/menu-schedules": { status: 201, body: { schedule: { id: "s1" } } },
    });
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/kitchen/menu-schedules/s1/picture") {
        fetched.push({ path: String(input), init });
        return new Response("{}", { status: 200 });
      }
      return inner(input, init);
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a schedule" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Week" } });
    fireEvent.click(screen.getByRole("button", { name: "A picture" }));
    const file = new File([new Uint8Array([1, 2, 3])], "closed.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Picture to show"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetched).toHaveLength(1));
    expect((server.sent("/kitchen/menu-schedules")[0]!.body as { outside: unknown }).outside).toEqual({ kind: "picture", notice: "" });
    expect(fetched[0]!.init?.method).toBe("PUT");
    expect(fetched[0]!.init?.body).toBe(file);
    expect(await screen.findByText("Saved the schedule “Week”.")).toBeTruthy();
  });

  it("shows the picture a schedule has, and says what went wrong when a new one is refused", async () => {
    owner();
    const week = {
      id: "sc1",
      name: "Week",
      entries: [{ menuId: "m1", days: ["mon"], windows: "" }],
      outside: { kind: "picture", notice: "", picture: { imageId: "img1", width: 1920, height: 1080 } },
    };
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded({ schedules: [week] }) },
      "PUT /kitchen/menu-schedules/sc1": { body: { schedule: week } },
    });
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === "/api/kitchen/menu-schedules/sc1/picture"
        ? new Response(JSON.stringify({ error: "That file isn't a picture.", field: "file" }), { status: 400 })
        : inner(input, init),
    );
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Week" }));
    const img = screen.getByAltText("The picture shown when nothing is scheduled") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/api/kitchen/menu-schedules/sc1/picture?v=img1");
    fireEvent.change(screen.getByLabelText("Replace the picture"), { target: { files: [new File(["x"], "notes.txt")] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findAllByText("That file isn't a picture.")).length).toBeGreaterThan(0);
    // The picture is never part of what the form saves: the upload sets it.
    expect((server.sent("/kitchen/menu-schedules/sc1")[0]!.body as { outside: unknown }).outside).toEqual({ kind: "picture", notice: "" });
  });
});

describe("the logo", () => {
  it("sends the picture as the body with its size, and shows it from this server", async () => {
    owner();
    const fetched: { path: string; init?: RequestInit }[] = [];
    const base = fakeServer({ "GET /kitchen/menus": { body: loaded({ logo: "L1" }) } });
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/kitchen/menu-logo") {
        fetched.push({ path: String(input), init });
        return new Response("{}", { status: 200 });
      }
      return inner(input, init);
    });
    render(<MenusScreen role="owner" />);
    const img = (await screen.findByAltText("Your logo")) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/api/kitchen/menu-logo?v=L1");
    const file = new File([new Uint8Array([1, 2, 3])], "logo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Logo picture"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Use this logo" }));
    await waitFor(() => expect(fetched).toHaveLength(1));
    expect(fetched[0]!.init?.method).toBe("PUT");
    expect(fetched[0]!.init?.body).toBe(file);
    expect(base.calls.length).toBeGreaterThan(0);
    expect(await screen.findByText("The logo is saved.")).toBeTruthy();
  });

  it("is taken away with one button", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded({ logo: "L1" }) },
      "DELETE /kitchen/menu-logo": { body: { ok: true } },
    });
    render(<MenusScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove the logo" }));
    expect(await screen.findByText("The logo is removed.")).toBeTruthy();
    expect(server.sent("/kitchen/menu-logo")).toHaveLength(1);
  });
});

describe("the screens form", () => {
  const menuScreen = {
    id: "d1",
    name: "Window TV",
    siteId: "s1",
    mode: "menu",
    config: { channel: "dine_in", categories: [] },
    lastSeenAt: Date.now(),
  };
  it("lets a menu screen show several menus in turn, in the order they were tapped, each for the seconds typed", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [menuScreen] } },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/menus": { body: loaded() },
      "PATCH /kitchen/screens/d1": { body: { ok: true } },
    });
    render(<ScreensScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Window TV" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Several menus in turn" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Several menus in turn" }));
    expect(screen.getByText(/Choose at least two menus/)).toBeTruthy();
    const group = screen.getByRole("group", { name: "Menus to show in turn" });
    const names = within(group)
      .getAllByRole("button")
      .map((b) => b.textContent);
    // Tapped second first: that is the order on the screen.
    fireEvent.click(within(group).getByRole("button", { name: names[1]! }));
    fireEvent.click(within(group).getByRole("button", { name: names[0]! }));
    expect(screen.getByText(new RegExp(`Shown in this order: ${names[1]}, ${names[0]}\\.`))).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Seconds each menu stays"), { target: { value: "30" } });
    // A standing TV that can't turn its own picture gets the page turned.
    fireEvent.click(screen.getByRole("button", { name: "Turn the page to the right" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/screens/d1").some((c) => c.method === "PATCH")).toBe(true));
    const config = (server.sent("/kitchen/screens/d1").find((c) => c.method === "PATCH")!.body as { config: { menuIds: string[] } }).config;
    expect(config).toMatchObject({ menuId: null, scheduleId: null, turnSeconds: 30, quarterTurn: "right" });
    expect(config.menuIds).toHaveLength(2);
  });

  it("points a menu screen at a built menu, or at a schedule, and says the look is then decided there", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [menuScreen] } },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/menus": {
        body: loaded({ schedules: [{ id: "sc1", name: "Week", entries: [], outside: { kind: "nothing", notice: "" } }] }),
      },
      "PATCH /kitchen/screens/d1": { body: { ok: true } },
    });
    render(<ScreensScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Window TV" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "One of your menus" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "One of your menus" }));
    expect(screen.getByText(/decides the style, colours, fonts/)).toBeTruthy();
    expect(screen.queryByLabelText("Categories to show")).toBeNull();
    fireEvent.change(screen.getByLabelText("Menu"), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/screens/d1").some((c) => c.method === "PATCH")).toBe(true));
    expect((server.sent("/kitchen/screens/d1").find((c) => c.method === "PATCH")!.body as { config: object }).config).toMatchObject({
      menuId: "m2",
      scheduleId: null,
    });
  });
});
