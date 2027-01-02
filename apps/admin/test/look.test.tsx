import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider, type Look } from "@foodcost/ui";
import { LookScreen } from "../src/screens/Look.tsx";
import { lookFile, lookFileName, readLookFile } from "../src/look-file.ts";
import { fakeServer } from "./server.ts";

/* Management > Look (ADR 0047): the business's looks under a name, the live one among them, and whole sample pages. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Saved = Look & { id: string; name: string; updatedAt: number };
const warm: Saved = {
  id: "l-warm",
  name: "Warm bistro",
  updatedAt: 1,
  theme: "menu",
  density: "compact",
  font: null,
  corners: "round",
  band: { color: "#1f3d2b", text: "#ffffff" },
  button: null,
  kitchen: null,
  menus: null,
  sizes: null,
};
const cool: Saved = { ...warm, id: "l-cool", name: "Cool counter", theme: "ticket", band: null };
const values = ({ theme, density, font, corners, band, button, kitchen, menus, sizes }: Saved): Look => ({
  theme,
  density,
  font,
  corners,
  band,
  button,
  kitchen,
  menus,
  sizes,
});

const NO_KINDS = { backOffice: null, staff: null, kitchen: null, customer: null };
const show = (looks: Saved[], live: unknown, kinds: Record<string, unknown> = NO_KINDS) => {
  let n = 0;
  const server = fakeServer({
    "GET /kitchen/looks": { body: { looks } },
    "GET /kitchen/look": { body: { look: live } },
    "GET /kitchen/look/kinds": { body: { kinds } },
    "PUT /kitchen/look/kitchen": (call) => ({ body: { kind: "kitchen", look: call.body } }),
    "DELETE /kitchen/look/kitchen": { body: { kind: "kitchen", look: null } },
    "PUT /kitchen/look": (call) => ({ body: { look: call.body } }),
    "DELETE /kitchen/look": { body: { look: null } },
    "POST /kitchen/looks": (call) => ({ status: 201, body: { look: { ...(call.body as object), id: `new-${++n}`, updatedAt: 9 } } }),
    "PUT /kitchen/looks/l-warm": (call) => ({ body: { look: { ...(call.body as object), id: "l-warm", updatedAt: 9 } } }),
    "PUT /kitchen/looks/new-1": (call) => ({ body: { look: { ...(call.body as object), id: "new-1", updatedAt: 9 } } }),
    "DELETE /kitchen/looks/l-cool": { body: { ok: true } },
  });
  render(
    <AppearanceProvider>
      <LookScreen />
    </AppearanceProvider>,
  );
  return server;
};

describe("the Look page", () => {
  it("lists the saved looks, opens the live one and saves a change that everyone then gets", async () => {
    const server = show([warm, cool], values(warm));
    const list = await screen.findByRole("list");
    expect(
      within(list)
        .getAllByRole("button", { pressed: true })
        .map((b) => b.textContent),
    ).toEqual(["Warm bistroMenu card"]);
    expect(within(list).getByText("Live")).toBeTruthy();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Warm bistro");
    expect(screen.getByText("This is the live look: saving it changes what everyone sees at their next page load.")).toBeTruthy();
    expect((screen.getByLabelText("Band colour") as HTMLInputElement).value).toBe("#1f3d2b");
    fireEvent.click(within(screen.getByRole("group", { name: "Starting look" })).getByRole("button", { name: "Pass ticket" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Font" })).getByRole("button", { name: "Hanken Grotesk" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(server.sent("/kitchen/looks/l-warm").at(-1)?.body).toEqual({
      ...values(warm),
      theme: "ticket",
      font: "hanken",
      name: "Warm bistro",
    });
    // It was the live look, so the live look follows and the page itself at once.
    expect(
      server
        .sent("/kitchen/look")
        .filter((c) => c.method === "PUT")
        .at(-1)?.body,
    ).toEqual({ ...values(warm), theme: "ticket", font: "hanken" });
    expect(document.documentElement.dataset.fcTheme).toBe("ticket");
  });

  it("keeps a new look in the list without touching the live one, until it is used for the business", async () => {
    const server = show([warm], values(warm));
    await screen.findByRole("list");
    fireEvent.click(screen.getByRole("button", { name: "New look" }));
    expect(screen.getByText("A new look")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Summer terrace" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Corners" })).getByRole("button", { name: "Soft" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText('Saved in the list. Press "Use for the business" to give it to everyone.');
    expect(
      server
        .sent("/kitchen/looks")
        .filter((c) => c.method === "POST")
        .at(-1)?.body,
    ).toEqual({
      theme: "ticket",
      density: "comfortable",
      font: null,
      corners: "soft",
      band: null,
      button: null,
      kitchen: null,
      menus: null,
      sizes: null,
      name: "Summer terrace",
    });
    expect(server.sent("/kitchen/look").filter((c) => c.method === "PUT")).toHaveLength(0);
    const list = screen.getByRole("list");
    expect(
      within(list)
        .getAllByRole("button", { pressed: true })
        .map((b) => b.textContent),
    ).toEqual(["Summer terracePass ticket"]);
    fireEvent.click(screen.getByRole("button", { name: "Use for the business" }));
    await screen.findByText("This is now the look of the business. Everyone sees it the next time a page loads.");
    expect(
      server
        .sent("/kitchen/look")
        .filter((c) => c.method === "PUT")
        .at(-1)?.body,
    ).toMatchObject({ corners: "soft" });
    // The Live mark moved; the changed look went up once more under its own id, not as a new one.
    expect(within(within(list).getByText("Summer terrace").closest("li")!).getByText("Live")).toBeTruthy();
    expect(server.sent("/kitchen/looks").filter((c) => c.method === "POST")).toHaveLength(1);
  });

  /* A look per kind of screen (amendment of 2 January 2027). */
  it("gives one kind of screen a look of its own, marks it in the list, sends a change there too, and lets the kind follow the business again", async () => {
    const server = show([warm, cool], values(warm), { ...NO_KINDS, kitchen: values(cool) });
    const list = await screen.findByRole("list");
    const coolRow = within(list).getByText("Cool counter").closest("li")!;
    expect(within(coolRow).getByText("Kitchen displays")).toBeTruthy();
    expect(within(list).getByText("Live").closest("li")!.textContent).toContain("Warm bistro");
    const kinds = screen.getByRole("group", { name: "Use for one kind of screen" });
    expect(within(kinds).getByText("Follows Cool counter")).toBeTruthy();
    expect(within(kinds).getAllByText("Follows the business's look")).toHaveLength(3);
    // The open look (Warm bistro) goes to the kitchen displays instead.
    fireEvent.click(within(kinds).getByRole("button", { name: "Use for the kitchen displays" }));
    await screen.findByText("Kitchen displays: this look is in use there. Everyone sees it the next time such a page loads.");
    expect(
      server
        .sent("/kitchen/look/kitchen")
        .filter((c) => c.method === "PUT")
        .at(-1)?.body,
    ).toEqual(values(warm));
    expect(within(within(list).getByText("Warm bistro").closest("li")!).getByText("Kitchen displays")).toBeTruthy();
    expect(within(coolRow).queryByText("Kitchen displays")).toBeNull();
    expect(
      screen.getByText("In use for: Kitchen displays. Saving it changes what those screens show at their next page load."),
    ).toBeTruthy();
    // A saved change of that look goes to the kitchen displays again, beside the live look.
    fireEvent.click(within(screen.getByRole("group", { name: "Corners" })).getByRole("button", { name: "Square" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(
      server
        .sent("/kitchen/look/kitchen")
        .filter((c) => c.method === "PUT")
        .at(-1)?.body,
    ).toMatchObject({ corners: "square" });
    expect(
      server
        .sent("/kitchen/look")
        .filter((c) => c.method === "PUT")
        .at(-1)?.body,
    ).toMatchObject({ corners: "square" });
    // Back to the business's look for that kind: the mark goes, the business's look is untouched.
    fireEvent.click(within(kinds).getByRole("button", { name: "Follow the business's look again" }));
    await screen.findByText("Kitchen displays: follows the business's look again.");
    expect(server.sent("/kitchen/look/kitchen").filter((c) => c.method === "DELETE")).toHaveLength(1);
    expect(within(list).queryByText("Kitchen displays")).toBeNull();
    expect(server.sent("/kitchen/look").filter((c) => c.method === "DELETE")).toHaveLength(0);
  });

  it("refuses to save a colour pair too faint to read, and says what the contrast is", async () => {
    const server = show([warm], values(warm));
    await screen.findByRole("list");
    fireEvent.change(screen.getByLabelText("Band colour"), { target: { value: "#777777" } });
    expect(await screen.findByText(/Contrast 4\.5 to 1: too faint to read/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Band colour"), { target: { value: "#000000" } });
    expect(await screen.findByText("Contrast 21.0 to 1")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    expect(server.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("deletes a saved look in two taps, goes back to the standard look, and holds the open look while changes wait", async () => {
    const server = show([warm, cool], values(warm));
    const list = await screen.findByRole("list");
    const coolRow = within(list).getByText("Cool counter").closest("li")!;
    fireEvent.click(within(coolRow).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(coolRow).getByRole("button", { name: "Really delete?" }));
    await screen.findByText("Deleted. The business keeps whatever look it had.");
    expect(server.sent("/kitchen/looks/l-cool").map((c) => c.method)).toEqual(["DELETE"]);
    expect(within(list).queryByText("Cool counter")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to the standard look" }));
    await screen.findByText("The business follows the standard look again.");
    expect(server.sent("/kitchen/look").map((c) => c.method)).toContain("DELETE");
    expect(screen.queryByRole("button", { name: "Back to the standard look" })).toBeNull();
    // A changed form is not thrown away by opening another look.
    fireEvent.click(screen.getByRole("button", { name: "New look" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Half done" } });
    fireEvent.click(within(list).getByRole("button", { name: /Warm bistro/ }));
    expect(await screen.findByText("Save or discard your changes before opening another look.")).toBeTruthy();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Half done");
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Warm bistro");
  });

  it("shows whole sample pages at phone and desk width", async () => {
    show([warm], values(warm));
    await screen.findByRole("list");
    const samples = screen.getByRole("group", { name: "Preview" });
    expect(within(samples).getByText("Add an ingredient")).toBeTruthy();
    expect(within(samples).getByText("Tomatoes")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "Sample page" })).getByRole("button", { name: "Form" }));
    expect(within(samples).getByText("Counted in stock")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "Sample page" })).getByRole("button", { name: "Detail" }));
    expect(within(samples).getByText("No photo yet.")).toBeTruthy();
    expect(samples.querySelector(".bo-sample--desk")).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Width" })).getByRole("button", { name: "Desk" }));
    expect(samples.querySelector(".bo-sample--desk")).not.toBeNull();
    // The sample carries the look being made.
    expect(samples.querySelector(".bo-sample")?.getAttribute("data-fc-theme")).toBe("menu");
  });

  it("lets the kitchen display's orders be cards or a list, so many across, what first and how big, and shows it on a sample TV", async () => {
    const server = show([warm], values(warm));
    await screen.findByRole("list");
    const kds = screen.getByRole("group", { name: "Kitchen display" });
    fireEvent.click(within(within(kds).getByRole("group", { name: "Cards across" })).getByRole("button", { name: "3" }));
    fireEvent.click(
      within(within(kds).getByRole("group", { name: "A card shows first" })).getByRole("button", { name: "How long it waited" }),
    );
    fireEvent.click(within(within(kds).getByRole("group", { name: "Text size" })).getByRole("button", { name: "Large" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Sample page" })).getByRole("button", { name: "Kitchen display" }));
    const samples = screen.getByRole("img", { name: "Preview" });
    expect(within(samples).getByText("Table 4")).toBeTruthy();
    expect(within(samples).getAllByText("2 × Shakshuka")).toHaveLength(2);
    expect(samples.querySelector(".bo-kds__orders--cols-3.bo-kds__orders--text-large")).not.toBeNull();
    expect(samples.querySelectorAll(".bo-kds__order--first-time")).toHaveLength(4);
    // A list has no columns to choose; the choice is dropped with it.
    fireEvent.click(within(within(kds).getByRole("group", { name: "Orders as" })).getByRole("button", { name: "A list" }));
    expect(within(kds).queryByRole("group", { name: "Cards across" })).toBeNull();
    expect(samples.querySelector(".bo-kds__orders--list")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(server.sent("/kitchen/looks/l-warm").at(-1)?.body).toMatchObject({
      kitchen: { layout: "list", columns: 3, first: "time", text: "large", hide: [] },
    });
    // Which details a card shows: unticked is left out on the sample TV (and on the display), in the list's order.
    expect(within(samples).getByText("No nuts at the table")).toBeTruthy();
    fireEvent.click(within(kds).getByRole("checkbox", { name: "The order's note" }));
    fireEvent.click(within(kds).getByRole("checkbox", { name: "The number of guests" }));
    expect(samples.querySelectorAll(".bo-kds__order--hide-guests.bo-kds__order--hide-note")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(server.sent("/kitchen/looks/l-warm").at(-1)?.body).toMatchObject({
      kitchen: { layout: "list", columns: 3, first: "time", text: "large", hide: ["guests", "note"] },
    });
    fireEvent.click(within(kds).getByRole("checkbox", { name: "The order's note" }));
    fireEvent.click(within(kds).getByRole("checkbox", { name: "The number of guests" }));
    // Back to the standard choices: the look says nothing about the display again.
    fireEvent.click(within(within(kds).getByRole("group", { name: "Orders as" })).getByRole("button", { name: "Cards" }));
    fireEvent.click(within(within(kds).getByRole("group", { name: "Cards across" })).getByRole("button", { name: "As many as fit" }));
    fireEvent.click(
      within(within(kds).getByRole("group", { name: "A card shows first" })).getByRole("button", { name: "The order's name" }),
    );
    fireEvent.click(within(within(kds).getByRole("group", { name: "Text size" })).getByRole("button", { name: "Normal" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(server.sent("/kitchen/looks/l-warm").at(-1)?.body).toMatchObject({ kitchen: null });
  });

  it("moves the tab menu, the action menu and the sidebar on the sample pages, by pick-up and by the chips, and saves the places", async () => {
    const server = show([warm], values(warm));
    await screen.findByRole("list");
    const samples = screen.getByRole("group", { name: "Preview" });
    const page = () => samples.querySelector(".bo-sample")!;
    // Nothing moved: the sample carries no place attribute, and no slot shows until a menu is picked up.
    expect(page().hasAttribute("data-fc-tab-menu")).toBe(false);
    expect(within(samples).queryByRole("button", { name: /^Put the/ })).toBeNull();
    // Pick up the tab menu: only its other place is offered, and the status line says what is going on.
    fireEvent.click(within(samples).getByRole("button", { name: "Move the tab menu" }));
    expect(screen.getByRole("status").textContent).toBe("Moving the tab menu. Choose a place on the sample page, or press Escape.");
    expect(
      within(samples)
        .getAllByRole("button", { name: /^Put the/ })
        .map((b) => b.textContent),
    ).toEqual(["Put the tab menu in a row under the band"]);
    fireEvent.click(within(samples).getByRole("button", { name: "Put the tab menu in a row under the band" }));
    expect(screen.getByRole("status").textContent).toBe("");
    expect(page().getAttribute("data-fc-tab-menu")).toBe("row");
    expect(
      within(screen.getByRole("group", { name: "Tab menu" }).parentElement!)
        .getByRole("button", { name: "A row under the band" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    // Escape puts a picked-up menu down where it was.
    fireEvent.click(within(samples).getByRole("button", { name: "Move the action menu" }));
    fireEvent.keyDown(within(samples).getByRole("button", { name: "Move the action menu" }), { key: "Escape" });
    expect(within(samples).queryByRole("button", { name: /^Put the/ })).toBeNull();
    expect(page().hasAttribute("data-fc-action-menu")).toBe(false);
    // The chips move a menu too; the sidebar moves only on the desk sample (a phone always has the bottom bar).
    const menus = screen.getByRole("group", { name: "Menus" });
    fireEvent.click(
      within(within(menus).getByRole("group", { name: "Action menu" })).getByRole("button", { name: "At the bottom of the page" }),
    );
    expect(page().getAttribute("data-fc-action-menu")).toBe("bottom");
    expect(within(samples).queryByRole("button", { name: "Move the sidebar" })).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Width" })).getByRole("button", { name: "Desk" }));
    fireEvent.click(within(samples).getByRole("button", { name: "Move the sidebar" }));
    fireEvent.click(within(samples).getByRole("button", { name: "Put the sidebar at the bottom" }));
    expect(page().getAttribute("data-fc-sidebar")).toBe("bottom");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(server.sent("/kitchen/looks/l-warm").at(-1)?.body).toMatchObject({
      menus: { tabMenu: "row", actionMenu: "bottom", sidebar: "bottom" },
    });
    // Every menu back in its place: the look says nothing about them again.
    fireEvent.click(within(within(menus).getByRole("group", { name: "Tab menu" })).getByRole("button", { name: "In the band" }));
    fireEvent.click(within(within(menus).getByRole("group", { name: "Action menu" })).getByRole("button", { name: "Under the band" }));
    fireEvent.click(within(within(menus).getByRole("group", { name: "Sidebar, at a desk" })).getByRole("button", { name: "At the left" }));
    expect(page().hasAttribute("data-fc-sidebar")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(server.sent("/kitchen/looks/l-warm").at(-1)?.body).toMatchObject({ menus: null });
  });
});

describe("sizes as named values", () => {
  it("lets the text, the buttons and the page width be chosen, marks them on the sample page, and saves them with the look", async () => {
    const server = show([warm], values(warm));
    await screen.findByRole("list");
    const sizes = screen.getByRole("group", { name: "Sizes" });
    const samples = screen.getByRole("group", { name: "Preview" });
    const page = () => samples.querySelector(".bo-sample")!;
    expect(page().hasAttribute("data-fc-text")).toBe(false);
    fireEvent.click(within(within(sizes).getByRole("group", { name: "Text" })).getByRole("button", { name: "Larger" }));
    fireEvent.click(within(within(sizes).getByRole("group", { name: "Page width at a desk" })).getByRole("button", { name: "Wide" }));
    expect(page().getAttribute("data-fc-text")).toBe("larger");
    expect(page().getAttribute("data-fc-width")).toBe("wide");
    expect(page().hasAttribute("data-fc-controls")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(server.sent("/kitchen/looks/l-warm").at(-1)?.body).toMatchObject({
      sizes: { text: "larger", controls: "normal", width: "wide" },
    });
    // Back to the standard sizes: the look says nothing about them again.
    fireEvent.click(within(within(sizes).getByRole("group", { name: "Text" })).getByRole("button", { name: "Normal" }));
    fireEvent.click(within(within(sizes).getByRole("group", { name: "Page width at a desk" })).getByRole("button", { name: "Normal" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. Everyone sees the change the next time a page loads.");
    expect(server.sent("/kitchen/looks/l-warm").at(-1)?.body).toMatchObject({ sizes: null });
    expect(page().hasAttribute("data-fc-text")).toBe(false);
  });
});

describe("a look file", () => {
  const look = values(warm);
  it("carries the name and comes back with it, and an older file without a name still reads", () => {
    const text = lookFile(look, "Warm bistro");
    expect(JSON.parse(text)).toMatchObject({ kind: "foodcost-look", version: 1, name: "Warm bistro", theme: "menu" });
    expect(readLookFile(text)).toEqual({ look, name: "Warm bistro" });
    expect(readLookFile(lookFile(look))).toEqual({ look, name: null });
    expect(readLookFile(JSON.stringify({ kind: "foodcost-look", version: 1, name: "  ", theme: "label" }))?.name).toBeNull();
  });
  it("is nothing when the file is not a look file, or is damaged", () => {
    expect(readLookFile('{"kind":"foodcost-backup","theme":"menu"}')).toBeNull();
    expect(readLookFile("not json")).toBeNull();
    expect(readLookFile(JSON.stringify({ kind: "foodcost-look", theme: "neon" }))).toBeNull();
  });
  it("names the download after the look", () => {
    expect(lookFileName(look, "Warm bistro")).toBe("look-warm-bistro.json");
    expect(lookFileName(look, "Café Léon!")).toBe("look-cafe-leon.json");
    expect(lookFileName(look, "")).toBe("look-menu.json");
  });
});
