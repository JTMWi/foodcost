import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerSetup } from "../src/screens/ServerSetup.tsx";
import { fakeServer } from "./server.ts";

/* The set-up wizard: what it asks, what it sends, and that the seal key is shown before it goes on. */
const all = { address: true, database: true, product: true, name: true };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the set-up wizard", () => {
  it("fills in the address of the browser, sends the answers, and shows the seal key before going on", async () => {
    let setUp = false;
    const server = fakeServer({
      "POST /setup/server": () => {
        setUp = true;
        return { body: { ok: true, sealKey: "c2VhbC1rZXk=", baseURL: window.location.origin } };
      },
      "GET /setup": () => ({ body: setUp ? { needsFirstUser: true, productName: "Shifty", startApp: "shifts" } : { serverSetup: all } }),
    });
    const onDone = vi.fn();
    render(<ServerSetup needs={all} onDone={onDone} />);
    expect((screen.getByLabelText("Address people open") as HTMLInputElement).value).toBe(window.location.origin);
    fireEvent.change(screen.getByLabelText("Set-up code"), { target: { value: "ABCD-2345" } });
    fireEvent.click(screen.getByRole("button", { name: "Shift planning" }));
    // The name that is used when the field stays empty follows the product.
    expect(screen.getByText("Leave empty for Shifty.")).toBeTruthy();
    // SQLite asks for nothing more.
    expect(screen.queryByLabelText("PostgreSQL address")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set up this server" }));

    expect(await screen.findByText("c2VhbC1rZXk=")).toBeTruthy();
    expect(server.sent("/setup/server")[0]!.body).toEqual({
      code: "ABCD-2345",
      baseURL: window.location.origin,
      database: "sqlite",
      databaseUrl: "",
      startApp: "shifts",
      productName: "",
    });
    // Nothing moves until the person says the key is saved.
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "I have saved the key, go on" }));
    expect(await screen.findByText("Starting the server…")).toBeTruthy();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), { timeout: 4000 });
  });

  it("asks for a PostgreSQL address only when PostgreSQL is chosen, and puts what is wrong with it under it", async () => {
    const server = fakeServer({
      "POST /setup/server": { status: 400, body: { error: "That account is a superuser.", field: "databaseUrl" } },
    });
    render(<ServerSetup needs={all} onDone={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Set-up code"), { target: { value: "ABCD-2345" } });
    fireEvent.click(screen.getByRole("button", { name: "PostgreSQL" }));
    fireEvent.change(screen.getByLabelText("PostgreSQL address"), { target: { value: "postgres://postgres:pw@db:5432/app" } });
    fireEvent.click(screen.getByRole("button", { name: "Set up this server" }));
    await waitFor(() => expect(screen.getByLabelText("PostgreSQL address").getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByText("That account is a superuser.")).toBeTruthy();
    expect(server.sent("/setup/server")[0]!.body).toMatchObject({
      database: "postgres",
      databaseUrl: "postgres://postgres:pw@db:5432/app",
    });
    // Still on the form, to try again.
    expect(screen.getByRole("button", { name: "Set up this server" })).toBeTruthy();
  });

  it("asks only for the code where the server's own .env has the rest", () => {
    fakeServer({});
    render(<ServerSetup needs={{ address: false, database: false, product: false, name: false }} onDone={vi.fn()} />);
    expect(screen.getByLabelText("Set-up code")).toBeTruthy();
    for (const label of ["Address people open", "Name on the screens (optional)"]) expect(screen.queryByLabelText(label)).toBeNull();
    expect(screen.queryByText("Database")).toBeNull();
    expect(screen.queryByText("What is this server for?")).toBeNull();
  });

  it("points to the address that was given when it isn't the one in the browser", async () => {
    fakeServer({ "POST /setup/server": { body: { ok: true, sealKey: null, baseURL: "https://bar.example.com" } } });
    const onDone = vi.fn();
    render(<ServerSetup needs={all} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText("Set-up code"), { target: { value: "ABCD-2345" } });
    fireEvent.change(screen.getByLabelText("Address people open"), { target: { value: "https://bar.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Food costing" }));
    fireEvent.click(screen.getByRole("button", { name: "Set up this server" }));
    expect((await screen.findByRole("link", { name: "Open https://bar.example.com" })).getAttribute("href")).toBe(
      "https://bar.example.com",
    );
    expect(onDone).not.toHaveBeenCalled();
  });
});
