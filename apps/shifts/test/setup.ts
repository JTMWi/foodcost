import { afterEach } from "vitest";
import { configure } from "@testing-library/react";

// The CI runner is slow when every package tests at once: wait up to 5 s (not 1 s) for a screen to show what it loads.
configure({ asyncUtilTimeout: 5000 });

// An app's last start is kept for the tab (`@foodcost/ui` start-cache): every test starts as a new tab.
afterEach(() => sessionStorage.clear());

// `WarmApps` fetches the other apps' front pages once the page is idle (2 s after the start where the browser has no idle callback,
// as jsdom has none): on a slow runner that timer fired in the middle of a test and its fetches landed in that test's fake server.
// A test has no other app to warm, so the idle moment never comes here.
Object.defineProperty(window, "requestIdleCallback", { value: () => 0, configurable: true, writable: true });
