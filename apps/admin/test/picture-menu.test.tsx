import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { MenusScreen } from "../src/screens/Menus.tsx";
import { fakeServer } from "./server.ts";

/* An owner puts live boxes on their own artwork (ADR 0029, amendment): what the editor shows, works out and sends. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.head.querySelectorAll("link[data-menu-font]").forEach((l) => l.remove());
});
const owner = () => rememberAccess("owner", ["device.read", "device.write"]);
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
};
const fonts = [
  { id: "lora", name: "Lora", mood: "serif" },
  { id: "inter", name: "Inter", mood: "sans" },
];
const priceBox = {
  id: "b1",
  kind: "price",
  itemId: "soup",
  x: 0.7,
  y: 0.2,
  w: 0.2,
  h: 0.05,
  font: "lora",
  size: 0.04,
  color: "#ffffff",
  bold: true,
  align: "right",
  patch: null,
};
const board = (boxes: object[] = [priceBox], extra: object = {}) => ({
  id: "m9",
  name: "Board",
  channel: "dine_in",
  categories: [],
  look,
  kind: "picture",
  picture: { imageId: "img1", width: 1920, height: 1080 },
  layout: { bars: "#000000", soldOut: "words", boxes },
  ...extra,
});
const loaded = (menus: object[]) => ({ menus, schedules: [], logo: null, categories: ["Mains", "Starters"], fonts });
const dishes = {
  currency: "EUR",
  dishes: [
    { id: "steak", category: "Mains", name: "Steak", priceCents: 2400, soldOut: true },
    { id: "soup", category: "Starters", name: "Tomato soup", priceCents: 750, soldOut: false },
    { id: "salad", category: "Starters", name: "Salad", priceCents: 900, soldOut: false },
  ],
};
const open = async (menus: object[], more: Record<string, object> = {}) => {
  owner();
  const server = fakeServer({ "GET /kitchen/menus": { body: loaded(menus) }, "GET /kitchen/menus/m9/dishes": { body: dishes }, ...more });
  const view = render(<MenusScreen role="owner" go={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Change Board" }));
  await screen.findByRole("group", { name: "The picture with its boxes" });
  return { server, ...view };
};
const stage = () => screen.getByRole("group", { name: "The picture with its boxes" });

describe("a picture menu in the list", () => {
  it("says it is your picture and how many boxes it has, next to the built menus", async () => {
    owner();
    fakeServer({
      "GET /kitchen/menus": {
        body: loaded([board([priceBox, { ...priceBox, id: "b2" }]), board([priceBox], { id: "m8", name: "Drinks" })]),
      },
    });
    render(<MenusScreen role="owner" go={() => {}} />);
    expect(await screen.findByText("Your picture, 2 boxes")).toBeTruthy();
    expect(screen.getByText("Your picture, 1 box")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn an image into a menu" })).toBeTruthy();
  });

  it("says how many boxes show nothing because their dish is gone, as the server counted them", async () => {
    owner();
    fakeServer({
      "GET /kitchen/menus": { body: { ...loaded([board([priceBox, { ...priceBox, id: "b2", itemId: "old" }])]), gone: { m9: 1 } } },
    });
    render(<MenusScreen role="owner" go={() => {}} />);
    expect(await screen.findByText("Your picture, 2 boxes. 1 box shows nothing: its dish is no longer on the menu.")).toBeTruthy();
  });

  it("has a brief for the designer that can be copied, and says when this browser won't copy", async () => {
    owner();
    fakeServer({ "GET /kitchen/menus": { body: loaded([]) } });
    const went: string[] = [];
    render(<MenusScreen role="owner" go={(to) => went.push(to)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Advice for menu design" }));
    expect(screen.getByRole("heading", { name: "Advice for menu design" })).toBeTruthy();
    expect(screen.getByText("Leave the space open where you want to place text or prices.")).toBeTruthy();
    const copied: string[] = [];
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (text: string) => void copied.push(text) } });
    fireEvent.click(screen.getByRole("button", { name: "Copy the brief" }));
    expect(await screen.findByText("Copied. Paste it into a mail to your designer.")).toBeTruthy();
    expect(copied[0]).toContain("- Leave the space open where you want to place text or prices.");
    expect(copied[0]!.split("\n")[0]).toBe("Advice for menu design");
    expect(screen.queryByRole("button", { name: "Fonts and licences" })).toBeNull();
    expect(went).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Back to menus" }));
    expect(screen.getByRole("button", { name: "Turn an image into a menu" })).toBeTruthy();
  });
});

describe("the picture menu editor", () => {
  it("draws the artwork from this server with the live price in its box, the font's sheet, and the sold-out dish as the TV shows it", async () => {
    const { container } = await open([
      board([priceBox, { ...priceBox, id: "b2", itemId: "steak", y: 0.3 }, { ...priceBox, id: "b3", kind: "soldout", y: 0.4 }]),
    ]);
    expect(container.querySelector("img.pm-picture")?.getAttribute("src")).toBe("/api/kitchen/menus/m9/picture?v=img1");
    expect(container.querySelector('[data-box="b1"]')?.textContent).toMatch(/7[.,]50/);
    // Steak is sold out: its price box says so.
    expect(container.querySelector('[data-box="b2"]')?.textContent).toBe("Sold out");
    // A sold-out mark of a dish that is not sold out shows nothing on a TV; here it is grey, so it can be placed.
    expect(container.querySelector('[data-box="b3"]')?.className).toContain("pm-box--ghost");
    // The font's sheet is added after the menu is drawn.
    await waitFor(() =>
      expect(document.head.querySelector('link[data-menu-font="lora"]')?.getAttribute("href")).toBe("/screen/fonts/lora/faces.css"),
    );
    expect(screen.getByText("The picture is 1920 by 1080 pixels.")).toBeTruthy();
    expect(within(stage()).getByRole("button", { name: "Price of Tomato soup" })).toBeTruthy();
    expect(within(stage()).getByRole("button", { name: "Sold-out mark of Tomato soup" })).toBeTruthy();
  });

  it("moves the chosen box with the arrow keys, 0.2 % a press and 1 % with Shift, and sends where it ended", async () => {
    const { server } = await open([board()], { "PUT /kitchen/menus/m9": { body: { menu: board() } } });
    const handle = within(stage()).getByRole("button", { name: "Price of Tomato soup" });
    fireEvent.click(handle);
    expect(handle.getAttribute("aria-pressed")).toBe("true");
    // 70 % + 0.2 % = 70.2 %; 20 % + 1 % = 21 %.
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    fireEvent.keyDown(handle, { key: "ArrowDown", shiftKey: true });
    expect((screen.getByLabelText("From the left (%)") as HTMLInputElement).value).toBe("70.2");
    expect((screen.getByLabelText("From the top (%)") as HTMLInputElement).value).toBe("21");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus/m9").some((c) => c.method === "PUT")).toBe(true));
    expect(server.sent("/kitchen/menus/m9").find((c) => c.method === "PUT")!.body).toEqual({
      name: "Board",
      channel: "dine_in",
      layout: { bars: "#000000", soldOut: "words", price: "symbol", boxes: [{ ...priceBox, x: 0.702, y: 0.21 }] },
    });
    expect(await screen.findByText("Saved “Board”.")).toBeTruthy();
  });

  it("takes typed numbers, keeps a box inside the picture, and changes dish, kind, font and colour of the chosen box", async () => {
    const { server } = await open([board()], { "PUT /kitchen/menus/m9": { body: { menu: board() } } });
    fireEvent.click(within(stage()).getByRole("button", { name: "Price of Tomato soup" }));
    // 95 % from the left with a width of 20 % would reach over the edge: it stops at 80 %.
    fireEvent.change(screen.getByLabelText("From the left (%)"), { target: { value: "95" } });
    fireEvent.change(screen.getByLabelText("Width (%)"), { target: { value: "12,5" } });
    fireEvent.change(screen.getByLabelText("Text height (% of the picture's height)"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Dish"), { target: { value: "salad" } });
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    fireEvent.change(screen.getByLabelText("Font"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/^Text colour/), { target: { value: "#b4472a" } });
    fireEvent.change(screen.getByLabelText(/^Patch colour/), { target: { value: "#fafafa" } });
    fireEvent.click(screen.getByRole("button", { name: "Centre" }));
    fireEvent.click(screen.getByRole("button", { name: "Nothing" }));
    expect(within(stage()).getByRole("button", { name: "Name of Salad" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus/m9").some((c) => c.method === "PUT")).toBe(true));
    expect(server.sent("/kitchen/menus/m9").find((c) => c.method === "PUT")!.body).toEqual({
      name: "Board",
      channel: "dine_in",
      layout: {
        bars: "#000000",
        soldOut: "nothing",
        price: "symbol",
        boxes: [
          {
            ...priceBox,
            kind: "name",
            text: "",
            channel: null,
            icon: false,
            itemId: "salad",
            x: 0.8,
            w: 0.125,
            size: 0.05,
            font: null,
            color: "#b4472a",
            patch: "#fafafa",
            align: "center",
          },
        ],
      },
    });
  });

  it("adds a price for the first dish without one, in the style of the last box, and the next dish below with one tap", async () => {
    await open([board()]);
    // Steak is the first dish that has no price box yet.
    fireEvent.click(screen.getByRole("button", { name: "Add a price" }));
    const added = within(stage()).getByRole("button", { name: "Price of Steak" });
    expect(added.getAttribute("aria-pressed")).toBe("true");
    // Boxes are already there, so the new one goes to the right (100 - 8 - 20 = 72 %) and under the lowest one.
    expect((screen.getByLabelText("From the left (%)") as HTMLInputElement).value).toBe("72");
    expect((screen.getByLabelText("From the top (%)") as HTMLInputElement).value).toBe("27");
    expect((screen.getByLabelText("Font") as HTMLSelectElement).value).toBe("lora");
    // Steak is the last of Mains: nothing to add below it.
    fireEvent.click(screen.getByRole("button", { name: "Same again below" }));
    expect(screen.getByText(/last dish of its category/)).toBeTruthy();
    // Tomato soup is followed by Salad, one row (5 %) down: 20 % + 5 % = 25 %.
    fireEvent.click(within(stage()).getByRole("button", { name: "Price of Tomato soup" }));
    fireEvent.click(screen.getByRole("button", { name: "Same again below" }));
    expect(within(stage()).getByRole("button", { name: "Price of Salad" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("From the top (%)") as HTMLInputElement).value).toBe("25");
    fireEvent.click(screen.getByRole("button", { name: "Remove this box" }));
    expect(within(stage()).queryByRole("button", { name: "Price of Salad" })).toBeNull();
    // Discard goes back to what was saved: one box.
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(within(stage()).getAllByRole("button")).toHaveLength(1);
  });

  it("fills a column: the next dishes of the category under the chosen box, with the space typed between the rows", async () => {
    await open([board()]);
    fireEvent.click(within(stage()).getByRole("button", { name: "Price of Tomato soup" }));
    expect(screen.getByText(/There is 1 more dish in this category/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("How many boxes to add"), { target: { value: "two" } });
    fireEvent.click(screen.getByRole("button", { name: "Fill the column" }));
    expect(screen.getByText(/as a whole number, 1 or more/)).toBeTruthy();
    // Empty means every dish left: Salad, one row (5 %) and 1 % lower: 20 + 5 + 1 = 26 %.
    fireEvent.change(screen.getByLabelText("How many boxes to add"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Space between the rows (% of the picture's height)"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Fill the column" }));
    expect(screen.getByText("Added 1 box under it.")).toBeTruthy();
    expect(within(stage()).getByRole("button", { name: "Price of Salad" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("From the top (%)") as HTMLInputElement).value).toBe("26");
    // Salad is the last starter.
    fireEvent.click(screen.getByRole("button", { name: "Fill the column" }));
    expect(screen.getByText(/last dish of its category/)).toBeTruthy();
    expect(within(stage()).getAllByRole("button")).toHaveLength(2);
  });

  it("writes prices the way the menu is set, in the picture at once and in what is saved", async () => {
    const { server, container } = await open([board()], { "PUT /kitchen/menus/m9": { body: { menu: board() } } });
    expect(container.querySelector('[data-box="b1"]')?.textContent).toMatch(/€/);
    fireEvent.click(screen.getByRole("button", { name: /^12 and 12[.,]50$/ }));
    expect(container.querySelector('[data-box="b1"]')?.textContent).toMatch(/^7[.,]50$/);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus/m9").some((c) => c.method === "PUT")).toBe(true));
    expect((server.sent("/kitchen/menus/m9").find((c) => c.method === "PUT")!.body as { layout: { price: string } }).layout.price).toBe(
      "short",
    );
  });

  it("adds a note with the owner's own words, which names no dish and is sent with its words", async () => {
    const { server, container } = await open([board()], { "PUT /kitchen/menus/m9": { body: { menu: board() } } });
    fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    expect(within(stage()).getByRole("button", { name: "Note “Your note”" }).getAttribute("aria-pressed")).toBe("true");
    // A note has words to type and no dish to choose, and nothing to repeat for a next dish.
    expect(screen.queryByLabelText("Dish")).toBeNull();
    expect(screen.queryByRole("button", { name: "Same again below" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Words of the note"), { target: { value: "Soup of the day" } });
    expect(within(stage()).getByRole("button", { name: "Note “Soup of the day”" })).toBeTruthy();
    expect([...container.querySelectorAll(".pm-box")].map((b) => b.textContent)).toContain("Soup of the day");
    // Changed into a description, it takes the first dish (Steak) and lets go of its words.
    fireEvent.click(screen.getByRole("button", { name: "Description" }));
    expect(within(stage()).getByRole("button", { name: "Description of Steak" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    fireEvent.change(screen.getByLabelText("Words of the note"), { target: { value: "Ask for the specials" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus/m9").some((c) => c.method === "PUT")).toBe(true));
    const sent = server.sent("/kitchen/menus/m9").find((c) => c.method === "PUT")!.body as { layout: { boxes: Record<string, unknown>[] } };
    expect(sent.layout.boxes).toHaveLength(2);
    expect(sent.layout.boxes[1]).toMatchObject({ kind: "note", itemId: "", text: "Ask for the specials" });
  });

  it("shows a dish's description and allergens in their boxes, and grey words where the dish has none", async () => {
    const withFacts = {
      currency: "EUR",
      dishes: [
        {
          id: "soup",
          category: "Starters",
          name: "Tomato soup",
          priceCents: 750,
          soldOut: false,
          description: "With basil",
          allergens: { known: true, contains: ["celery"], mayContain: [] },
        },
        {
          id: "salad",
          category: "Starters",
          name: "Salad",
          priceCents: 900,
          soldOut: false,
          description: null,
          allergens: { known: false, contains: [], mayContain: [] },
        },
      ],
    };
    const { container } = await open(
      [
        board([
          { ...priceBox, id: "d1", kind: "description" },
          { ...priceBox, id: "a1", kind: "allergens", y: 0.3 },
          { ...priceBox, id: "d2", kind: "description", itemId: "salad", y: 0.4 },
          { ...priceBox, id: "a2", kind: "allergens", itemId: "salad", y: 0.5 },
        ]),
      ],
      { "GET /kitchen/menus/m9/dishes": { body: withFacts } },
    );
    expect(container.querySelector('[data-box="d1"]')?.textContent).toBe("With basil");
    expect(container.querySelector('[data-box="a1"]')?.textContent).toBe("Contains: celery");
    expect(container.querySelector('[data-box="d2"]')?.textContent).toBe("No description");
    expect(container.querySelector('[data-box="d2"]')?.className).toContain("pm-box--ghost");
    // The salad has an ingredient nobody checked: the screen asks to ask, and never says it is free of anything.
    expect(container.querySelector('[data-box="a2"]')?.textContent).toBe("Ask our staff about allergens");
    expect(within(stage()).getByRole("button", { name: "Allergens of Salad" })).toBeTruthy();
  });

  it("loads a layout file through the server without saving it, and says what was matched by name and what was left out", async () => {
    const loadedLayout = { bars: "#222222", soldOut: "nothing", price: "plain", boxes: [{ ...priceBox, id: "f1", itemId: "salad" }] };
    const { server } = await open([board()], {
      "POST /kitchen/menus/m9/layout-file": { body: { layout: loadedLayout, byName: 1, dropped: 2 } },
    });
    expect(screen.getByRole("link", { name: "Download the layout (as it was last saved)" }).getAttribute("href")).toBe(
      "/api/kitchen/menus/m9/layout-file",
    );
    const input = screen.getByLabelText("A layout file to load");
    const file = { foodcostLayout: 1, layout: loadedLayout, dishes: {} };
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(file)], "board layout.json", { type: "application/json" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Load this layout" }));
    expect(
      await screen.findByText(
        "Loaded 1 box. Look it over, then save. 1 box found its dish by name. 2 boxes were left out: their dishes are not on your menu.",
      ),
    ).toBeTruthy();
    expect(server.sent("/kitchen/menus/m9/layout-file")[0]!.body).toEqual({ file });
    expect(within(stage()).getByRole("button", { name: "Price of Salad" })).toBeTruthy();
    expect((screen.getByLabelText("Colour beside the picture") as HTMLInputElement).value).toBe("#222222");
    // Nothing was saved by loading.
    expect(server.sent("/kitchen/menus/m9").some((c) => c.method === "PUT")).toBe(false);
    // A file that is not JSON is refused here, before anything is sent.
    fireEvent.change(input, { target: { files: [new File(["not a layout"], "notes.txt")] } });
    fireEvent.click(screen.getByRole("button", { name: "Load this layout" }));
    expect(await screen.findByText(/can't be read as a layout/)).toBeTruthy();
    expect(server.sent("/kitchen/menus/m9/layout-file")).toHaveLength(1);
  });

  it("puts back the layout from before the last save, only when the server keeps one", async () => {
    await open([board()]);
    expect(screen.queryByRole("button", { name: "Put back the layout from before the last save" })).toBeNull();
    cleanup();
    const before = board([{ ...priceBox, id: "old", itemId: "salad" }], { canPutBack: true });
    const { server } = await open([board([priceBox], { canPutBack: true })], {
      "POST /kitchen/menus/m9/layout-back": { body: { menu: before } },
    });
    fireEvent.click(screen.getByRole("button", { name: "Put back the layout from before the last save" }));
    expect(await screen.findByText(/The layout from before the last save is back/)).toBeTruthy();
    expect(server.sent("/kitchen/menus/m9/layout-back")).toHaveLength(1);
    expect(within(stage()).getByRole("button", { name: "Price of Salad" })).toBeTruthy();
    expect(within(stage()).queryByRole("button", { name: "Price of Tomato soup" })).toBeNull();
  });

  it("says which boxes name a dish that is gone, and shows the server's words when a save is refused", async () => {
    const { server } = await open([board([priceBox, { ...priceBox, id: "b2", itemId: "old-dish", y: 0.3 }])], {
      "PUT /kitchen/menus/m9": {
        status: 400,
        body: { error: "Box 2 names a dish that isn't yours any more. Choose another dish for it, or remove the box.", field: "boxes" },
      },
    });
    expect(screen.getByText(/1 box names a dish that is no longer on the menu/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Price of a dish that is gone \(shows nothing/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Box 2 names a dish that isn't yours any more/)).toBeTruthy();
    expect(server.sent("/kitchen/menus/m9")).toHaveLength(1);
  });

  it("makes a new picture menu: the menu first, then the design as a file, and opens the editor on it", async () => {
    owner();
    const made = board([], { picture: null });
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded([]) },
      "POST /kitchen/menus": { status: 201, body: { menu: made } },
      "PUT /kitchen/menus/m9/picture": { body: { menu: board([]), pages: 3 } },
      "GET /kitchen/menus/m9/dishes": { body: dishes },
    });
    render(<MenusScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn an image into a menu" }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Board" } });
    // Dine in is chosen to start with, and one kind always stays chosen: takeaway on, then dine in off.
    fireEvent.click(screen.getByRole("button", { name: "Takeaway" }));
    fireEvent.click(screen.getByRole("button", { name: "Dine in" }));
    fireEvent.click(screen.getByRole("button", { name: "Takeaway" }));
    expect(screen.getByRole("button", { name: "Takeaway" }).getAttribute("aria-pressed")).toBe("true");
    // Without a file nothing is sent.
    fireEvent.click(screen.getByRole("button", { name: "Make the menu" }));
    expect(screen.getByText("Choose the design file first.")).toBeTruthy();
    expect(server.sent("/kitchen/menus").filter((c) => c.method === "POST")).toHaveLength(0);
    const file = new File([new Uint8Array([1, 2, 3])], "menu.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("The design (PNG, JPG or PDF)"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Make the menu" }));
    await screen.findByRole("group", { name: "The picture with its boxes" });
    expect(server.sent("/kitchen/menus").find((c) => c.method === "POST")!.body).toEqual({
      name: "Board",
      channel: "takeaway",
      kind: "picture",
    });
    expect(server.calls.find((c) => c.method === "PUT")!.path).toBe("/kitchen/menus/m9/picture?page=1");
    // A PDF of three pages: the first is shown and the others can be chosen.
    expect(screen.getByText("That PDF has 3 pages. Page 1 is shown; choose another one here.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Page of the PDF"), { target: { value: "2" } });
    await waitFor(() => expect(server.calls.some((c) => c.path === "/kitchen/menus/m9/picture?page=2")).toBe(true));
    expect(screen.getByText("No boxes yet. Add a price to start.")).toBeTruthy();
  });

  it("adds a price box for each kind that is ticked, side by side, and removes a box with its button or the Delete key", async () => {
    await open([board()]);
    const kinds = screen.getByRole("group", { name: "“Add a price” adds a box for" });
    for (const name of ["Dine in", "Takeaway", "Delivery"]) fireEvent.click(within(kinds).getByRole("button", { name }));
    fireEvent.click(screen.getByRole("button", { name: "Add a price" }));
    // Three boxes of 20 % with 1 % between, ending 8 % from the right edge: 30 %, then 51 % and 72 % from the left.
    const dineIn = within(stage()).getByRole("button", { name: "Price of Steak, Dine in" });
    expect(dineIn.getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("From the left (%)") as HTMLInputElement).value).toBe("30");
    fireEvent.click(within(stage()).getByRole("button", { name: "Price of Steak, Takeaway" }));
    expect((screen.getByLabelText("From the left (%)") as HTMLInputElement).value).toBe("51");
    fireEvent.click(within(stage()).getByRole("button", { name: "Price of Steak, Delivery" }));
    expect((screen.getByLabelText("From the left (%)") as HTMLInputElement).value).toBe("72");
    // The button to remove the chosen box is the first thing under its name.
    const panel = screen.getByRole("region", { name: "The chosen box" });
    expect(within(panel).getAllByRole("button")[0]!.textContent).toBe("Remove this box");
    fireEvent.click(within(panel).getByRole("button", { name: "Remove this box" }));
    expect(within(stage()).queryByRole("button", { name: "Price of Steak, Delivery" })).toBeNull();
    fireEvent.keyDown(within(stage()).getByRole("button", { name: "Price of Steak, Takeaway" }), { key: "Delete" });
    expect(within(stage()).queryByRole("button", { name: "Price of Steak, Takeaway" })).toBeNull();
    expect(within(stage()).getAllByRole("button")).toHaveLength(2);
  });

  it("lays guide lines down and across, moves and removes them, keeps them in this browser and never sends them", async () => {
    localStorage.clear();
    const { server } = await open([board()], { "PUT /kitchen/menus/m9": { body: { menu: board() } } });
    fireEvent.click(screen.getByRole("button", { name: "Add a guide line down" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a guide line across" }));
    const down = within(stage()).getByRole("button", { name: "Guide line down, 50 % from the left" });
    // One press of the right arrow with Shift is 1 %.
    fireEvent.keyDown(down, { key: "ArrowRight", shiftKey: true });
    expect(within(stage()).getByRole("button", { name: "Guide line down, 51 % from the left" })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("foodcost.admin.guides.m9")!)).toEqual({ down: [0.51], across: [0.5] });
    fireEvent.keyDown(within(stage()).getByRole("button", { name: "Guide line across, 50 % from the top" }), { key: "Delete" });
    expect(within(stage()).queryByRole("button", { name: /Guide line across/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a guide line across" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove all guide lines" }));
    expect(within(stage()).queryByRole("button", { name: /Guide line/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a guide line down" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus/m9")).toHaveLength(1));
    // The lines are not part of the menu: what is saved does not name them.
    expect(JSON.stringify(server.sent("/kitchen/menus/m9")[0]!.body)).not.toMatch(/guide|"down"|"across"/);
  });

  it("takes a design that is dropped on the file field, one file at a time", async () => {
    owner();
    const server = fakeServer({
      "GET /kitchen/menus": { body: loaded([]) },
      "POST /kitchen/menus": { status: 201, body: { menu: board([], { picture: null }) } },
      "PUT /kitchen/menus/m9/picture": { body: { menu: board([]), pages: 1 } },
      "GET /kitchen/menus/m9/dishes": { body: dishes },
    });
    render(<MenusScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn an image into a menu" }));
    expect(screen.getByRole("heading", { name: "New menu from image" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Board" } });
    fireEvent.click(screen.getByRole("button", { name: "Delivery" }));
    const zone = screen.getByLabelText("The design (PNG, JPG or PDF)").parentElement!;
    const file = new File([new Uint8Array([1, 2, 3])], "board.png", { type: "image/png" });
    fireEvent.drop(zone, { dataTransfer: { files: [file, file] } });
    expect(screen.getByText("Drop one file at a time.")).toBeTruthy();
    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    expect(screen.getByText("Chosen: board.png")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the menu" }));
    await screen.findByRole("group", { name: "The picture with its boxes" });
    // Dine in and delivery were chosen: the menu's own kind is the first, and "Add a price" starts with both.
    expect(server.sent("/kitchen/menus").find((c) => c.method === "POST")!.body).toEqual({
      name: "Board",
      channel: "dine_in",
      kind: "picture",
    });
    const kinds = screen.getByRole("group", { name: "“Add a price” adds a box for" });
    expect(within(kinds).getByRole("button", { name: "Delivery" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(kinds).getByRole("button", { name: "Takeaway" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("changes the menu's kind of price with three buttons, gives a box its own, and adds a header as a word or an icon", async () => {
    const three = {
      currency: "EUR",
      dishes: [
        {
          id: "soup",
          category: "Starters",
          name: "Tomato soup",
          priceCents: 750,
          prices: { dine_in: 750, takeaway: 650, delivery: null },
          soldOut: false,
        },
      ],
    };
    const { server, container } = await open([board()], {
      "GET /kitchen/menus/m9/dishes": { body: three },
      "PUT /kitchen/menus/m9": { body: { menu: board() } },
    });
    const shown = (id: string) => container.querySelector(`[data-box="${id}"]`)?.textContent ?? "";
    const menuPrices = () => screen.getByRole("group", { name: "Prices for" });
    expect(within(menuPrices()).getByRole("button", { name: "Dine in" }).getAttribute("aria-pressed")).toBe("true");
    expect(shown("b1")).toMatch(/7[.,]50/);
    // The whole menu on takeaway prices: the box follows at once, before anything is saved.
    fireEvent.click(within(menuPrices()).getByRole("button", { name: "Takeaway" }));
    expect(shown("b1")).toMatch(/6[.,]50/);

    // A second price box takes its own kind: dine in, whatever the menu shows.
    fireEvent.click(screen.getByRole("button", { name: "Add a price" }));
    const own = () => screen.getByRole("group", { name: "Price for" });
    expect(within(own()).getByRole("button", { name: "The menu’s (Takeaway)" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(own()).getByRole("button", { name: "Dine in" }));
    expect(within(stage()).getByRole("button", { name: "Price of Tomato soup, Dine in" })).toBeTruthy();

    // A header above that column: it starts with the kind of the price box it was made from, names no dish, and can be an icon.
    fireEvent.click(screen.getByRole("button", { name: "Add a column header" }));
    expect(within(stage()).getByRole("button", { name: "Header “Dine in”" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByLabelText("Dish")).toBeNull();
    expect(screen.queryByRole("button", { name: "Same again below" })).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Header for" })).getByRole("button", { name: "Delivery" }));
    expect(container.querySelector(".pm-box--channel")?.textContent).toBe("Delivery");
    fireEvent.click(screen.getByRole("button", { name: "An icon (table, bag, scooter)" }));
    expect(container.querySelector('.pm-box--channel svg[data-channel="delivery"]')?.getAttribute("aria-label")).toBe("Delivery");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus/m9").some((c) => c.method === "PUT")).toBe(true));
    const sent = server.sent("/kitchen/menus/m9").find((c) => c.method === "PUT")!.body as {
      channel: string;
      layout: { boxes: Record<string, unknown>[] };
    };
    expect(sent.channel).toBe("takeaway");
    expect(sent.layout.boxes).toHaveLength(3);
    expect(sent.layout.boxes[1]).toMatchObject({ kind: "price", itemId: "soup", channel: "dine_in", icon: false });
    expect(sent.layout.boxes[2]).toMatchObject({ kind: "channel", itemId: "", channel: "delivery", icon: true });
  });
});
