import { afterEach } from "vitest";
import { configure } from "@testing-library/react";

// The CI runner is slow when every package tests at once: wait up to 5 s (not 1 s) for a screen to show what it loads.
configure({ asyncUtilTimeout: 5000 });

// An app's last start is kept for the tab (`@foodcost/ui` start-cache): every test starts as a new tab.
afterEach(() => sessionStorage.clear());
