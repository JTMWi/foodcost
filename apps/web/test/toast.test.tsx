import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearToasts, Notice, showToast, Toaster, TOAST_FADE_MS, TOAST_MS } from "@foodcost/ui";
import { ImportScreen } from "../src/screens/Import.tsx";
import { fakeServer } from "./server.ts";

/* Pop-up messages at the bottom of the screen: they come on top of the inline notices and go by themselves. */
afterEach(() => {
  cleanup();
  clearToasts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("pop-up messages", () => {
  it("announces an error, keeps it longer than a plain message, and can be dismissed", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => void showToast("Recipe saved.", "info"));
    act(() => void showToast("Could not save.", "error"));
    expect(screen.getByRole("status").textContent).toContain("Recipe saved.");
    expect(screen.getByRole("alert").textContent).toContain("Could not save.");
    act(() => void vi.advanceTimersByTime(TOAST_MS.info + 10));
    // Its time is up: it fades, then it is gone.
    expect(screen.getByText("Recipe saved.").closest(".fc-toast")!.className).toContain("fc-toast--leaving");
    act(() => void vi.advanceTimersByTime(TOAST_FADE_MS));
    expect(screen.queryByText("Recipe saved.")).toBeNull();
    expect(screen.getByText("Could not save.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss this message" }));
    expect(screen.queryByText("Could not save.")).toBeNull();
  });

  it("does not add the same words twice, and goes when its time is up even with the pointer on it", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => void showToast("Same.", "error"));
    act(() => void showToast("Same.", "error"));
    expect(screen.getAllByText("Same.")).toHaveLength(1);
    fireEvent.mouseEnter(screen.getByRole("alert"));
    act(() => void vi.advanceTimersByTime(TOAST_MS.error + TOAST_FADE_MS + 10));
    expect(screen.queryByText("Same.")).toBeNull();
  });

  it("fades out on a tap anywhere else, but not on a tap on the message, and work in progress stays", () => {
    vi.useFakeTimers();
    render(
      <>
        <button type="button">Elsewhere</button>
        <Toaster />
      </>,
    );
    act(() => void showToast("Could not save.", "error"));
    act(() => void showToast("Saving 5 recipes…", "info", { sticky: true }));
    fireEvent.pointerDown(screen.getByText("Could not save."));
    act(() => void vi.advanceTimersByTime(TOAST_FADE_MS + 10));
    expect(screen.getByText("Could not save.")).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.getByText("Could not save.").closest(".fc-toast")!.className).toContain("fc-toast--leaving");
    act(() => void vi.advanceTimersByTime(TOAST_FADE_MS + 10));
    expect(screen.queryByText("Could not save.")).toBeNull();
    expect(screen.getByText("Saving 5 recipes…")).toBeTruthy();
  });

  it("a notice with toast shows twice (inline and pop-up) but is announced once", () => {
    render(
      <>
        <Notice tone="error" toast>
          Enter how many servings Soup makes.
        </Notice>
        <Toaster />
      </>,
    );
    expect(screen.getAllByText("Enter how many servings Soup makes.")).toHaveLength(2);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("an import says it is saving while it saves, then that it is saved", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const server = fakeServer({
      "GET /kitchen/import/settings": { body: { mealie: { url: "", tokenSet: false, configured: false }, learned: 0, editable: false } },
      "GET /kitchen/ingredients": { body: [{ id: "flour", name: "Flour" }] },
      "POST /kitchen/import/preview": {
        body: {
          drafts: [
            {
              source: { type: "url", ref: "https://x.test/f", url: "https://x.test/f" },
              name: "Focaccia",
              servings: 8,
              lines: [],
              steps: ["Bake."],
              stepWaits: [null],
              times: {},
              nutrition: null,
              description: "",
              alreadyImported: null,
            },
          ],
          errors: [],
        },
      },
      "POST /kitchen/import/commit": { body: { recipes: [{ id: "r1", name: "Focaccia" }], newIngredients: [], batchId: "b1" } },
    });
    const base = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/commit")) await gate;
      return base(input, init);
    });
    render(
      <>
        <ImportScreen go={vi.fn()} />
        <Toaster />
      </>,
    );
    fireEvent.change(await screen.findByLabelText(/Web addresses of recipe pages/), { target: { value: "https://x.test/f" } });
    fireEvent.click(screen.getByRole("button", { name: "Read recipes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save 1 recipe" }));
    expect(await screen.findByText("Saving 1 recipe… This can take a moment.")).toBeTruthy();
    open();
    await waitFor(() => expect(screen.queryByText(/Saving 1 recipe…/)).toBeNull());
    expect(screen.getAllByText("Saved 1 recipe.").length).toBeGreaterThan(0);
    expect(server.sent("/kitchen/import/commit")).toHaveLength(1);
  });
});
