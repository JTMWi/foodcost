import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberTemplates, standardTemplate } from "@foodcost/ui";
import { TextsScreen } from "../src/screens/Texts.tsx";
import { whereIs } from "../src/texts-source.ts";
import { fakeServer } from "./server.ts";

/* Back office, Texts (ADR 0036): every text of every app, edited in place on top of the apps' own words. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("which app and language a catalogue file is", () => {
  it("reads them from where the file is", () => {
    expect(whereIs("../../web/src/locales/nl/app.json")).toEqual({ part: "web", language: "nl" });
    expect(whereIs("./locales/en/app.json")).toEqual({ part: "admin", language: "en" });
    expect(whereIs("../../../packages/ui/src/locales/fr.json")).toEqual({ part: "ui", language: "fr" });
    expect(whereIs("../../../packages/ui/src/home-arrange/locales/nl/arrange.json")).toEqual({ part: "ui-arrange", language: "nl" });
  });
});

describe("the Texts screen", () => {
  it("lists the English text of a key, saves a changed Dutch text and puts the app's own back", async () => {
    const server = fakeServer({
      "GET /kitchen/texts": { body: { overrides: {} } },
      "PUT /kitchen/texts": { body: { overrides: { admin: { nl: { "app.loading": "Even geduld…" } } } } },
    });
    render(<TextsScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "admin" }, { timeout: 15000 }));
    fireEvent.change(screen.getByLabelText("Find a text or its name"), { target: { value: "app.loading" } });
    const box = await screen.findByLabelText("Text of app.loading in Nederlands", {}, { timeout: 15000 });
    fireEvent.change(box, { target: { value: "Even geduld…" } });
    fireEvent.blur(box);
    await waitFor(() => expect(screen.getByText("Saved.")).toBeTruthy());
    expect(server.sent("/kitchen/texts").find((c) => c.method === "PUT")?.body).toEqual({
      part: "admin",
      language: "nl",
      key: "app.loading",
      text: "Even geduld…",
    });
    expect(screen.getByText("Changed")).toBeTruthy();
  }, 40000);

  it("is read-only for someone who may not change settings", async () => {
    fakeServer({ "GET /kitchen/texts": { body: { overrides: {} } } });
    render(<TextsScreen role="viewer" />);
    expect(await screen.findByText("You can read the texts. An owner or an admin changes them.")).toBeTruthy();
  });
});

describe("the Texts screen under a template", () => {
  it("moves its search box under the action menu and leaves out the filter row when the business's template says so", async () => {
    fakeServer({ "GET /kitchen/texts": { body: { overrides: {} } } });
    const standard = standardTemplate("backOffice");
    rememberTemplates({
      backOffice: {
        ...standard,
        pages: { ...standard.pages, list: { filters: ["search"], body: ["content", "helpLine"], sidePanel: [], foot: [] } },
      },
    });
    try {
      const { container } = render(<TextsScreen role="owner" />);
      const find = await screen.findByLabelText("Find a text or its name", {}, { timeout: 15000 });
      expect(find.closest(".fc-arr__filters")).toBeTruthy();
      expect(screen.queryByRole("group", { name: "Language" })).toBeNull();
      // The help line now stands after the list, inside the body.
      const body = container.querySelector("main.fc-body")!;
      const texts = [...body.children].map((c) => c.textContent?.slice(0, 20));
      expect(texts.at(-1)).toContain("Every word the apps");
    } finally {
      rememberTemplates({});
    }
  }, 40000);
});
