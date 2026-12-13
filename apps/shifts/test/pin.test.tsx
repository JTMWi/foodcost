import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyPinSection, PersonPinSection } from "../src/screens/Pin.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("my PIN", () => {
  it("is chosen twice, sent once, and never shown back", async () => {
    let set = false;
    const server = fakeServer({
      "GET /kitchen/my/pin": () => ({ body: { me: { id: "p1", name: "Ann" }, pin: { set, digits: set ? 5 : null, mustChange: false } } }),
      "PUT /kitchen/my/pin": () => {
        set = true;
        return { body: { pin: { set: true, digits: 5, mustChange: false } } };
      },
    });
    const { container } = render(<MyPinSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a PIN" }));
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "90413" } });
    fireEvent.change(screen.getByLabelText("New PIN again"), { target: { value: "90414" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the PIN" }));
    expect(await screen.findByText("The two PINs are not the same.")).toBeTruthy();
    expect(server.sent("/kitchen/my/pin").filter((c) => c.method === "PUT")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("New PIN again"), { target: { value: "90413" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the PIN" }));
    expect(await screen.findByText("Your PIN is saved.")).toBeTruthy();
    expect(server.sent("/kitchen/my/pin").find((c) => c.method === "PUT")!.body).toEqual({ pin: "90413" });
    expect(screen.getByText(/You have a PIN\./)).toBeTruthy();
    expect(container.textContent).not.toContain("90413");
  });

  it("shows the server's words when the PIN is too easy to guess", async () => {
    fakeServer({
      "GET /kitchen/my/pin": { body: { me: { id: "p1", name: "Ann" }, pin: { set: false, digits: null, mustChange: false } } },
      "PUT /kitchen/my/pin": {
        status: 400,
        body: { error: "That PIN is too easy to guess: digits in a row. Choose another.", field: "pin" },
      },
    });
    render(<MyPinSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a PIN" }));
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "1234" } });
    fireEvent.change(screen.getByLabelText("New PIN again"), { target: { value: "1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the PIN" }));
    expect(await screen.findByText(/digits in a row/)).toBeTruthy();
  });

  it("is not offered to a login that is nobody in the staff list", async () => {
    fakeServer({ "GET /kitchen/my/pin": { body: { me: null, pin: null } } });
    const { container } = render(<MyPinSection />);
    await waitFor(() => expect(container.textContent).toBe(""));
  });
});

describe("a person's PIN, for a manager", () => {
  it("can be cleared, and nobody sees it", async () => {
    let has = true;
    const server = fakeServer({
      "GET /kitchen/clock/pins": () => ({ body: { pins: has ? [{ staffId: "p1", digits: 5, mustChange: false, setAt: 1 }] : [] } }),
      "DELETE /kitchen/clock/pins/p1": () => {
        has = false;
        return { body: { cleared: true } };
      },
    });
    render(<PersonPinSection staffId="p1" hasLogin />);
    expect(await screen.findByText(/Has a PIN\. Nobody can read it/)).toBeTruthy();
    // A person with a login chooses their own: no one-time PIN for them.
    expect(screen.queryByRole("button", { name: "Give a one-time PIN" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear the PIN" }));
    expect(await screen.findByText(/The PIN is cleared/)).toBeTruthy();
    expect(server.sent("/kitchen/clock/pins/p1")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Clear the PIN" })).toBeNull();
  });

  it("gives someone with no login a one-time PIN, shown once", async () => {
    const server = fakeServer({
      "GET /kitchen/clock/pins": { body: { pins: [] } },
      "POST /kitchen/clock/pins/p2/one-time": { status: 201, body: { pin: "482913" } },
    });
    render(<PersonPinSection staffId="p2" hasLogin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Give a one-time PIN" }));
    expect(await screen.findByText(/One-time PIN: 482913\. Tell the person now/)).toBeTruthy();
    expect(server.sent("/kitchen/clock/pins/p2/one-time")).toHaveLength(1);
  });

  it("is left out for someone who may not read the list", async () => {
    fakeServer({ "GET /kitchen/clock/pins": { status: 403, body: { error: "no" } } });
    const { container } = render(<PersonPinSection staffId="p1" hasLogin />);
    await waitFor(() => expect(container.textContent).toBe(""));
  });
});
