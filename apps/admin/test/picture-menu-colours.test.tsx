import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { MenusScreen } from "../src/screens/Menus.tsx";
import { fakeServer } from "./server.ts";

/*
 * Colours in the picture menu editor: a warning for text that is hard to read on the picture, and a colour picked from the picture.
 * The picture here is two pixels: the left half black, the right half white (a test browser draws no pictures, so the reader is stood in).
 */
vi.mock("../src/picture-pixels.ts", () => ({
  loadPixels: async () => ({ width: 2, height: 1, data: [0, 0, 0, 255, 255, 255, 255, 255] }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const priceBox = {
  id: "b1",
  kind: "price",
  itemId: "soup",
  x: 0.7,
  y: 0.2,
  w: 0.2,
  h: 0.05,
  font: null,
  size: 0.04,
  color: "#ffffff",
  bold: false,
  align: "right",
  patch: null,
};
const board = {
  id: "m9",
  name: "Board",
  channel: "dine_in",
  categories: [],
  look: {},
  kind: "picture",
  picture: { imageId: "img1", width: 1920, height: 1080 },
  layout: { bars: "#000000", soldOut: "words", price: "symbol", boxes: [priceBox] },
};
const open = async () => {
  rememberAccess("owner", ["device.read", "device.write"]);
  const server = fakeServer({
    "GET /kitchen/menus": { body: { menus: [board], schedules: [], logo: null, categories: [], fonts: [] } },
    "GET /kitchen/menus/m9/dishes": {
      body: { currency: "EUR", dishes: [{ id: "soup", category: "Starters", name: "Tomato soup", priceCents: 750, soldOut: false }] },
    },
    "PUT /kitchen/menus/m9": { body: { menu: board } },
  });
  render(<MenusScreen role="owner" go={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Change Board" }));
  await screen.findByRole("group", { name: "The picture with its boxes" });
  return server;
};
const stage = () => screen.getByRole("group", { name: "The picture with its boxes" });

describe("colours in the picture menu editor", () => {
  it("warns that white text on the white half is hard to read, until a dark patch is behind it", async () => {
    await open();
    // The box is at 70 to 90 % from the left: all on the white half. White on white is 1 to 1.
    expect(await screen.findByRole("button", { name: "Price of Tomato soup (hard to read on what is behind it)" })).toBeTruthy();
    fireEvent.click(within(stage()).getByRole("button", { name: "Price of Tomato soup" }));
    expect(screen.getByText(/hard to read on the picture behind it/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Patch colour behind the text"), { target: { value: "#222222" } });
    expect(screen.queryByText(/hard to read/)).toBeNull();
    // A patch that is as light as the text is no help, and the words say it is the patch.
    fireEvent.change(screen.getByLabelText("Patch colour behind the text"), { target: { value: "#eeeeee" } });
    expect(screen.getByText(/hard to read on its patch colour/)).toBeTruthy();
  });

  it("picks the text colour from the spot that is clicked in the picture, and saves it", async () => {
    const server = await open();
    fireEvent.click(within(stage()).getByRole("button", { name: "Price of Tomato soup" }));
    fireEvent.click(await screen.findByRole("button", { name: "Pick the text colour from the picture" }));
    expect(screen.getByText("Now click the colour you want in the picture.")).toBeTruthy();
    const over = screen.getByRole("button", { name: "Click the colour you want in the picture" });
    vi.spyOn(over, "getBoundingClientRect").mockReturnValue({ left: 100, top: 50, width: 400, height: 200 } as DOMRect);
    // 200 px from the left edge of the window is 100 px into a picture 400 px wide: a quarter, on the black half.
    fireEvent.click(over, { clientX: 200, clientY: 150 });
    expect((screen.getByLabelText("Text colour") as HTMLInputElement).value).toBe("#000000");
    // Black on the white half reads well, and picking is over.
    expect(screen.queryByText(/hard to read/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Click the colour you want in the picture" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/menus/m9").some((c) => c.method === "PUT")).toBe(true));
    const sent = server.sent("/kitchen/menus/m9").find((c) => c.method === "PUT")!.body as { layout: { boxes: { color: string }[] } };
    expect(sent.layout.boxes[0]!.color).toBe("#000000");
  });

  it("picks the colour beside the picture too, and stops picking when asked", async () => {
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Pick this colour from the picture" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop picking" }));
    expect(screen.queryByRole("button", { name: "Click the colour you want in the picture" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pick this colour from the picture" }));
    const over = screen.getByRole("button", { name: "Click the colour you want in the picture" });
    vi.spyOn(over, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 400, height: 200 } as DOMRect);
    fireEvent.click(over, { clientX: 300, clientY: 10 });
    expect((screen.getByLabelText("Colour beside the picture") as HTMLInputElement).value).toBe("#ffffff");
  });
});
