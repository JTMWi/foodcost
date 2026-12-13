import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { OtherPacks } from "../src/screens/OtherPacks.tsx";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

describe("other pack sizes of an ingredient", () => {
  it("lists them with the first pack, adds one with its price and removes one", async () => {
    let list = [{ id: "p1", qty: 5, unit: "kg", priceCents: 500 }];
    const server = fakeServer({
      "GET /kitchen/packs": () => ({ body: list }),
      "POST /kitchen/packs": (call) => {
        list = [...list, { id: "p2", ...(call.body as { qty: number; unit: string; priceCents: number }) }];
        return { status: 201, body: list.at(-1) };
      },
      "DELETE /kitchen/packs/p1": () => {
        list = list.filter((p) => p.id !== "p1");
        return { body: {} };
      },
    });
    render(<OtherPacks ingredientId="flour" first={{ qty: 10, unit: "kg" }} currency="EUR" canEdit />);
    expect(await screen.findByText("5 kg")).toBeTruthy();
    expect(screen.getByText("First pack: 10 kg")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("How much is in the pack"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText(/^Price of this pack/), { target: { value: "1.20" } });
    fireEvent.click(screen.getByRole("button", { name: "Add this size" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(server.sent("/kitchen/packs").find((c) => c.method === "POST")!.body).toEqual({
      ingredientId: "flour",
      qty: 1,
      unit: "kg",
      priceCents: 120,
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove the pack of 5 kg" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
  });

  it("checks the size before sending, and shows no buttons to someone who may not edit", async () => {
    const server = fakeServer({ "GET /kitchen/packs": { body: [{ id: "p1", qty: 5, unit: "kg" }] } });
    const { unmount } = render(<OtherPacks ingredientId="flour" first={{ qty: 10, unit: "kg" }} currency="EUR" canEdit />);
    await screen.findByText("5 kg");
    fireEvent.click(screen.getByRole("button", { name: "Add this size" }));
    expect(await screen.findByText("Enter how much is in the pack, like 5.")).toBeTruthy();
    expect(server.sent("/kitchen/packs").some((c) => c.method === "POST")).toBe(false);
    unmount();
    render(<OtherPacks ingredientId="flour" first={{ qty: 10, unit: "kg" }} currency="EUR" canEdit={false} />);
    await screen.findByText("5 kg");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
