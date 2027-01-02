import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SecurityLog } from "../src/screens/SecurityLog.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Security screen", () => {
  it("puts its header directly on the page, like every other back office screen, so the tab menu is drawn as the band's lower edge", async () => {
    fakeServer({ "GET /kitchen/security-log": { body: [] } });
    const { container } = render(<SecurityLog />);
    await screen.findByText("Nothing logged yet.");
    const header = container.querySelector(".fc-header");
    expect(header?.parentElement).toBe(container);
  });
});
