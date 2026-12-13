import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Pictures } from "../src/modes/Pictures.tsx";
import { fakeServer } from "./server.ts";

/* Pictures on a screen (ADR 0029, phase 5): the whole screen, several in turn. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const config = { name: "Window", mode: "pictures" as const, siteName: "Main", config: {}, now: Date.now() };

describe("the pictures screen", () => {
  it("shows the first picture from this server, whole or filled as it was set", async () => {
    fakeServer({ "GET /slides": { body: { slides: [{ id: "s1", seconds: 10, fit: "fill" }] } } });
    render(<Pictures config={config} />);
    const img = (await screen.findByRole("img")) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/api/screen/slides/s1/picture");
    expect(img.className).toContain("sc-picture--fill");
  });

  it("shows the next picture after the seconds of the one on show, and goes round", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeServer({
      "GET /slides": {
        body: {
          slides: [
            { id: "a", seconds: 5, fit: "whole" },
            { id: "b", seconds: 20, fit: "whole" },
          ],
        },
      },
    });
    render(<Pictures config={config} />);
    const src = () => (screen.getByRole("img") as HTMLImageElement).getAttribute("src");
    await screen.findByRole("img");
    expect(src()).toBe("/api/screen/slides/a/picture");
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_100)));
    await waitFor(() => expect(src()).toBe("/api/screen/slides/b/picture"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(19_000)));
    expect(src()).toBe("/api/screen/slides/b/picture");
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_200)));
    await waitFor(() => expect(src()).toBe("/api/screen/slides/a/picture"));
  });

  it("says what to do when nothing shows today, and shows no picture then", async () => {
    fakeServer({ "GET /slides": { body: { slides: [] } } });
    render(<Pictures config={config} />);
    expect(await screen.findByText(/no picture to show today/)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
