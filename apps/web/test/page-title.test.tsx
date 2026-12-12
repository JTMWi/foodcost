import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ScreenHeader } from "@foodcost/ui";

/* A screen names the page: the tab, the history and a screen reader say where you are. */
afterEach(cleanup);

describe("the page title", () => {
  it("follows the screen's heading and goes back when the screen is gone", () => {
    document.title = "Foodcost";
    const first = render(<ScreenHeader title="Recipes" />);
    expect(document.title).toBe("Recipes · Foodcost");
    first.rerender(<ScreenHeader title="Prices" />);
    expect(document.title).toBe("Prices · Foodcost");
    first.unmount();
    expect(document.title).toBe("Foodcost");
  });
});
