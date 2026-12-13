import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, dayName, today } from "../src/days.ts";
import { CalendarSection, SwapAnswers, SwapSection, type SwapView } from "../src/screens/Swaps.tsx";
import type { ToldShift } from "../src/mine.ts";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const day = addDays(today(), 3);
const shiftOf = (id: string, staffId: string, startMin = 600, endMin = 840, d = day): ToldShift => ({
  id,
  siteId: "s1",
  positionId: null,
  staffId,
  day: d,
  startMin,
  endMin,
  breakMin: 0,
  note: null,
  hideEnd: false,
  available: true,
});
const mine = shiftOf("m1", "me");
const theirs = shiftOf("t1", "bob", 720, 900);
const swapShift = (id: string, startMin: number, endMin: number) => ({
  id,
  day,
  startMin,
  endMin,
  hideEnd: false,
  siteId: "s1",
  staffId: null,
});
const view = (patch: Partial<SwapView> = {}): SwapView => ({
  id: "w1",
  status: "open",
  fromName: "Bob",
  toName: null,
  takerName: null,
  shift: swapShift("t1", 720, 900),
  swapShift: null,
  note: null,
  answer: null,
  ...patch,
});

describe("swapping on My shifts", () => {
  it("shows nothing for a login that is nobody in the staff list", async () => {
    fakeServer({ "GET /kitchen/my/swaps": { body: { me: null } } });
    const r = render(<SwapSection shifts={[mine]} colleagues={[]} names={{}} />);
    await waitFor(() => expect(r.container.textContent).toBe(""));
  });

  it("offers a shift to anyone, with a note", async () => {
    const server = fakeServer({
      "GET /kitchen/my/swaps": { body: { me: { id: "me" }, mine: [], forMe: [] } },
      "POST /kitchen/my/swaps": { status: 201, body: { id: "w9" } },
    });
    render(<SwapSection shifts={[mine]} colleagues={[]} names={{}} />);
    fireEvent.change(await screen.findByLabelText("A note for your colleagues (optional)"), { target: { value: "Dentist" } });
    fireEvent.click(screen.getByRole("button", { name: "Offer this shift" }));
    expect(await screen.findByText("Offered. People who can do it can see it now.")).toBeTruthy();
    expect(server.sent("/kitchen/my/swaps").find((c) => c.method === "POST")!.body).toEqual({ shiftId: "m1", note: "Dentist" });
  });

  it("offers a shift to a named colleague, or swaps it for one of theirs", async () => {
    const server = fakeServer({
      "GET /kitchen/my/swaps": { body: { me: { id: "me" }, mine: [], forMe: [] } },
      "POST /kitchen/my/swaps": { status: 201, body: { id: "w9" } },
    });
    render(<SwapSection shifts={[mine]} colleagues={[theirs]} names={{ bob: "Bob" }} />);
    const to = await screen.findByLabelText("To whom");
    fireEvent.change(to, { target: { value: "bob" } });
    fireEvent.click(screen.getByRole("button", { name: "Offer this shift" }));
    await waitFor(() => expect(server.sent("/kitchen/my/swaps").filter((c) => c.method === "POST")).toHaveLength(1));
    expect(server.sent("/kitchen/my/swaps").find((c) => c.method === "POST")!.body).toEqual({ shiftId: "m1", toStaffId: "bob", note: "" });
    fireEvent.change(await screen.findByLabelText("To whom"), { target: { value: "swap" } });
    fireEvent.click(screen.getByRole("button", { name: "Offer this shift" }));
    await waitFor(() => expect(server.sent("/kitchen/my/swaps").filter((c) => c.method === "POST")).toHaveLength(2));
    expect(server.sent("/kitchen/my/swaps").filter((c) => c.method === "POST")[1]!.body).toEqual({
      shiftId: "m1",
      swapShiftId: "t1",
      note: "",
    });
  });

  it("shows what is offered to me, and sends yes and no", async () => {
    const server = fakeServer({
      "GET /kitchen/my/swaps": { body: { me: { id: "me" }, mine: [], forMe: [view(), view({ id: "w2", toName: "Me", note: "Please" })] } },
      "POST /kitchen/my/swaps/w1/take": { body: { ok: true } },
      "POST /kitchen/my/swaps/w2/decline": { body: { ok: true } },
    });
    render(<SwapSection shifts={[]} colleagues={[]} names={{}} />);
    expect(await screen.findAllByText(`Bob offers ${dayName(day)}, 12:00–15:00`)).toHaveLength(2);
    // A give-away to anyone can be taken but not declined; one for me by name can be both.
    expect(screen.getAllByRole("button", { name: "Say no" })).toHaveLength(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Say yes" })[0]!);
    expect(await screen.findByText("You said yes. Your manager still has to agree.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Say no" }));
    expect(await screen.findByText("You said no.")).toBeTruthy();
    expect(server.sent("/kitchen/my/swaps/w2/decline")).toHaveLength(1);
  });

  it("shows my offers with where they stand, and takes one back", async () => {
    const server = fakeServer({
      "GET /kitchen/my/swaps": {
        body: {
          me: { id: "me" },
          mine: [
            view({ id: "a", status: "taken", takerName: "Cy", shift: swapShift("m1", 600, 840) }),
            view({ id: "b", status: "refused", answer: "Short on cooks", shift: swapShift("m2", 600, 840) }),
          ],
          forMe: [],
        },
      },
      "DELETE /kitchen/my/swaps/a": { body: { ok: true } },
    });
    render(<SwapSection shifts={[]} colleagues={[]} names={{}} />);
    expect(await screen.findByText("Cy said yes. Waiting for your manager")).toBeTruthy();
    expect(screen.getByText("Not agreed")).toBeTruthy();
    expect(screen.getByText("Your manager wrote: Short on cooks")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Take the offer back" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Take the offer back" }));
    expect(await screen.findByText("The offer is taken back.")).toBeTruthy();
    expect(server.calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("shows the server's reason when an offer is refused", async () => {
    fakeServer({
      "GET /kitchen/my/swaps": { body: { me: { id: "me" }, mine: [], forMe: [] } },
      "POST /kitchen/my/swaps": {
        status: 400,
        body: { error: "That shift has started. It can't be given away any more.", field: "shiftId" },
      },
    });
    render(<SwapSection shifts={[mine]} colleagues={[]} names={{}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Offer this shift" }));
    expect(await screen.findByText("That shift has started. It can't be given away any more.")).toBeTruthy();
  });
});

describe("a planner's swaps", () => {
  it("lists swaps a colleague said yes to, and agrees or refuses with a word", async () => {
    const server = fakeServer({
      "GET /kitchen/swaps": {
        body: {
          taken: [
            view({ id: "x", status: "taken", fromName: "Ann", takerName: "Bob", shift: swapShift("m1", 600, 840) }),
            view({
              id: "y",
              status: "taken",
              fromName: "Ann",
              takerName: "Bob",
              shift: swapShift("m1", 600, 840),
              swapShift: swapShift("t1", 720, 900),
            }),
          ],
          open: [view()],
        },
      },
      "POST /kitchen/swaps/x/answer": { body: { approved: true } },
      "POST /kitchen/swaps/y/answer": { status: 409, body: { error: "Not approved: 1 shift is blocked by a check." } },
    });
    render(<SwapAnswers />);
    expect(await screen.findByText(`Ann gives ${dayName(day)}, 10:00–14:00 to Bob`)).toBeTruthy();
    expect(screen.getByText(`Ann and Bob swap: ${dayName(day)}, 10:00–14:00 for ${dayName(day)}, 12:00–15:00`)).toBeTruthy();
    expect(screen.getByText("1 offer is waiting for a colleague's yes.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Agree" })[1]!);
    expect(await screen.findByText("Not approved: 1 shift is blocked by a check.")).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText("Your answer (optional)")[0]!, { target: { value: "Fine" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Agree" })[0]!);
    expect(await screen.findByText("Done. Both are told with the next publish message.")).toBeTruthy();
    expect(server.sent("/kitchen/swaps/x/answer")[0]!.body).toEqual({ approve: true, answer: "Fine" });
  });
  it("says when nothing waits", async () => {
    fakeServer({ "GET /kitchen/swaps": { body: { taken: [], open: [] } } });
    render(<SwapAnswers />);
    expect(await screen.findByText("No colleague has said yes to a swap.")).toBeTruthy();
  });
});

describe("the calendar address", () => {
  it("makes an address, shows it once, and can replace or stop it", async () => {
    let exists = false;
    const server = fakeServer({
      "GET /kitchen/my/calendar": () => ({ body: { me: { id: "me" }, exists } }),
      "POST /kitchen/my/calendar": () => {
        exists = true;
        return { status: 201, body: { url: "https://bar.example.com/api/calendar/abc.def.ics" } };
      },
      "DELETE /kitchen/my/calendar": () => {
        exists = false;
        return { body: { ok: true } };
      },
    });
    render(<CalendarSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Make my calendar address" }));
    expect(await screen.findByText("Your address (shown only now): https://bar.example.com/api/calendar/abc.def.ics")).toBeTruthy();
    expect(await screen.findByText(/You have a calendar address/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop sharing" }));
    expect(await screen.findByText("Stopped. The address no longer works.")).toBeTruthy();
    expect(screen.queryByText(/shown only now/)).toBeNull();
    expect(server.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });
  it("shows nothing for a login that is nobody in the staff list", async () => {
    fakeServer({ "GET /kitchen/my/calendar": { body: { me: null } } });
    const r = render(<CalendarSection />);
    await waitFor(() => expect(r.container.textContent).toBe(""));
  });
});
