import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AnnouncementList, Announcements } from "../src/screens/Announcements.tsx";
import { fakeServer } from "./server.ts";

/* Announcements: the planner writes with two taps, staff read words and nothing else. */
afterEach(cleanup);
const AT = Date.UTC(2027, 0, 2, 12);
const one = { id: "a1", text: "The terrace opens on Friday.", until: "2027-01-09", byName: "Ines", at: AT };

describe("announcements", () => {
  it("shows staff the words and who wrote them, with nothing to tap", async () => {
    fakeServer({ "GET /kitchen/my/announcements": { body: { announcements: [one] } } });
    render(<AnnouncementList />);
    const block = within(await screen.findByRole("region", { name: "From your manager" }));
    expect(block.getByText("The terrace opens on Friday.")).toBeTruthy();
    expect(block.getByText(/^Ines, /)).toBeTruthy();
    expect(block.queryAllByRole("button")).toEqual([]);
    expect(block.queryAllByRole("link")).toEqual([]);
    expect(block.queryAllByRole("textbox")).toEqual([]);
  });

  it("draws nothing while there is none", async () => {
    const server = fakeServer({ "GET /kitchen/my/announcements": { body: { announcements: [] } } });
    const { container } = render(<AnnouncementList />);
    await waitFor(() => expect(server.sent("/kitchen/my/announcements")).toHaveLength(1));
    expect(container.textContent).toBe("");
  });

  it("sends an announcement on the second tap only, says how many phones were told, and takes one away", async () => {
    const server = fakeServer({
      "GET /kitchen/announcements": { body: { announcements: [one], canWrite: true } },
      "POST /kitchen/announcements": { status: 201, body: { announcement: { ...one, id: "a2" }, told: 2 } },
      "DELETE /kitchen/announcements/a1": { body: { ok: true } },
    });
    render(<Announcements go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("What you want to tell everyone"), { target: { value: "Staff meal at 16:00." } });
    fireEvent.click(screen.getByRole("button", { name: "Tell everyone" }));
    const posts = () => server.sent("/kitchen/announcements").filter((c) => c.method === "POST");
    expect(posts()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Yes, tell everyone now" }));
    expect(await screen.findByText("Everyone can read it on My shifts. 2 phones were notified.")).toBeTruthy();
    expect(posts().map((c) => c.body)).toEqual([{ text: "Staff meal at 16:00.", until: "", audience: "everyone" }]);
    expect((screen.getByLabelText("What you want to tell everyone") as HTMLTextAreaElement).value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Take away" }));
    expect(server.sent("/kitchen/announcements/a1")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Yes, take it away" }));
    expect(await screen.findByText("It was taken away.")).toBeTruthy();
    expect(server.sent("/kitchen/announcements/a1").map((c) => c.method)).toEqual(["DELETE"]);
  });

  it("lets a planner who does not plan for everyone read, and offers no form", async () => {
    fakeServer({ "GET /kitchen/announcements": { body: { announcements: [one], canWrite: false } } });
    render(<Announcements go={() => {}} />);
    expect(await screen.findByText(/Only someone who plans for everyone/)).toBeTruthy();
    expect(screen.queryByLabelText("What you want to tell everyone")).toBeNull();
    expect(screen.queryByRole("button", { name: "Take away" })).toBeNull();
    expect(screen.getByText(/Shown until/)).toBeTruthy();
  });
});
