import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { LookScreen } from "../src/screens/Look.tsx";
import { lookFile, readLookFile } from "../src/look-file.ts";
import { fakeServer } from "./server.ts";

/* Management > Look (ADR 0047): the business's look for everyone, with a preview, saved only on Save. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const saved = {
  theme: "menu",
  density: "compact",
  font: null,
  corners: "round",
  band: { color: "#1f3d2b", text: "#ffffff" },
  button: null,
};

const show = (look: unknown) => {
  const server = fakeServer({
    "GET /kitchen/look": { body: { look } },
    "PUT /kitchen/look": (call) => ({ body: { look: call.body } }),
    "DELETE /kitchen/look": { body: { look: null } },
  });
  render(
    <AppearanceProvider>
      <LookScreen />
    </AppearanceProvider>,
  );
  return server;
};

describe("the Look page", () => {
  it("shows the saved look and sends the changed one", async () => {
    const server = show(saved);
    const start = await screen.findByRole("group", { name: "Starting look" });
    expect(within(start).getByRole("button", { name: "Menu card" }).getAttribute("aria-pressed")).toBe("true");
    expect(
      within(screen.getByRole("group", { name: "Corners" }))
        .getByRole("button", { name: "Round" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect((screen.getByLabelText("Band colour") as HTMLInputElement).value).toBe("#1f3d2b");
    fireEvent.click(within(start).getByRole("button", { name: "Pass ticket" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Font" })).getByRole("button", { name: "Hanken Grotesk" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Main button and current menu item" })).getByRole("button", { name: "Own colours" }),
    );
    fireEvent.change(screen.getByLabelText("Button colour"), { target: { value: "#b42318" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the look" }));
    await waitFor(() => expect(server.sent("/kitchen/look").some((c) => c.method === "PUT")).toBe(true));
    expect(server.sent("/kitchen/look").at(-1)?.body).toEqual({
      ...saved,
      theme: "ticket",
      font: "hanken",
      button: { color: "#b42318", text: "#ffffff" },
    });
    await screen.findByText("Saved. Everyone sees the new look the next time a page loads.");
    // The page itself follows the saved look at once.
    expect(document.documentElement.dataset.fcTheme).toBe("ticket");
    expect(document.documentElement.style.getPropertyValue("--fc-action")).toBe("#b42318");
  });

  it("refuses to save a colour pair too faint to read, and says what the contrast is", async () => {
    const server = show(saved);
    await screen.findByRole("group", { name: "Starting look" });
    fireEvent.change(screen.getByLabelText("Band colour"), { target: { value: "#777777" } });
    expect(await screen.findByText(/Contrast 4\.5 to 1: too faint to read/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save the look" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Band colour"), { target: { value: "#000000" } });
    expect(await screen.findByText("Contrast 21.0 to 1")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save the look" }) as HTMLButtonElement).disabled).toBe(false);
    expect(server.sent("/kitchen/look").filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("goes back to the standard look, and offers that only while one is saved", async () => {
    const server = show(saved);
    fireEvent.click(await screen.findByRole("button", { name: "Back to the standard look" }));
    await waitFor(() => expect(server.sent("/kitchen/look").some((c) => c.method === "DELETE")).toBe(true));
    await screen.findByText("The business follows the standard look again.");
    expect(screen.queryByRole("button", { name: "Back to the standard look" })).toBeNull();
    cleanup();
    show(null);
    await screen.findByText("The business follows the standard look. Whatever you save here replaces it for everyone.");
    expect(screen.queryByRole("button", { name: "Back to the standard look" })).toBeNull();
  });

  it("writes and reads a look file, and turns down any other file", () => {
    const text = lookFile({ ...saved, corners: "round", font: null } as never);
    expect(JSON.parse(text).kind).toBe("foodcost-look");
    expect(readLookFile(text)).toEqual(saved);
    expect(readLookFile('{"theme":"menu"}')).toBeNull();
    expect(readLookFile("not json")).toBeNull();
    // A file with a colour that is not one comes in without that pair; the server checks again on Save.
    expect(readLookFile(JSON.stringify({ kind: "foodcost-look", theme: "ticket", band: { color: "red", text: "#fff" } }))?.band).toBeNull();
  });
});
