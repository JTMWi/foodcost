import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoyaltyScan } from "../src/screens/LoyaltyScan.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = (points: number) => ({
  firstName: "Ann",
  balance: { points, stamps: 0 },
  rewards: [
    { id: "r1", name: "Free coffee", cost: 10, unit: "points", affordable: points >= 10 },
    { id: "r2", name: "Free dessert", cost: 50, unit: "points", affordable: points >= 50 },
  ],
});

describe("loyalty scan", () => {
  it("credits what was paid in cents once per try and gives an affordable reward", async () => {
    let points = 4;
    const server = fakeServer({
      "GET /kitchen/loyalty/card": () => ({ body: card(points) }),
      "POST /kitchen/loyalty/credit": () => {
        points = 24;
        return { status: 200, body: { points: 20, stamps: 0, again: false, balance: { points, stamps: 0 } } };
      },
      "POST /kitchen/loyalty/redeem": () => {
        points -= 10;
        return { status: 200, body: {} };
      },
    });
    render(<LoyaltyScan />);
    fireEvent.change(screen.getByLabelText("Card code"), { target: { value: "FC1-AAAA-BBBB-CCCC" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    expect(await screen.findByText("Card of Ann")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Not enough yet" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("What the guest paid"), { target: { value: "20,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Credit this sale" }));
    await waitFor(() => expect(server.sent("/kitchen/loyalty/credit")).toHaveLength(1));
    const sent = server.sent("/kitchen/loyalty/credit")[0]!.body as { totalCents: number; code: string; saleId: string };
    expect(sent.totalCents).toBe(2050);
    expect(sent.code).toBe("FC1-AAAA-BBBB-CCCC");
    expect(sent.saleId.length).toBeGreaterThan(20);
    expect(await screen.findByText("24 points, 0 stamps")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Give Free coffee" }));
    await waitFor(() => expect(server.sent("/kitchen/loyalty/redeem")).toHaveLength(1));
    expect((server.sent("/kitchen/loyalty/redeem")[0]!.body as { rewardId: string }).rewardId).toBe("r1");
  });

  it("waits for the guest's yes on a big reward and gives it only then (L4)", async () => {
    let confirmed = false;
    const server = fakeServer({
      "GET /kitchen/loyalty/card": () => ({ body: card(60) }),
      "POST /kitchen/loyalty/redeem": (req) =>
        (req.body as { askId?: string } | undefined)?.askId
          ? { status: 200, body: { reward: {}, balance: { points: 10, stamps: 0 } } }
          : { status: 200, body: { waiting: { ask: { id: "a1", state: "waiting" }, reward: { id: "r2" } } } },
      "GET /kitchen/loyalty/asks/a1": () => ({ body: { state: confirmed ? "confirmed" : "waiting", expired: false } }),
    });
    render(<LoyaltyScan />);
    fireEvent.change(screen.getByLabelText("Card code"), { target: { value: "FC1-AAAA-BBBB-CCCC" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    expect(await screen.findByText("Card of Ann")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Give Free dessert" }));
    expect(await screen.findByText("Free dessert needs the guest's yes")).toBeTruthy();
    expect(screen.getByText(/Nothing is taken yet/)).toBeTruthy();
    expect(server.sent("/kitchen/loyalty/redeem")).toHaveLength(1);
    confirmed = true;
    expect(await screen.findByText("The guest said yes. You can give it now.", undefined, { timeout: 6000 })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Give Free dessert" })[0]!);
    await waitFor(() => expect(server.sent("/kitchen/loyalty/redeem")).toHaveLength(2));
    expect((server.sent("/kitchen/loyalty/redeem")[1]!.body as { askId: string }).askId).toBe("a1");
  }, 15_000);

  it("signs a guest up only after the box is ticked", async () => {
    const server = fakeServer({
      "POST /kitchen/loyalty/guests": { status: 201, body: { code: "FC1-XXXX-YYYY-ZZZZ", key: "k" } },
      "GET /kitchen/loyalty/card": { body: card(0) },
    });
    render(<LoyaltyScan />);
    fireEvent.click(screen.getByRole("button", { name: "Sign a guest up instead" }));
    const make = screen.getByRole("button", { name: "Make the card" }) as HTMLButtonElement;
    expect(make.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Ann" } });
    fireEvent.click(screen.getByLabelText("The guest agreed"));
    fireEvent.click(make);
    await waitFor(() => expect(server.sent("/kitchen/loyalty/guests")).toHaveLength(1));
    expect(server.sent("/kitchen/loyalty/guests")[0]!.body).toMatchObject({ firstName: "Ann", points: true, promotions: false });
    expect(await screen.findByText("Card of Ann")).toBeTruthy();
  });

  it("offers the birthday points only when the card says so, and gives them once", async () => {
    let offer: { points: number } | null = { points: 25 };
    const server = fakeServer({
      "GET /kitchen/loyalty/card": () => ({ body: { ...card(0), birthday: offer } }),
      "POST /kitchen/loyalty/birthday": () => {
        offer = null;
        return { status: 200, body: { balance: { points: 25, stamps: 0 } } };
      },
    });
    render(<LoyaltyScan />);
    fireEvent.change(screen.getByLabelText("Card code"), { target: { value: "FC1-AAAA-BBBB-CCCC" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    expect(await screen.findByText("It is around this guest's birthday")).toBeTruthy();
    expect(screen.getByText("25 points, once a year")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Give birthday points" }));
    await waitFor(() => expect(server.sent("/kitchen/loyalty/birthday")).toHaveLength(1));
    expect(server.sent("/kitchen/loyalty/birthday")[0]!.body).toEqual({ code: "FC1-AAAA-BBBB-CCCC" });
    await waitFor(() => expect(screen.queryByText("It is around this guest's birthday")).toBeNull());
  });
});
