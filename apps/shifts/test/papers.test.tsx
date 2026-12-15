import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Papers } from "../src/screens/Papers.tsx";
import { fakeServer } from "./server.ts";

/* A person's papers: documents with dates and files, student hours, the national number, and what each form sends. */
const person = { "GET /kitchen/people/p1": { body: { id: "p1", name: "Ann" } } };
const empty = { documents: [], studentYears: [], hasNationalNumber: false, hasBankAccount: false, hasAddress: false, canSeal: true };
const doc = { id: "d1", kind: "student_contract", from: "2027-01-01", to: "2027-06-30", note: "signed 2 Jan", file: null };
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a person's papers", () => {
  it("adds a document with its dates, and a flexi-job OK by its quarter", async () => {
    let now = { ...empty, documents: [] as unknown[] };
    const server = fakeServer({
      ...person,
      "GET /kitchen/people/p1/documents": () => ({ body: now }),
      "POST /kitchen/people/p1/documents": (call) => {
        if ((call.body as { kind: string }).kind === "student_contract" && !(call.body as { to: string | null }).to)
          return { status: 400, body: { error: "Give the last day of the student contract.", field: "to" } };
        now = { ...now, documents: [doc] };
        return { status: 201, body: {} };
      },
    });
    render(<Papers personId="p1" go={vi.fn()} />);
    expect(await screen.findByText("No documents yet.")).toBeTruthy();
    fireEvent.change(field("Kind of document"), { target: { value: "student_contract" } });
    fireEvent.change(field("First day it covers"), { target: { value: "2027-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Add this document" }));
    // What the server says about a field shows with that field.
    expect(await screen.findByText("Give the last day of the student contract.")).toBeTruthy();
    fireEvent.change(field("Last day it covers"), { target: { value: "2027-06-30" } });
    fireEvent.change(field("Note (optional)"), { target: { value: "signed 2 Jan" } });
    fireEvent.click(screen.getByRole("button", { name: "Add this document" }));
    expect(await screen.findByText("Student contract, Jan 1, 2027 to Jun 30, 2027")).toBeTruthy();
    expect(server.sent("/kitchen/people/p1/documents").filter((c) => c.method === "POST")[1]!.body).toEqual({
      kind: "student_contract",
      from: "2027-01-01",
      to: "2027-06-30",
      note: "signed 2 Jan",
    });
    expect(screen.getByText("Added.")).toBeTruthy();
    // The form is empty again for the next one.
    expect(field("First day it covers").value).toBe("");

    fireEvent.change(field("Kind of document"), { target: { value: "flexi_ok" } });
    expect(screen.queryByLabelText("First day it covers")).toBeNull();
    fireEvent.change(field("Quarter"), { target: { value: "2027-Q2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add this document" }));
    await waitFor(() => expect(server.calls.filter((c) => c.method === "POST")).toHaveLength(3));
    expect(server.calls.filter((c) => c.method === "POST")[2]!.body).toEqual({ kind: "flexi_ok", quarter: "2027-Q2", note: "" });
  });

  it("uploads the paper as it is, offers it for download, and removes with a second tap", async () => {
    let now = { ...empty, documents: [doc] as unknown[] };
    const server = fakeServer({
      ...person,
      "GET /kitchen/people/p1/documents": () => ({ body: now }),
      "PUT /kitchen/people/p1/documents/d1/file": () => {
        now = { ...now, documents: [{ ...doc, file: { id: "f1", name: "contract.pdf", size: 9 } }] };
        return { status: 201, body: {} };
      },
      "DELETE /kitchen/people/p1/documents/d1/file": () => {
        now = { ...now, documents: [doc] };
        return { body: {} };
      },
      "DELETE /kitchen/people/p1/documents/d1": () => {
        now = { ...now, documents: [] };
        return { body: { ok: true } };
      },
    });
    render(<Papers personId="p1" go={vi.fn()} />);
    const label = "Student contract, Jan 1, 2027 to Jun 30, 2027";
    const input = await screen.findByLabelText(new RegExp(`^Upload the paper: ${label}`));
    expect(screen.getByText("signed 2 Jan")).toBeTruthy();
    const file = new File(["%PDF-1.7 x"], "Ann contract.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    const link = await screen.findByRole("link", { name: "Download contract.pdf" });
    expect(link.getAttribute("href")).toBe("/api/kitchen/people/p1/documents/d1/file");
    const put = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PUT")!;
    expect(put[0]).toBe("/api/kitchen/people/p1/documents/d1/file");
    expect(put[1]!.body).toBe(file);
    expect((put[1]!.headers as Record<string, string>)["x-file-name"]).toBe("Ann%20contract.pdf");
    expect(screen.getByText("Uploaded.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: `Take the file away: ${label}` }));
    await screen.findByLabelText(new RegExp(`^Upload the paper: ${label}`));
    fireEvent.click(screen.getByRole("button", { name: `Remove: ${label}` }));
    expect(server.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove it" }));
    expect(await screen.findByText("No documents yet.")).toBeTruthy();
  });

  it("shows what a refused upload says", async () => {
    fakeServer({
      ...person,
      "GET /kitchen/people/p1/documents": { body: { ...empty, documents: [doc] } },
      "PUT /kitchen/people/p1/documents/d1/file": {
        status: 400,
        body: { error: "Upload a PDF, a Word or OpenDocument file, or a scan as JPG or PNG.", field: "file" },
      },
    });
    render(<Papers personId="p1" go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText(/^Upload the paper/), { target: { files: [new File(["MZ"], "x.exe")] } });
    expect(await screen.findByText("Upload a PDF, a Word or OpenDocument file, or a scan as JPG or PNG.")).toBeTruthy();
  });

  it("keeps a student's hours elsewhere per year, sent as numbers", async () => {
    const server = fakeServer({
      ...person,
      "GET /kitchen/people/p1/documents": { body: { ...empty, studentYears: [{ year: 2026, hoursElsewhere: 475, ordinary: false }] } },
      "PUT /kitchen/people/p1/student-year": { body: {} },
    });
    render(<Papers personId="p1" go={vi.fn()} />);
    expect(await screen.findByText("2026: 475 hours elsewhere")).toBeTruthy();
    // The year's own numbers come back when that year is typed.
    fireEvent.change(field("Year"), { target: { value: "2026" } });
    await waitFor(() => expect(field("Hours used with other employers").value).toBe("475"));
    fireEvent.change(field("Year"), { target: { value: "2027" } });
    expect(field("Hours used with other employers").value).toBe("");
    fireEvent.change(field("Hours used with other employers"), { target: { value: "120" } });
    fireEvent.click(screen.getByLabelText(/^Plan past the limit/));
    fireEvent.click(screen.getByRole("button", { name: "Save the student hours" }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(server.sent("/kitchen/people/p1/student-year")[0]!.body).toEqual({ year: 2027, hoursElsewhere: 120, ordinary: true });
  });

  it("saves the national number, and shows it only when asked", async () => {
    let now = { ...empty };
    const server = fakeServer({
      ...person,
      "GET /kitchen/people/p1/documents": () => ({ body: now }),
      "PUT /kitchen/people/p1/national-number": (call) => {
        if ((call.body as { nationalNumber: string }).nationalNumber === "123")
          return {
            status: 400,
            body: { error: "A national number has 11 digits, as on the identity card: 85.07.30-033.28.", field: "nationalNumber" },
          };
        now = { ...now, hasNationalNumber: true };
        return { body: { ok: true } };
      },
      "GET /kitchen/people/p1/national-number": { body: { nationalNumber: "85073003328" } },
    });
    render(<Papers personId="p1" go={vi.fn()} />);
    expect(await screen.findByText("No national number on file yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show the number" })).toBeNull();
    fireEvent.change(field("National number"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the national number" }));
    expect(await screen.findByText(/A national number has 11 digits/)).toBeTruthy();
    fireEvent.change(field("National number"), { target: { value: "85.07.30-033.28" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the national number" }));
    expect(await screen.findByText("A national number is on file.")).toBeTruthy();
    expect(server.sent("/kitchen/people/p1/national-number").at(-1)!.body).toEqual({ nationalNumber: "85.07.30-033.28" });
    expect(field("National number").value).toBe("");
    expect(field("National number").getAttribute("inputmode")).toBe("numeric");
    // Not fetched until someone asks to see it.
    expect(server.calls.some((c) => c.method === "GET" && c.path.endsWith("/national-number"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Show the number" }));
    expect(await screen.findByText("It is 85073003328.")).toBeTruthy();
  });

  it("offers no upload and no national number on a server without a seal key, and says why", async () => {
    fakeServer({ ...person, "GET /kitchen/people/p1/documents": { body: { ...empty, documents: [doc], canSeal: false } } });
    const go = vi.fn();
    render(<Papers personId="p1" go={go} />);
    expect(await screen.findByText(/This server has no seal key/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Upload the paper/)).toBeNull();
    expect(screen.queryByLabelText("National number")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Ann" }));
    expect(go).toHaveBeenCalledWith("people/p1");
  });

  it("keeps a bank account and an address, and shows them only on a tap", async () => {
    let now = { ...empty };
    const server = fakeServer({
      ...person,
      "GET /kitchen/people/p1/documents": () => ({ body: now }),
      "PUT /kitchen/people/p1/bank-account": (call) => {
        if ((call.body as { iban: string }).iban === "BE00") return { status: 400, body: { error: "That is not an IBAN.", field: "iban" } };
        now = { ...now, hasBankAccount: true };
        return { body: { ok: true } };
      },
      "PUT /kitchen/people/p1/address": () => {
        now = { ...now, hasAddress: true };
        return { body: { ok: true } };
      },
      "GET /kitchen/people/p1/private-details": {
        body: { iban: "BE68539007547034", address: { street: "Rue 1", postalCode: "1000", city: "Brussels", country: "Belgium" } },
      },
    });
    render(<Papers personId="p1" go={vi.fn()} />);
    expect(await screen.findByText("No bank account on file yet.")).toBeTruthy();
    fireEvent.change(field("IBAN"), { target: { value: "BE00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the bank account" }));
    expect(await screen.findByText("That is not an IBAN.")).toBeTruthy();
    fireEvent.change(field("IBAN"), { target: { value: "BE68 5390 0754 7034" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the bank account" }));
    expect(await screen.findByText("A bank account is on file.")).toBeTruthy();
    expect(server.sent("/kitchen/people/p1/bank-account").at(-1)!.body).toEqual({ iban: "BE68 5390 0754 7034" });
    expect(field("IBAN").value).toBe("");

    fireEvent.change(field("Street and number"), { target: { value: "Rue 1" } });
    fireEvent.change(field("Postal code"), { target: { value: "1000" } });
    fireEvent.change(field("City"), { target: { value: "Brussels" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the address" }));
    expect(await screen.findByText("An address is on file.")).toBeTruthy();
    expect(server.sent("/kitchen/people/p1/address").at(-1)!.body).toEqual({
      street: "Rue 1",
      postalCode: "1000",
      city: "Brussels",
      country: "",
    });
    // Nothing is shown until asked for.
    expect(document.body.textContent).not.toContain("BE68539007547034");
    fireEvent.click(screen.getByRole("button", { name: "Show the bank account and address" }));
    expect(await screen.findByText("The IBAN is BE68539007547034.")).toBeTruthy();
    expect(screen.getByText("The address is Rue 1, 1000 Brussels, Belgium.")).toBeTruthy();
  });
});
