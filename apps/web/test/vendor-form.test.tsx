import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { VendorForm } from "../src/screens/Vendors.tsx";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

describe("the vendor form", () => {
  it("saves the days a supplier needs to deliver, or nothing when it is left empty", async () => {
    const server = fakeServer({ "POST /kitchen/vendors": { body: { id: "v" } } });
    const went: string[] = [];
    render(<VendorForm id={null} go={(p) => went.push(p)} />);
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Dairy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(went).toEqual(["prices/vendors"]));
    expect(server.sent("/kitchen/vendors")[0]!.body).toEqual({ name: "Dairy", contact: null, notes: null, leadTimeDays: null });
  });

  it("sends the number typed, and refuses one that is not a whole number of days from 0 to 60", async () => {
    const server = fakeServer({ "POST /kitchen/vendors": { body: { id: "v" } } });
    const went: string[] = [];
    render(<VendorForm id={null} go={(p) => went.push(p)} />);
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Dairy" } });
    const days = screen.getByLabelText(/^Days to deliver/);
    fireEvent.change(days, { target: { value: "61" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/whole number of days from 0 to 60/)).toBeTruthy();
    expect(server.sent("/kitchen/vendors")).toEqual([]);
    fireEvent.change(days, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(went).toEqual(["prices/vendors"]));
    expect(server.sent("/kitchen/vendors")[0]!.body).toEqual({ name: "Dairy", contact: null, notes: null, leadTimeDays: 3 });
  });
});
