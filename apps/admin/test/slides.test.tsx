import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Slides } from "../src/screens/Slides.tsx";
import { fakeServer } from "./server.ts";

/* An owner or manager puts pictures on a screen set to show pictures (ADR 0029, phase 5). */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const slide = (id: string, extra: object = {}) => ({ id, seconds: 10, fit: "whole", from: null, until: null, ...extra });
const base = "/kitchen/screens/d1/slides";

describe("the pictures of a screen", () => {
  it("lists them in order with how long and which days, and says when there are none", async () => {
    fakeServer({
      [`GET ${base}`]: { body: { slides: [slide("a"), slide("b", { seconds: 20, from: "2027-03-01", until: "2027-03-31" })] } },
    });
    render(<Slides screenId="d1" />);
    expect(await screen.findByText("Picture 1")).toBeTruthy();
    expect(screen.getByText("Shows every day")).toBeTruthy();
    expect(screen.getByText("Shows 2027-03-01 to 2027-03-31")).toBeTruthy();
    expect((screen.getByLabelText("Seconds on screen, picture 2") as HTMLInputElement).value).toBe("20");
    // The first can't go earlier, the last can't go later.
    expect((screen.getByRole("button", { name: "Move picture 1 earlier" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move picture 2 later" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    fakeServer({ [`GET ${base}`]: { body: { slides: [] } } });
    render(<Slides screenId="d1" />);
    expect(await screen.findByText("No pictures yet.")).toBeTruthy();
  });

  it("sends the chosen file as the body, then lists again", async () => {
    let n = 0;
    const server = fakeServer({
      [`GET ${base}`]: () => ({ body: { slides: n ? [slide("a")] : [] } }),
      [`POST ${base}`]: () => {
        n = 1;
        return { status: 201, body: { slides: [slide("a")] } };
      },
    });
    render(<Slides screenId="d1" />);
    await screen.findByText("No pictures yet.");
    const add = screen.getByRole("button", { name: "Add to the screen" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    const file = new File([new Uint8Array([1, 2, 3])], "menu.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Picture or PDF"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Add to the screen" }));
    expect(await screen.findByText("Picture 1")).toBeTruthy();
    const post = server.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe(base);
    const init = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls.find(
      (c) => c[1]?.method === "POST",
    )![1];
    expect(init.body).toBe(file);
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/octet-stream");
  });

  it("shows the server's plain words when a file is refused", async () => {
    fakeServer({
      [`GET ${base}`]: { body: { slides: [] } },
      [`POST ${base}`]: {
        status: 400,
        body: { error: "This PDF is locked with a password. Save a copy without the password and try again.", field: "file" },
      },
    });
    render(<Slides screenId="d1" />);
    await screen.findByText("No pictures yet.");
    fireEvent.change(screen.getByLabelText("Picture or PDF"), { target: { files: [new File([new Uint8Array([1])], "x.pdf")] } });
    fireEvent.click(screen.getByRole("button", { name: "Add to the screen" }));
    expect(await screen.findByText(/locked with a password/)).toBeTruthy();
  });

  it("saves seconds, fit and days exactly as typed, and sends empty days as none", async () => {
    const server = fakeServer({
      [`GET ${base}`]: { body: { slides: [slide("a")] } },
      [`PATCH ${base}/a`]: { body: { slide: slide("a") } },
    });
    render(<Slides screenId="d1" />);
    fireEvent.change(await screen.findByLabelText("Seconds on screen, picture 1"), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Fill the screen" }));
    fireEvent.change(screen.getByLabelText("First day, picture 1"), { target: { value: "2027-03-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save picture 1" }));
    await waitFor(() => expect(server.sent(`${base}/a`).some((c) => c.method === "PATCH")).toBe(true));
    expect(server.sent(`${base}/a`).find((c) => c.method === "PATCH")!.body).toEqual({
      seconds: 25,
      fit: "fill",
      from: "2027-03-01",
      until: null,
    });
  });

  it("moves a picture, and removes it in two taps", async () => {
    const server = fakeServer({
      [`GET ${base}`]: { body: { slides: [slide("a"), slide("b")] } },
      [`POST ${base}/b/move`]: { body: { slides: [] } },
      [`DELETE ${base}/a`]: { body: { ok: true } },
    });
    render(<Slides screenId="d1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Move picture 2 earlier" }));
    await waitFor(() => expect(server.sent(`${base}/b/move`)).toHaveLength(1));
    expect(server.sent(`${base}/b/move`)[0]!.body).toEqual({ direction: "up" });
    fireEvent.click(screen.getByRole("button", { name: "Remove picture 1" }));
    expect(server.sent(`${base}/a`).some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove picture 1" }));
    await waitFor(() => expect(server.sent(`${base}/a`).some((c) => c.method === "DELETE")).toBe(true));
  });
});
