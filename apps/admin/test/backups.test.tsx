import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPasswordAsker } from "../src/api.ts";
import { BackupLocationForm, BackupScreen } from "../src/screens/Backups.tsx";
import { fakeServer } from "./server.ts";

/* Backups that failed, are overdue or can't be encrypted are said on the Backups screen, and in one line on the account screen. */
const at = new Date(2026, 11, 11, 2, 30).getTime();
const overview = (patch: Record<string, unknown> = {}) => ({
  files: [],
  encryption: "off",
  schedule: { time: "02:30", keep: 14, next: at + 24 * 3600_000 },
  lastRun: null,
  overdue: false,
  notice: null,
  serverCopy: null,
  locations: [],
  types: { s3: "S3", webdav: "WebDAV", azure: "Azure" },
  sealKey: true,
  ...patch,
});
const alertText = async () => (await screen.findByRole("alert")).textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Backups screen", () => {
  it("shows no warning when all is well", async () => {
    fakeServer({ "GET /kitchen/backups": { body: overview() } });
    render(<BackupScreen go={vi.fn()} />);
    await screen.findByRole("button", { name: "Make a backup now" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/copy of the whole server/)).toBeNull();
  });

  it("says the last nightly backup failed, with the reason and what to do", async () => {
    const lastRun = { at, ok: false, file: "", error: "ENOSPC: no space left on device.", copies: [] };
    fakeServer({ "GET /kitchen/backups": { body: overview({ lastRun, notice: "failed" }) } });
    render(<BackupScreen go={vi.fn()} />);
    const text = await alertText();
    expect(text).toContain("The last nightly backup failed");
    expect(text).toContain("ENOSPC: no space left on device.");
    expect(text).toContain("Press “Make a backup now” to try at once.");
  });

  it("says a nightly backup is overdue, and from when the newest one is", async () => {
    const file = { name: "foodcost-auto-20261209-023000.zip", kind: "auto", encrypted: false, size: 2048, at: at - 48 * 3600_000 };
    fakeServer({ "GET /kitchen/backups": { body: overview({ files: [file], overdue: true, notice: "overdue" }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(await alertText()).toMatch(
      /^There has been no nightly backup for more than 36 hours: the newest is from .+\. Press “Make a backup now”/,
    );
  });

  it("names the place a copy did not reach", async () => {
    const lastRun = {
      at,
      ok: true,
      file: "foodcost-auto-20261211-023000.zip",
      error: "",
      copies: [
        { id: "l1", name: "NAS in the office", ok: false },
        { id: "l2", name: "Cloud", ok: true },
      ],
    };
    fakeServer({ "GET /kitchen/backups": { body: overview({ lastRun, notice: "copyFailed" }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(await alertText()).toBe(
      "The last nightly backup was made and is on this server, but the copy did not reach: NAS in the office. Open that place under Other places to see why.",
    );
  });

  it("says whether the copy of the whole server was made, and nothing more about it", async () => {
    fakeServer({ "GET /kitchen/backups": { body: overview({ serverCopy: { at, ok: false } }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(
      await screen.findByText(
        /^The copy of the whole server, accounts included, failed on .+\. Ask whoever runs the server to look at its log\.$/,
      ),
    ).toBeTruthy();
    cleanup();
    fakeServer({ "GET /kitchen/backups": { body: overview({ serverCopy: { at, ok: true } }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(await screen.findByText(/^The copy of the whole server, accounts included, was last made on .+\.$/)).toBeTruthy();
  });

  it("says no backups are made when the passphrase can't be opened, gives both ways out, and sets it again", async () => {
    let encryption = "broken";
    const server = fakeServer({
      "GET /kitchen/backups": () => ({ body: overview({ encryption, notice: encryption === "broken" ? "broken" : null }) }),
      "PUT /kitchen/backups/encryption": () => {
        encryption = "on";
        return { body: { encryption: "on" } };
      },
    });
    render(<BackupScreen go={vi.fn()} />);
    expect(await alertText()).toMatch(/^No backups are being made\./);
    expect(screen.getByText(/its seal key \(FOODCOST_SEAL_KEY\) is missing or is not the one it was set with/)).toBeTruthy();
    expect(
      screen.getByText("There are two ways: ask whoever runs the server to put the earlier key back, or set the passphrase again here."),
    ).toBeTruthy();
    // Not the words for a business that encrypts happily.
    expect(screen.queryByText(/New backups are encrypted with your passphrase/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Passphrase (8 characters or more)"), { target: { value: "battery staple" } });
    fireEvent.change(screen.getByLabelText("Passphrase again"), { target: { value: "battery staple" } });
    fireEvent.click(screen.getByRole("button", { name: "Set the passphrase again" }));
    expect(await screen.findByText(/New backups are encrypted with your passphrase/)).toBeTruthy();
    expect(server.sent("/kitchen/backups/encryption")[0]).toMatchObject({
      method: "PUT",
      body: { passphrase: "battery staple", again: "battery staple" },
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers only the key or no encryption when the server has no seal key at all", async () => {
    fakeServer({ "GET /kitchen/backups": { body: overview({ encryption: "broken", notice: "broken", sealKey: false }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(
      await screen.findByText(
        "There are two ways: ask whoever runs the server to put the earlier key back, or stop encrypting new backups.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Passphrase again")).toBeNull();
    expect(screen.getByRole("button", { name: "Stop encrypting new backups" })).toBeTruthy();
  });
});

describe("a backup of parts", () => {
  const PARTS = [
    { id: "inventory", needs: [] },
    { id: "stock", needs: ["inventory"] },
    { id: "recipes", needs: ["inventory"] },
    { id: "menu", needs: ["recipes", "inventory"] },
    { id: "production", needs: ["recipes", "inventory"] },
    { id: "shifts", needs: [] },
    { id: "tasks", needs: ["shifts"] },
  ];
  const ticked = () =>
    screen
      .getAllByRole("checkbox")
      .filter((b) => (b as HTMLInputElement).checked)
      .map((b) => b.parentElement!.textContent!.trim());

  it("ticks what a part needs, unticks what needs it, and sends the ticked parts", async () => {
    const made = {
      name: "foodcost-part-irm-20261215-090000.zip",
      kind: "part",
      parts: ["inventory", "recipes", "menu"],
      encrypted: false,
      size: 2048,
      at,
      copies: [],
    };
    const server = fakeServer({
      "GET /kitchen/backups": { body: overview({ parts: PARTS, files: [made] }) },
      "POST /kitchen/backups": { status: 201, body: made },
    });
    render(<BackupScreen go={vi.fn()} />);
    // The file on the list says which parts it holds.
    expect(await screen.findByText("Only Inventory (ingredients, suppliers, prices), Recipes, Menu and screens")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back up only some parts" }));
    const send = screen.getByRole("button", { name: "Make a backup of these parts" }) as HTMLButtonElement;
    expect(screen.getAllByRole("checkbox")).toHaveLength(7);
    expect(ticked()).toEqual([]);
    expect(send.disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Menu and screens"));
    expect(ticked()).toEqual(["Inventory (ingredients, suppliers, prices)", "Recipes", "Menu and screens"]);
    fireEvent.click(screen.getByLabelText("Tasks"));
    expect(ticked()).toEqual(["Inventory (ingredients, suppliers, prices)", "Recipes", "Menu and screens", "Shifts and staff", "Tasks"]);
    // Without shifts there are no tasks; without recipes no menu.
    fireEvent.click(screen.getByLabelText("Shifts and staff"));
    expect(ticked()).toEqual(["Inventory (ingredients, suppliers, prices)", "Recipes", "Menu and screens"]);
    fireEvent.click(screen.getByLabelText("Recipes"));
    expect(ticked()).toEqual(["Inventory (ingredients, suppliers, prices)"]);
    fireEvent.click(screen.getByLabelText("Menu and screens"));

    fireEvent.click(send);
    await waitFor(() => expect(server.sent("/kitchen/backups").filter((c) => c.method === "POST")).toHaveLength(1));
    expect(server.sent("/kitchen/backups").find((c) => c.method === "POST")!.body).toEqual({ parts: ["inventory", "recipes", "menu"] });
    expect(
      (await screen.findAllByText(/It holds only: Inventory \(ingredients, suppliers, prices\), Recipes, Menu and screens\./)).length,
    ).toBeGreaterThan(0);
    // The choice closes again.
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("asks for a passphrase for the safety copy when the saved one can't be opened, and sends it with the restore", async () => {
    const file = { name: "foodcost-manual-20261215-090000.zip", kind: "manual", encrypted: false, size: 2048, at };
    const server = fakeServer({
      "GET /kitchen/backups": { body: overview({ encryption: "broken", notice: "broken", files: [file] }) },
      [`POST /kitchen/backups/files/${file.name}/compare`]: {
        body: {
          id: "cmp-2",
          name: file.name,
          info: { createdAt: at, company: "Bistro", sameBusiness: true, parts: null },
          identical: 4,
          conflicts: [],
          onlyBackup: {},
          onlyHere: {},
          newPictures: 0,
          notes: [],
          labels: {},
          needsPassphrase: true,
        },
      },
      "POST /kitchen/backups/restore": {
        body: {
          mode: "merge",
          added: {},
          replaced: {},
          removed: {},
          kept: 0,
          pictures: 0,
          events: 0,
          skipped: [],
          batchId: "b2",
          safetyCopy: "foodcost-pre-restore-20261215-090500.zip.enc",
          from: file.name,
        },
      },
    });
    render(<BackupScreen go={vi.fn()} />);
    fireEvent.click(await screen.findByText("Compare and restore"));
    const pass = await screen.findByLabelText("Passphrase for the safety copy", { exact: true });
    const restore = screen.getByRole("button", { name: "Restore" }) as HTMLButtonElement;
    // No restore until a passphrase of 8 characters is typed.
    expect(restore.disabled).toBe(true);
    fireEvent.change(pass, { target: { value: "short" } });
    expect(restore.disabled).toBe(true);
    fireEvent.change(pass, { target: { value: "long enough" } });
    expect(restore.disabled).toBe(false);
    fireEvent.click(restore);
    await waitFor(() => expect(server.sent("/kitchen/backups/restore")).toHaveLength(1));
    expect(server.sent("/kitchen/backups/restore")[0]!.body).toEqual({
      id: "cmp-2",
      mode: "merge",
      choices: {},
      passphrase: "long enough",
    });
  });

  it("compares again for the ticked parts before it restores, and restores what was compared", async () => {
    const file = { name: "foodcost-manual-20261215-090000.zip", kind: "manual", encrypted: false, size: 2048, at };
    const cmp = (chosen: string[] | null, onlyHere: Record<string, number>) => ({
      id: "cmp-1",
      name: file.name,
      info: { createdAt: at, company: "Bistro", sameBusiness: true, parts: null },
      identical: 4,
      conflicts: [],
      onlyBackup: {},
      onlyHere,
      newPictures: 0,
      notes: [],
      labels: { ingredient: "Ingredients", recipe: "Recipes" },
      choose: PARTS,
      chosen,
    });
    const server = fakeServer({
      "GET /kitchen/backups": { body: overview({ parts: PARTS, files: [file] }) },
      [`POST /kitchen/backups/files/${file.name}/compare`]: { body: cmp(null, { ingredient: 1, recipe: 2 }) },
      "POST /kitchen/backups/restore/parts": { body: cmp(["inventory"], { ingredient: 1 }) },
      "POST /kitchen/backups/restore": {
        body: {
          mode: "merge",
          added: {},
          replaced: {},
          removed: {},
          kept: 0,
          pictures: 0,
          events: 0,
          skipped: [],
          batchId: "b1",
          safetyCopy: "foodcost-pre-restore-20261215-090500.zip",
          from: file.name,
          parts: ["inventory"],
        },
      },
    });
    render(<BackupScreen go={vi.fn()} />);
    fireEvent.click(await screen.findByText("Compare and restore"));
    // Opened: every part the file holds is ticked, and it can be restored as it is.
    await screen.findByText("Which parts to restore?");
    expect(ticked()).toHaveLength(7);
    expect(screen.getByText("1 ingredient, 2 recipes")).toBeTruthy();
    const restore = screen.getByRole("button", { name: "Restore" }) as HTMLButtonElement;
    expect(restore.disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Compare these parts" })).toBeNull();

    // Unticking inventory takes everything that needs it along; then only inventory is ticked again.
    fireEvent.click(screen.getByLabelText("Inventory (ingredients, suppliers, prices)"));
    expect(ticked()).toEqual(["Shifts and staff", "Tasks"]);
    fireEvent.click(screen.getByLabelText("Shifts and staff"));
    expect(ticked()).toEqual([]);
    expect((screen.getByRole("button", { name: "Compare these parts" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Inventory (ingredients, suppliers, prices)"));
    // What is on the screen was compared for other parts: no restore until it is compared again.
    expect(restore.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Compare these parts" }));
    await waitFor(() => expect(server.sent("/kitchen/backups/restore/parts")).toHaveLength(1));
    expect(server.sent("/kitchen/backups/restore/parts")[0]!.body).toEqual({ id: "cmp-1", parts: ["inventory"] });
    await screen.findByText("1 ingredient");
    expect(ticked()).toEqual(["Inventory (ingredients, suppliers, prices)"]);
    expect(screen.queryByRole("button", { name: "Compare these parts" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText(/Only these parts were restored: Inventory \(ingredients, suppliers, prices\)\./)).toBeTruthy();
    expect(server.sent("/kitchen/backups/restore")[0]!.body).toMatchObject({ id: "cmp-1", mode: "merge" });
  });

  it("makes a backup of everything with no body, and offers no parts where the server names none", async () => {
    const made = { name: "foodcost-manual-20261215-090000.zip", kind: "manual", encrypted: false, size: 2048, at, copies: [] };
    const server = fakeServer({ "GET /kitchen/backups": { body: overview() }, "POST /kitchen/backups": { status: 201, body: made } });
    render(<BackupScreen go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Make a backup now" }));
    await waitFor(() => expect(server.sent("/kitchen/backups").filter((c) => c.method === "POST")).toHaveLength(1));
    expect(server.sent("/kitchen/backups").find((c) => c.method === "POST")!.body).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Back up only some parts" })).toBeNull();
  });
});

describe("a new place to send backups to", () => {
  it("asks for the password before it is saved, saves nothing when that is cancelled, and saves after it is typed", async () => {
    let asked = 0;
    const server = fakeServer({
      "GET /kitchen/backups": { body: overview() },
      "POST /kitchen/confirm-password": { body: { ok: true } },
      "POST /kitchen/backups/locations": () =>
        asked++ === 0 || asked === 2
          ? { status: 403, body: { error: "Type your password again.", reauth: true } }
          : { body: { id: "l1", name: "NAS", type: "s3", cfg: {}, auto: true, keep: 14, allowPrivate: false, hasSecret: false } },
    });
    render(<BackupLocationForm id={null} go={vi.fn()} />);
    const save = async () => fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    // Cancelled: the request went once, was refused, and nothing is saved.
    setPasswordAsker(async () => null);
    await save();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/password/i));
    expect(server.sent("/kitchen/backups/locations")).toHaveLength(1);
    expect(server.sent("/kitchen/confirm-password").filter((c) => c.method === "POST")).toHaveLength(0);
    // Typed: the password is checked, then the same save is sent again and goes through.
    setPasswordAsker(async () => "my password");
    await save();
    await waitFor(() => expect(server.sent("/kitchen/backups/locations")).toHaveLength(3));
    expect(server.sent("/kitchen/confirm-password").filter((c) => c.method === "POST")[0]!.body).toEqual({ password: "my password" });
    setPasswordAsker(null);
  });
});
