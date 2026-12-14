import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InvoiceReaderSettings } from "../src/screens/Invoices.tsx";
import { fakeServer, type Answer } from "./server.ts";

/* Invoice reader settings: an AI key can be tried before it is saved, and the saved one afterwards. */
const settings = (saved: boolean) => ({
  ocr: { enabled: false, fromEnvironment: false },
  ai: {
    provider: saved ? "anthropic" : "",
    model: "",
    keySet: saved,
    keyHint: saved ? "••••1234" : "",
    providers: [
      { id: "anthropic", name: "Anthropic (Claude)", defaultModel: "claude-opus-5-5", pdf: true },
      { id: "openai", name: "OpenAI", defaultModel: "gpt-4o", pdf: false },
    ],
  },
  readers: [],
  editable: true,
});
const TEST = "/kitchen/invoices/settings/test";
const open = async (saved: boolean, answer: Answer) => {
  const server = fakeServer({ "GET /kitchen/invoices/settings": { body: settings(saved) }, [`POST ${TEST}`]: answer });
  render(<InvoiceReaderSettings go={vi.fn()} />);
  await screen.findByLabelText("AI reader");
  return server;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("testing the AI reader key", () => {
  it("offers no test until a provider is chosen, then tries the typed key without saving it", async () => {
    const server = await open(false, { body: { ok: true, ms: 1240, provider: "anthropic", model: "claude-opus-5-5" } });
    expect(screen.queryByRole("button", { name: "Test the key" })).toBeNull();
    fireEvent.change(screen.getByLabelText("AI reader"), { target: { value: "anthropic" } });
    fireEvent.change(screen.getByLabelText("API key", { exact: true }), { target: { value: "sk-ant-typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Test the key" }));
    expect(
      await screen.findByText(
        "The key works: Anthropic (Claude) answered with the model claude-opus-5-5 in 1.2 s. It isn't saved yet: choose Save to keep it.",
      ),
    ).toBeTruthy();
    expect(server.sent(TEST).map((c) => c.body)).toEqual([{ provider: "anthropic", model: "", key: "sk-ant-typed" }]);
    expect(server.calls.some((c) => c.method === "PUT")).toBe(false);
    // The key stays in the field, ready to save.
    expect((screen.getByLabelText("API key", { exact: true }) as HTMLInputElement).value).toBe("sk-ant-typed");
  });

  it("tries the saved key when none is typed, and says why a test failed", async () => {
    const server = await open(true, {
      body: { ok: false, ms: 300, provider: "anthropic", model: "claude-opus-5-5", error: "Anthropic refused the API key." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test the key" }));
    expect(await screen.findByText("The test didn't work. Anthropic refused the API key.")).toBeTruthy();
    expect(server.sent(TEST).map((c) => c.body)).toEqual([{ provider: "anthropic", model: "" }]);
  });

  it("puts what the server refuses under the key field", async () => {
    await open(false, { status: 400, body: { error: "Type the API key from OpenAI first.", field: "ai.key" } });
    fireEvent.change(screen.getByLabelText("AI reader"), { target: { value: "openai" } });
    fireEvent.click(screen.getByRole("button", { name: "Test the key" }));
    expect(await screen.findByText("Type the API key from OpenAI first.")).toBeTruthy();
  });
});
