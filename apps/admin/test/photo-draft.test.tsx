import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PhotoDraft } from "../src/screens/PhotoDraft.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reading = {
  outline: [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6, y: 4 },
    { x: 0, y: 4 },
  ],
  openings: [{ kind: "door", wall: 0, along: 3, width: 0.9 }],
  confidence: "medium",
  notes: "The far corner is behind a rack.",
};
const draft = (scaled: boolean, lengths: number[]) => ({
  walls: [
    {
      points: [
        [100, 233],
        [900, 233],
        [900, 767],
        [100, 767],
        [100, 233],
      ],
      thickness: 12,
    },
  ],
  items: [{ kind: "door", x: 440, y: 223, w: 120, h: 20, rotation: 0 }],
  pieces: [] as { kind: string; x: number; y: number; w: number; h: number; rotation: number }[],
  tables: [] as { shape: string; seats: number; x: number; y: number; w: number; h: number }[],
  lengths,
  metresAcross: scaled ? 5.6 : 7.5,
  scaled,
});
const photo = (name: string) => new File([name], `${name}.jpg`, { type: "image/jpeg" });
const choose = (names: string[]) => fireEvent.change(screen.getByLabelText("Photos of the room"), { target: { files: names.map(photo) } });
const shrink = vi.fn(async (f: File) => `b64-${f.name}`);

describe("drawing a room from photos", () => {
  it("sends the made-small photos, shows the draft, sets the scale from one wall and keeps it", async () => {
    const server = fakeServer({
      "POST /kitchen/floor/draft": { body: { reading, draft: draft(false, [6, 4, 6, 4]) } },
      "POST /kitchen/floor/draft/fit": { body: { draft: draft(true, [4.5, 3, 4.5, 3]) } },
      "POST /kitchen/floor/draft/keep": { status: 201, body: { walls: 1, doors: 1, windows: 0 } },
    });
    const kept = vi.fn();
    render(<PhotoDraft siteId="s1" room="kitchen" hasDrawing={false} onKept={kept} shrink={shrink} />);
    fireEvent.click(screen.getByRole("button", { name: "Draw from photos" }));
    choose(["a", "b", "c", "d"]);
    expect(screen.getByText("4 photos chosen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send the photos and draw" }));
    expect(await screen.findByRole("img", { name: "Draft of the room: 4 corners, 1 doors and 0 windows" })).toBeTruthy();
    expect(server.sent("/kitchen/floor/draft")[0]!.body).toEqual({
      siteId: "s1",
      room: "kitchen",
      photos: ["b64-a.jpg", "b64-b.jpg", "b64-c.jpg", "b64-d.jpg"],
    });
    expect(screen.getByText("The reader said: The far corner is behind a rack.")).toBeTruthy();
    expect(screen.getByText("Not sized yet: the lengths are the reader's guess.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("The wall you measured"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Its real length in metres"), { target: { value: "4.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this length" }));
    expect(await screen.findByText("Sized from your measure: the plan is about 5.6 m across.")).toBeTruthy();
    expect(server.sent("/kitchen/floor/draft/fit")[0]!.body).toEqual({ reading, anchor: { wall: 0, metres: 4.5 } });

    // Nothing is on the plan before this.
    expect(server.sent("/kitchen/floor/draft/keep")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Keep this draft" }));
    await waitFor(() => expect(kept).toHaveBeenCalledTimes(1));
    expect(server.sent("/kitchen/floor/draft/keep")[0]!.body).toEqual({
      siteId: "s1",
      room: "kitchen",
      reading,
      anchor: { wall: 0, metres: 4.5 },
    });
    expect(kept.mock.calls[0]![0]).toContain("1 walls, 1 doors and 0 windows");
  });

  it("shows the furniture and tables the reader saw, and keeps them only while the box is ticked", async () => {
    const withThings = {
      ...draft(false, [6, 4, 6, 4]),
      pieces: [{ kind: "fridge", x: 180, y: 313, w: 107, h: 107, rotation: 0 }],
      tables: [{ shape: "round", seats: 4, x: 553, y: 420, w: 160, h: 160 }],
    };
    const server = fakeServer({
      "POST /kitchen/floor/draft": { body: { reading, draft: withThings } },
      "POST /kitchen/floor/draft/keep": { status: 201, body: { walls: 1, doors: 1, windows: 0, pieces: 1, tables: 1 } },
    });
    const kept = vi.fn();
    render(<PhotoDraft siteId="s1" room="dining" hasDrawing={false} onKept={kept} shrink={shrink} />);
    fireEvent.click(screen.getByRole("button", { name: "Draw from photos" }));
    choose(["a", "b", "c"]);
    fireEvent.click(screen.getByRole("button", { name: "Send the photos and draw" }));
    expect(await screen.findByText(/also saw 1 pieces of furniture or equipment and 1 tables/)).toBeTruthy();
    const box = screen.getByLabelText(/Also add the furniture, equipment and tables/) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Keep this draft" }));
    await waitFor(() => expect(kept).toHaveBeenCalledTimes(1));
    expect(server.sent("/kitchen/floor/draft/keep")[0]!.body).toMatchObject({ things: true });
    expect(kept.mock.calls[0]![0]).toContain("1 pieces of furniture or equipment and 1 tables");
  });

  it("sends no things when the box is unticked", async () => {
    const withThings = { ...draft(false, [6, 4, 6, 4]), tables: [{ shape: "rect", seats: 2, x: 1, y: 1, w: 100, h: 100 }] };
    const server = fakeServer({
      "POST /kitchen/floor/draft": { body: { reading, draft: withThings } },
      "POST /kitchen/floor/draft/keep": { status: 201, body: { walls: 1, doors: 1, windows: 0, pieces: 0, tables: 0 } },
    });
    render(<PhotoDraft siteId="s1" room="dining" hasDrawing={false} onKept={vi.fn()} shrink={shrink} />);
    fireEvent.click(screen.getByRole("button", { name: "Draw from photos" }));
    choose(["a", "b", "c"]);
    fireEvent.click(screen.getByRole("button", { name: "Send the photos and draw" }));
    fireEvent.click(await screen.findByLabelText(/Also add the furniture, equipment and tables/));
    fireEvent.click(screen.getByRole("button", { name: "Keep this draft" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/draft/keep")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/draft/keep")[0]!.body).not.toHaveProperty("things");
  });

  it("asks for at least three photos before anything is sent", async () => {
    const server = fakeServer({});
    render(<PhotoDraft siteId="s1" room="dining" hasDrawing={false} onKept={() => {}} shrink={shrink} />);
    fireEvent.click(screen.getByRole("button", { name: "Draw from photos" }));
    choose(["a", "b"]);
    fireEvent.click(screen.getByRole("button", { name: "Send the photos and draw" }));
    expect(await screen.findByText("Choose at least 3 photos.")).toBeTruthy();
    expect(server.calls).toHaveLength(0);
  });

  it("shows the server's words when the photos cannot be read, and lets the person try again", async () => {
    fakeServer({
      "POST /kitchen/floor/draft": {
        status: 400,
        body: { error: "The photos did not show enough of the room to draw its walls. Add photos from the corners and try again." },
      },
    });
    render(<PhotoDraft siteId="s1" room="kitchen" hasDrawing={false} onKept={() => {}} shrink={shrink} />);
    fireEvent.click(screen.getByRole("button", { name: "Draw from photos" }));
    choose(["a", "b", "c"]);
    fireEvent.click(screen.getByRole("button", { name: "Send the photos and draw" }));
    expect(await screen.findByText(/did not show enough of the room/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send the photos and draw" })).toBeTruthy();
  });

  it("will not replace what is on the plan unless the box is ticked", async () => {
    const server = fakeServer({
      "POST /kitchen/floor/draft": { body: { reading, draft: draft(false, [6, 4, 6, 4]) } },
      "POST /kitchen/floor/draft/keep": { status: 201, body: { walls: 1, doors: 1, windows: 0 } },
    });
    const kept = vi.fn();
    render(<PhotoDraft siteId="s1" room="kitchen" hasDrawing onKept={kept} shrink={shrink} />);
    fireEvent.click(screen.getByRole("button", { name: "Draw from photos" }));
    choose(["a", "b", "c"]);
    fireEvent.click(screen.getByRole("button", { name: "Send the photos and draw" }));
    await screen.findByRole("button", { name: "Keep this draft" });
    fireEvent.click(screen.getByRole("button", { name: "Keep this draft" }));
    expect(await screen.findByText(/Tick the box to replace them/)).toBeTruthy();
    expect(server.sent("/kitchen/floor/draft/keep")).toHaveLength(0);
    fireEvent.click(screen.getByLabelText("Replace the walls, doors and windows already on the plan"));
    fireEvent.click(screen.getByRole("button", { name: "Keep this draft" }));
    await waitFor(() => expect(kept).toHaveBeenCalled());
    expect(server.sent("/kitchen/floor/draft/keep")[0]!.body).toMatchObject({ replace: true });
  });

  it("throws the draft away without keeping anything", async () => {
    const server = fakeServer({ "POST /kitchen/floor/draft": { body: { reading, draft: draft(false, [6, 4, 6, 4]) } } });
    render(<PhotoDraft siteId="s1" room="kitchen" hasDrawing={false} onKept={() => {}} shrink={shrink} />);
    fireEvent.click(screen.getByRole("button", { name: "Draw from photos" }));
    choose(["a", "b", "c"]);
    fireEvent.click(screen.getByRole("button", { name: "Send the photos and draw" }));
    fireEvent.click(await screen.findByRole("button", { name: "Throw it away" }));
    expect(screen.getByRole("button", { name: "Draw from photos" })).toBeTruthy();
    expect(server.sent("/kitchen/floor/draft/keep")).toHaveLength(0);
  });
});
