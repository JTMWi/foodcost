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
    expect(screen.getByRole("button", { name: "Add a picture menu" })).toBeTruthy();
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
    fireEvent.click(await screen.findByRole("button", { name: "Brief for your designer" }));
    expect(screen.getByRole("heading", { name: "Brief for the designer of a menu screen" })).toBeTruthy();
    expect(screen.getByText(/Leave every price spot empty/)).toBeTruthy();
    const copied: string[] = [];
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (text: string) => void copied.push(text) } });
    fireEvent.click(screen.getByRole("button", { name: "Copy the brief" }));
    expect(await screen.findByText("Copied. Paste it into a mail to your designer.")).toBeTruthy();
    expect(copied[0]).toContain("- Leave every price spot empty.");
    expect(copied[0]!.split("\n")[0]).toBe("Brief for the designer of a menu screen");
    fireEvent.click(screen.getByRole("button", { name: "Fonts and licences" }));
    expect(went).toEqual(["fonts"]);
    fireEvent.click(screen.getByRole("button", { name: "Back to menus" }));
    expect(screen.getByRole("button", { name: "Add a picture menu" })).toBeTruthy();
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
    expect(document.head.querySelector('link[data-menu-font="lora"]')?.getAttribute("href")).toBe("/screen/fonts/lora/faces.css");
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
      layout: {
        bars: "#000000",
        soldOut: "nothing",
        price: "symbol",
        boxes: [
          {
            ...priceBox,
            kind: "name",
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
    // In the middle: (100 - 20) / 2 = 40 % from the left, (100 - 5) / 2 = 47.5 % from the top.
    expect((screen.getByLabelText("From the left (%)") as HTMLInputElement).value).toBe("40");
    expect((screen.getByLabelText("From the top (%)") as HTMLInputElement).value).toBe("47.5");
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
    fireEvent.click(await screen.findByRole("button", { name: "Add a picture menu" }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Board" } });
    fireEvent.click(screen.getByRole("button", { name: "Takeaway" }));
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
});
