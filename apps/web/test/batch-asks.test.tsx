import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AsksWaiting, BatchAsks } from "../src/screens/BatchAsks.tsx";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

const sites = [
  { id: "s1", name: "Main" },
  { id: "s2", name: "Branch" },
];
const ask = {
  id: "a1",
  recipeId: "r1",
  recipeName: "Dough",
  siteId: "s2",
  siteName: "Branch",
  fromSiteId: "s1",
  fromSiteName: "Main",
  day: "2026-12-18",
  servings: 12,
  note: "for the weekend",
  status: "asked",
  planDay: null as string | null,
  answerNote: null,
};

describe("asking another site for a batch", () => {
  it("sends who needs it, who is asked, how much and for which day", async () => {
    let asks: (typeof ask)[] = [];
    const server = fakeServer({
      "GET /kitchen/stock/production-asks": () => ({ body: asks }),
      "POST /kitchen/stock/production-asks": () => {
        asks = [ask];
        return { status: 201, body: { id: "a1", batchId: "b1" } };
      },
    });
    render(<BatchAsks recipeId="r1" servings={4} sites={sites} canAsk canAnswer={false} onChanged={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask another site to make this" }));
    // The needing site starts at the first one, so the site asked starts at the other.
    fireEvent.change(screen.getByLabelText("For which site"), { target: { value: "s2" } });
    fireEvent.change(screen.getByLabelText("Ask which site"), { target: { value: "s1" } });
    fireEvent.change(screen.getByLabelText("Servings needed"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("Choose the day.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Needed on"), { target: { value: "2026-12-18" } });
    fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value: "for the weekend" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText(/^Branch asks Main for 12 servings of Dough for .*\. Not answered yet\.$/)).toBeTruthy();
    expect(server.sent("/kitchen/stock/production-asks").find((c) => c.method === "POST")!.body).toEqual({
      recipeId: "r1",
      siteId: "s2",
      fromSiteId: "s1",
      day: "2026-12-18",
      servings: 12,
      note: "for the weekend",
    });
    // Whoever only asks gets no yes or no button, only a way to take the ask back.
    expect(screen.queryByRole("button", { name: /^Say yes/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Take back what was asked of Main/ })).toBeTruthy();
  });

  it("lets a planner say yes, which tells the plan list to load again", async () => {
    let asks = [ask];
    let reloaded = 0;
    const server = fakeServer({
      "GET /kitchen/stock/production-asks": () => ({ body: asks }),
      "POST /kitchen/stock/production-asks/a1/accept": () => {
        asks = [{ ...ask, status: "accepted", planDay: "2026-12-18" }];
        return { body: { plan: { id: "p1" }, batchId: "b2" } };
      },
    });
    render(<BatchAsks recipeId="r1" servings={4} sites={sites} canAsk={false} canAnswer onChanged={() => reloaded++} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Say yes to Branch/ }));
    expect(await screen.findByText(/^Main said yes: 12 servings of Dough for Branch, planned for /)).toBeTruthy();
    expect(server.sent("/kitchen/stock/production-asks/a1/accept").length).toBe(1);
    expect(reloaded).toBe(1);
    expect(screen.queryByRole("button", { name: /^Say no/ })).toBeNull();
  });

  it("shows nothing for a business with one site", async () => {
    fakeServer({ "GET /kitchen/stock/production-asks": () => ({ body: [] }) });
    const { container } = render(<BatchAsks recipeId="r1" servings={4} sites={[sites[0]!]} canAsk canAnswer onChanged={() => undefined} />);
    expect(container.textContent).toBe("");
  });
});

describe("asks waiting, on the recipe list", () => {
  it("lists what is not answered and opens the recipe", async () => {
    fakeServer({ "GET /kitchen/stock/production-asks": () => ({ body: [ask] }) });
    const went: string[] = [];
    render(<AsksWaiting go={(p) => went.push(p)} />);
    expect(await screen.findByText("Sites asking for a batch")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Dough" }));
    expect(went).toEqual(["recipes/r1"]);
  });
});
