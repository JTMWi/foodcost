import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { VendorForm } from "../src/screens/Vendors.tsx";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

describe("the vendor form", () => {
  it("saves the days a supplier needs to deliver, or nothing when it is left empty", async () => {
    const server = fakeServer({ "POST /kitchen/vendors": { body: { id: "v" } } });
    const went: string[] = [];
    render(<VendorForm id={null} role="owner" go={(p) => went.push(p)} />);
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Dairy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(went).toEqual(["prices/vendors"]));
    expect(server.sent("/kitchen/vendors")[0]!.body).toEqual({
      name: "Dairy",
      contact: null,
      orderEmail: null,
      notes: null,
      leadTimeDays: null,
      minOrderCents: null,
      deliveryCostCents: null,
      freeDeliveryCents: null,
      deliveryDays: [],
      orderDaysBefore: null,
      orderByTime: null,
      paymentDays: null,
    });
  });

  it("sends the number typed, and refuses one that is not a whole number of days from 0 to 60", async () => {
    const server = fakeServer({ "POST /kitchen/vendors": { body: { id: "v" } } });
    const went: string[] = [];
    render(<VendorForm id={null} role="owner" go={(p) => went.push(p)} />);
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Dairy" } });
    const days = screen.getByLabelText(/^Days to deliver/);
    fireEvent.change(days, { target: { value: "61" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/whole number of days from 0 to 60/)).toBeTruthy();
    expect(server.sent("/kitchen/vendors")).toEqual([]);
    fireEvent.change(days, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(went).toEqual(["prices/vendors"]));
    expect(server.sent("/kitchen/vendors")[0]!.body).toEqual({
      name: "Dairy",
      contact: null,
      orderEmail: null,
      notes: null,
      leadTimeDays: 3,
      minOrderCents: null,
      deliveryCostCents: null,
      freeDeliveryCents: null,
      deliveryDays: [],
      orderDaysBefore: null,
      orderByTime: null,
      paymentDays: null,
    });
  });

  it("sends the delivery conditions in cents and as weekdays, and refuses an amount that is none", async () => {
    const server = fakeServer({ "POST /kitchen/vendors": { body: { id: "v" } } });
    const went: string[] = [];
    render(<VendorForm id={null} role="owner" go={(p) => went.push(p)} />);
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Metro" } });
    fireEvent.change(screen.getByLabelText(/^Minimum order/), { target: { value: "fifty" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Give an amount like 50 or 50\.00/)).toBeTruthy();
    expect(server.sent("/kitchen/vendors")).toEqual([]);
    fireEvent.change(screen.getByLabelText(/^Minimum order/), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText(/^Delivery cost/), { target: { value: "12.50" } });
    fireEvent.change(screen.getByLabelText(/^Free delivery from/), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Friday" }));
    fireEvent.click(screen.getByRole("button", { name: "Tuesday" }));
    fireEvent.change(screen.getByLabelText(/^Order how many days before delivery/), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText(/^Order before, time/), { target: { value: "25:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Type the time as hours and minutes/)).toBeTruthy();
    expect(server.sent("/kitchen/vendors")).toEqual([]);
    fireEvent.change(screen.getByLabelText(/^Order before, time/), { target: { value: "14:00" } });
    fireEvent.change(screen.getByLabelText(/^Days to pay/), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(went).toEqual(["prices/vendors"]));
    expect(server.sent("/kitchen/vendors")[0]!.body).toMatchObject({
      minOrderCents: 5000,
      deliveryCostCents: 1250,
      freeDeliveryCents: 15000,
      deliveryDays: ["fri", "tue"],
      orderDaysBefore: 1,
      orderByTime: "14:00",
      orderDeadline: null,
      paymentDays: 30,
    });
  });
});
