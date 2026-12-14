import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BusinessOptions, deviceTimeZone, timeZones } from "../src/screens/BusinessOptions.tsx";
import { fakeServer } from "./server.ts";

/* The business's own options on the You screen: time zone and how long saves are kept. */
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choices = (label: string) =>
  within(screen.getByLabelText(label))
    .getAllByRole("option")
    .map((o) => o.textContent);
const saveButton = () => screen.getByRole("button", { name: "Save options" }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("business options", () => {
  it("shows what the business has now, and saves only when something changed", async () => {
    const server = fakeServer({
      "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels" } },
      "PUT /kitchen/options": (call) => ({ body: call.body }),
    });
    render(<BusinessOptions />);
    expect(((await screen.findByLabelText("Time zone")) as HTMLSelectElement).value).toBe("Europe/Brussels");
    expect((screen.getByLabelText("Keep changes for") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("1 year");
    expect(choices("Keep changes for")).toEqual(["3 months", "6 months", "1 year", "2 years", "5 years", "Always"]);
    expect(saveButton().disabled).toBe(true);

    choose("Time zone", "America/Toronto");
    // A longer time removes nothing: no warning.
    choose("Keep changes for", "24");
    expect(screen.queryByText(/can't be brought back/)).toBeNull();
    fireEvent.click(saveButton());
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(server.sent("/kitchen/options").at(-1)!.body).toEqual({ timeZone: "America/Toronto", historyKeepMonths: 24 });
    expect(saveButton().disabled).toBe(true);
  });

  it("keeps the allergen display off until it is chosen, and sends only that choice", async () => {
    const server = fakeServer({
      "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels" } },
      "PUT /kitchen/options": (call) => ({ body: { historyKeepMonths: 12, timeZone: "Europe/Brussels", ...(call.body as object) } }),
    });
    render(<BusinessOptions />);
    const select = (await screen.findByLabelText("Allergen display")) as HTMLSelectElement;
    expect(select.selectedOptions[0]!.textContent).toBe("Off: the allergen list stays as it was");
    expect(saveButton().disabled).toBe(true);
    choose("Allergen display", "on");
    fireEvent.click(saveButton());
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(server.sent("/kitchen/options").at(-1)!.body).toEqual({
      timeZone: "Europe/Brussels",
      historyKeepMonths: 12,
      allergenDisplay: true,
    });
    expect((screen.getByLabelText("Allergen display") as HTMLSelectElement).value).toBe("on");
  });

  it("shows the look-ahead for planned production (7 days unless chosen) and sends only that choice", async () => {
    const server = fakeServer({
      "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels", lookAheadDays: 9 } },
      "PUT /kitchen/options": (call) => ({
        body: { historyKeepMonths: 12, timeZone: "Europe/Brussels", lookAheadDays: 14, ...(call.body as object) },
      }),
    });
    render(<BusinessOptions />);
    await screen.findByLabelText("Plan purchases ahead");
    // A number set another way (9) is in the list, in order.
    expect(choices("Plan purchases ahead")).toEqual(["3 days", "7 days", "9 days", "14 days", "21 days", "30 days"]);
    expect((screen.getByLabelText("Plan purchases ahead") as HTMLSelectElement).value).toBe("9");
    expect(saveButton().disabled).toBe(true);
    choose("Plan purchases ahead", "14");
    fireEvent.click(saveButton());
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(server.sent("/kitchen/options").at(-1)!.body).toEqual({ timeZone: "Europe/Brussels", historyKeepMonths: 12, lookAheadDays: 14 });
  });

  it("warns before older changes are removed for good", async () => {
    fakeServer({ "GET /kitchen/options": { body: { historyKeepMonths: 0, timeZone: "Europe/Brussels" } } });
    render(<BusinessOptions />);
    await screen.findByLabelText("Time zone");
    expect((screen.getByLabelText("Keep changes for") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("Always");
    choose("Keep changes for", "6");
    expect(screen.getByText("Changes older than 6 months are removed within the hour and can't be brought back.")).toBeTruthy();
    choose("Keep changes for", "0");
    expect(screen.queryByText(/can't be brought back/)).toBeNull();
  });

  it("offers a number of months set on the server that is not in the list", async () => {
    fakeServer({ "GET /kitchen/options": { body: { historyKeepMonths: 18, timeZone: "Europe/Brussels" } } });
    render(<BusinessOptions />);
    await screen.findByLabelText("Time zone");
    expect(choices("Keep changes for")[0]).toBe("18 months");
  });

  it("says what the server says when it refuses, and keeps what was chosen", async () => {
    fakeServer({
      "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels" } },
      "PUT /kitchen/options": { status: 403, body: { error: "Your role can't change this." } },
    });
    render(<BusinessOptions />);
    await screen.findByLabelText("Time zone");
    choose("Keep changes for", "3");
    fireEvent.click(saveButton());
    expect((await screen.findByRole("alert")).textContent).toContain("Your role can't change this.");
    expect((screen.getByLabelText("Keep changes for") as HTMLSelectElement).value).toBe("3");
    expect(saveButton().disabled).toBe(false);
  });

  it("sends the VAT number only when it was changed, and puts what is wrong with it under its field", async () => {
    let refuse = true;
    const server = fakeServer({
      "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels", vatNumber: "" } },
      "PUT /kitchen/options": () =>
        refuse
          ? { status: 400, body: { error: "That is not a Belgian VAT number.", field: "vatNumber" } }
          : { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels", vatNumber: "BE 0123.456.749" } },
    });
    render(<BusinessOptions />);
    const field = (await screen.findByLabelText("VAT number")) as HTMLInputElement;
    expect(field.value).toBe("");
    expect(screen.getByText(/A place's own establishment unit number is set on the site/)).toBeTruthy();
    fireEvent.change(field, { target: { value: " BE 0123.456.789 " } });
    fireEvent.click(saveButton());
    expect(await screen.findByText("That is not a Belgian VAT number.")).toBeTruthy();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(server.sent("/kitchen/options").at(-1)!.body).toEqual({
      timeZone: "Europe/Brussels",
      historyKeepMonths: 12,
      vatNumber: "BE 0123.456.789",
    });
    refuse = false;
    fireEvent.change(field, { target: { value: "0123456749" } });
    fireEvent.click(saveButton());
    expect(await screen.findByText("Saved.")).toBeTruthy();
    // Shown as the server keeps it, and nothing left to save.
    expect(field.value).toBe("BE 0123.456.749");
    expect(saveButton().disabled).toBe(true);
  });

  it("shows nothing when the options can't be read", async () => {
    fakeServer({ "GET /kitchen/options": "no signal" });
    const { container } = render(<BusinessOptions />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe("");
  });
});

describe("time zones", () => {
  it("lists the business's zone even when this browser doesn't know it", () => {
    expect(timeZones("Europe/Brussels")).toContain("Europe/Brussels");
    expect(timeZones("Mars/Olympus")[0]).toBe("Mars/Olympus");
  });
  it("reads this device's zone", () => {
    expect(deviceTimeZone()).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
});
